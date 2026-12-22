use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;

use crate::actor::InvocationMeta;
use crate::catalog;

pub const MAX_FRAME_BYTES: usize = 1 << 20;
pub const MAX_STRUCTURED_CONTENT_BYTES: usize = 512 << 10;
pub const MAX_TEXT_BYTES: usize = 256 << 10;
pub const MAX_IMAGE_RAW_BYTES: usize = 512 << 10;
pub const MAX_IN_FLIGHT_CALLS: usize = 64;
const WRITER_QUEUE_CAPACITY: usize = 256;
const DEFAULT_HOST_RPC_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SelectOption {
    pub value: String,
    pub label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptField {
    pub name: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_length: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_length: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<SelectOption>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptSpec {
    pub title: String,
    pub description: String,
    pub cancel_label: String,
    pub submit_label: String,
    #[serde(default)]
    pub fields: Vec<PromptField>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromptResponse {
    pub submitted: bool,
    #[serde(default)]
    pub values: HashMap<String, String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdentityAssertionResponse {
    pub token: String,
    pub expires_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum McpContentBlock {
    Text {
        text: String,
    },
    Image {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallToolResult {
    pub content: Vec<McpContentBlock>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub structured_content: Option<Value>,
    pub is_error: bool,
}

impl CallToolResult {
    pub fn json_ok(structured: Value) -> Self {
        let normalized = if structured.is_object() {
            structured
        } else {
            json!({ "value": structured })
        };
        Self {
            content: Vec::new(),
            structured_content: Some(normalized),
            is_error: false,
        }
    }

    pub fn image_ok(raw_bytes: &[u8], mime_type: &str, metadata: Value) -> Result<Self, String> {
        if raw_bytes.is_empty() || raw_bytes.len() > MAX_IMAGE_RAW_BYTES {
            return Err("image payload exceeds 512 KiB limit or is empty".to_owned());
        }
        if !matches!(
            mime_type,
            "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/svg+xml"
        ) {
            return Err("unsupported image mime type".to_owned());
        }
        let encoded = base64::engine::general_purpose::STANDARD.encode(raw_bytes);
        let structured = if metadata.is_object() {
            Some(metadata)
        } else {
            None
        };
        Ok(Self {
            content: vec![McpContentBlock::Image {
                data: encoded,
                mime_type: mime_type.to_owned(),
            }],
            structured_content: structured,
            is_error: false,
        })
    }

    pub fn tool_error(code: &str, message: impl Into<String>) -> Self {
        let text = sanitize_text(&message.into());
        Self {
            content: vec![McpContentBlock::Text { text: text.clone() }],
            structured_content: Some(json!({
                "error": {
                    "code": code,
                    "message": text,
                }
            })),
            is_error: true,
        }
    }
}

#[derive(Clone, Debug)]
pub enum ToolCallReply {
    Result(CallToolResult),
    JsonRpcError {
        code: i64,
        message: String,
        data: Option<Value>,
    },
}

impl ToolCallReply {
    pub fn ok(value: Value) -> Self {
        Self::Result(CallToolResult::json_ok(value))
    }

    pub fn tool_error(code: &str, message: impl Into<String>) -> Self {
        Self::Result(CallToolResult::tool_error(code, message))
    }

    pub fn rpc_error(code: i64, message: impl Into<String>) -> Self {
        Self::JsonRpcError {
            code,
            message: sanitize_error_message(&message.into()),
            data: None,
        }
    }
}

pub struct ToolCallRequest {
    pub request_id: Value,
    pub tool_name: String,
    pub arguments: Value,
    pub meta: InvocationMeta,
    pub cancellation: CancellationToken,
    pub host: HostRpcClient,
}

#[async_trait]
pub trait RpcHandler: Send + Sync + 'static {
    async fn call_tool(&self, request: ToolCallRequest) -> ToolCallReply;
    async fn handle_media_stop(&self, reason: &str);
}

type OutboundReply = Result<Value, HostRpcError>;

#[derive(Clone, Debug)]
pub struct HostRpcError {
    pub code: i64,
    pub message: String,
}

#[derive(Clone)]
pub struct HostRpcClient {
    writer_tx: mpsc::Sender<Vec<u8>>,
    outbound_pending: Arc<Mutex<HashMap<String, oneshot::Sender<OutboundReply>>>>,
    next_sequence: Arc<AtomicU64>,
}

impl HostRpcClient {
    pub fn noop() -> Self {
        let (writer_tx, _receiver) = mpsc::channel(1);
        Self {
            writer_tx,
            outbound_pending: Arc::new(Mutex::new(HashMap::new())),
            next_sequence: Arc::new(AtomicU64::new(1)),
        }
    }

    pub async fn request_identity_assertion(
        &self,
        audience: String,
        scopes: Vec<String>,
        cancel: &CancellationToken,
    ) -> Result<IdentityAssertionResponse, String> {
        let params = json!({
            "audience": audience,
            "scopes": scopes,
        });
        let response = self
            .call_host(
                "liyanlabs/identity-assertion",
                params,
                DEFAULT_HOST_RPC_TIMEOUT,
                cancel,
            )
            .await?;
        serde_json::from_value(response)
            .map_err(|err| format!("invalid identity assertion response: {err}"))
    }

    pub async fn request_prompt(
        &self,
        spec: PromptSpec,
        cancel: &CancellationToken,
    ) -> Result<PromptResponse, String> {
        let timeout = spec
            .timeout_ms
            .map(Duration::from_millis)
            .unwrap_or(DEFAULT_HOST_RPC_TIMEOUT);
        let params = serde_json::to_value(spec)
            .map_err(|err| format!("failed to serialize prompt spec: {err}"))?;
        let response = self
            .call_host("liyanlabs/prompt", params, timeout, cancel)
            .await?;
        serde_json::from_value(response).map_err(|err| format!("invalid prompt response: {err}"))
    }

    async fn call_host(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
        cancel: &CancellationToken,
    ) -> Result<Value, String> {
        let sequence = self.next_sequence.fetch_add(1, Ordering::Relaxed);
        let request_id = format!("opensdl-host-{sequence}");
        let id_key = canonical_id_key(&Value::String(request_id.clone()))?;
        let frame = encode_line_frame(&json!({
            "jsonrpc": "2.0",
            "id": request_id,
            "method": method,
            "params": params,
        }))?;
        let (reply_tx, reply_rx) = oneshot::channel();
        {
            let mut pending = self.outbound_pending.lock().expect("outbound rpc map");
            pending.insert(id_key.clone(), reply_tx);
        }
        let guard = OutboundCleanup {
            map: Arc::clone(&self.outbound_pending),
            key: id_key,
        };
        if self.writer_tx.send(frame).await.is_err() {
            drop(guard);
            return Err("host transport closed".to_owned());
        }
        let outcome = tokio::select! {
            biased;
            _ = cancel.cancelled() => Err("request cancelled".to_owned()),
            timed = tokio::time::timeout(timeout, reply_rx) => match timed {
                Ok(Ok(Ok(result))) => Ok(result),
                Ok(Ok(Err(rpc_err))) => Err(format!("host error ({}): {}", rpc_err.code, rpc_err.message)),
                Ok(Err(_)) => Err("host callback channel closed".to_owned()),
                Err(_) => Err("host callback timed out".to_owned()),
            },
        };
        drop(guard);
        outcome
    }
}

struct OutboundCleanup {
    map: Arc<Mutex<HashMap<String, oneshot::Sender<OutboundReply>>>>,
    key: String,
}

impl Drop for OutboundCleanup {
    fn drop(&mut self) {
        self.map.lock().expect("outbound rpc map").remove(&self.key);
    }
}

struct InFlightCleanup {
    map: Arc<Mutex<HashMap<String, CancellationToken>>>,
    key: String,
}

impl Drop for InFlightCleanup {
    fn drop(&mut self) {
        self.map
            .lock()
            .expect("in-flight request map")
            .remove(&self.key);
    }
}

pub async fn serve_duplex<Reader, Writer, Handler>(
    mut reader: Reader,
    mut writer: Writer,
    handler: Arc<Handler>,
    shutdown: CancellationToken,
) -> anyhow::Result<()>
where
    Reader: AsyncBufRead + Unpin + Send + 'static,
    Writer: AsyncWrite + Unpin + Send + 'static,
    Handler: RpcHandler,
{
    let (writer_tx, mut writer_rx) = mpsc::channel::<Vec<u8>>(WRITER_QUEUE_CAPACITY);
    let writer_task = tokio::spawn(async move {
        while let Some(frame) = writer_rx.recv().await {
            if writer.write_all(&frame).await.is_err() || writer.flush().await.is_err() {
                break;
            }
        }
        let _ = writer.shutdown().await;
    });

    let outbound_pending: Arc<Mutex<HashMap<String, oneshot::Sender<OutboundReply>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let in_flight: Arc<Mutex<HashMap<String, CancellationToken>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let host_client = HostRpcClient {
        writer_tx: writer_tx.clone(),
        outbound_pending: Arc::clone(&outbound_pending),
        next_sequence: Arc::new(AtomicU64::new(1)),
    };

    let mut line_buffer = Vec::new();
    loop {
        line_buffer.clear();
        let read_result = tokio::select! {
            biased;
            _ = shutdown.cancelled() => break,
            outcome = read_bounded_line(&mut reader, &mut line_buffer) => outcome,
        };
        match read_result {
            Ok(0) => break,
            Ok(_) => {
                dispatch_incoming_frame(
                    &line_buffer,
                    &writer_tx,
                    &outbound_pending,
                    &in_flight,
                    &host_client,
                    &handler,
                )
                .await;
            }
            Err(_) => break,
        }
    }

    let active_tokens: Vec<CancellationToken> = {
        let map = in_flight.lock().expect("in-flight request map");
        map.values().cloned().collect()
    };
    for token in active_tokens {
        token.cancel();
    }
    outbound_pending.lock().expect("outbound rpc map").clear();
    drop(host_client);
    drop(writer_tx);
    let _ = writer_task.await;
    Ok(())
}

async fn dispatch_incoming_frame<Handler: RpcHandler>(
    frame: &[u8],
    writer_tx: &mpsc::Sender<Vec<u8>>,
    outbound_pending: &Arc<Mutex<HashMap<String, oneshot::Sender<OutboundReply>>>>,
    in_flight: &Arc<Mutex<HashMap<String, CancellationToken>>>,
    host_client: &HostRpcClient,
    handler: &Arc<Handler>,
) {
    let Ok(envelope) = serde_json::from_slice::<Value>(frame) else {
        return;
    };
    let Some(object) = envelope.as_object() else {
        return;
    };
    if object.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return;
    }
    let method_opt = object.get("method").and_then(Value::as_str);
    let id_opt = object.get("id").cloned();

    match (method_opt, id_opt) {
        (None, Some(reply_id)) => {
            if let Ok(key) = canonical_id_key(&reply_id) {
                let sender = outbound_pending
                    .lock()
                    .expect("outbound rpc map")
                    .remove(&key);
                if let Some(reply_tx) = sender {
                    let reply =
                        if let Some(error_obj) = object.get("error").and_then(Value::as_object) {
                            Err(HostRpcError {
                                code: error_obj
                                    .get("code")
                                    .and_then(Value::as_i64)
                                    .unwrap_or(-32000),
                                message: error_obj
                                    .get("message")
                                    .and_then(Value::as_str)
                                    .unwrap_or("host callback error")
                                    .to_owned(),
                            })
                        } else if let Some(result_value) = object.get("result") {
                            Ok(result_value.clone())
                        } else {
                            Err(HostRpcError {
                                code: -32600,
                                message: "missing host callback result".to_owned(),
                            })
                        };
                    let _ = reply_tx.send(reply);
                }
            }
        }
        (Some("notifications/initialized"), None) => {}
        (Some("notifications/liyanlabs/cancel"), None) => {
            if let Some(request_id) = object
                .get("params")
                .and_then(|params| params.get("requestId"))
            {
                if let Ok(key) = canonical_id_key(request_id) {
                    let token = in_flight
                        .lock()
                        .expect("in-flight request map")
                        .get(&key)
                        .cloned();
                    if let Some(cancel_token) = token {
                        cancel_token.cancel();
                    }
                }
            }
        }
        (Some("notifications/liyanlabs/media-stop"), None) => {
            let reason = object
                .get("params")
                .and_then(|params| params.get("reason"))
                .and_then(Value::as_str)
                .unwrap_or("host_media_stop")
                .to_owned();
            let handler_clone = Arc::clone(handler);
            tokio::spawn(async move {
                handler_clone.handle_media_stop(&reason).await;
            });
        }
        (Some("initialize"), Some(request_id)) => {
            let protocol_version = object
                .get("params")
                .and_then(|params| params.get("protocolVersion"))
                .and_then(Value::as_str)
                .unwrap_or("2025-03-26");
            let reply = json!({
                "jsonrpc": "2.0",
                "id": request_id,
                "result": {
                    "protocolVersion": protocol_version,
                    "capabilities": {
                        "tools": {}
                    },
                    "serverInfo": {
                        "name": "liyanlabs-plugin-opensdl",
                        "version": env!("CARGO_PKG_VERSION"),
                    }
                }
            });
            send_frame_or_error(writer_tx, &request_id, &reply).await;
        }
        (Some("tools/list"), Some(request_id)) => {
            let reply = json!({
                "jsonrpc": "2.0",
                "id": request_id,
                "result": catalog::tools_list_value(),
            });
            send_frame_or_error(writer_tx, &request_id, &reply).await;
        }
        (Some("tools/call"), Some(request_id)) => {
            let Ok(id_key) = canonical_id_key(&request_id) else {
                send_jsonrpc_error(writer_tx, request_id, -32600, "invalid request id", None).await;
                return;
            };
            let params = object.get("params").cloned().unwrap_or_else(|| json!({}));
            if !params.is_object() {
                send_jsonrpc_error(
                    writer_tx,
                    request_id,
                    -32602,
                    "params must be an object",
                    None,
                )
                .await;
                return;
            }
            let Some(tool_name) = params
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_owned)
            else {
                send_jsonrpc_error(writer_tx, request_id, -32602, "missing tool name", None).await;
                return;
            };
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let meta = match extract_invocation_meta(&params) {
                Ok(parsed) => parsed,
                Err(err) => {
                    send_jsonrpc_error(writer_tx, request_id, -32602, &err, None).await;
                    return;
                }
            };
            let cancellation = CancellationToken::new();
            let admission = {
                let mut active = in_flight.lock().expect("in-flight request map");
                if active.contains_key(&id_key) {
                    Err((-32600, "duplicate in-flight request id"))
                } else if active.len() >= MAX_IN_FLIGHT_CALLS {
                    Err((
                        -32000,
                        "provider overloaded: maximum concurrent tool calls reached",
                    ))
                } else {
                    active.insert(id_key.clone(), cancellation.clone());
                    Ok(())
                }
            };
            if let Err((code, message)) = admission {
                send_jsonrpc_error(writer_tx, request_id, code, message, None).await;
                return;
            }
            let handler_clone = Arc::clone(handler);
            let writer_clone = writer_tx.clone();
            let in_flight_clone = Arc::clone(in_flight);
            let host_clone = host_client.clone();
            tokio::spawn(async move {
                let _cleanup = InFlightCleanup {
                    map: in_flight_clone,
                    key: id_key,
                };
                let call_request = ToolCallRequest {
                    request_id: request_id.clone(),
                    tool_name,
                    arguments,
                    meta,
                    cancellation,
                    host: host_clone,
                };
                let reply = handler_clone.call_tool(call_request).await;
                let wire = match reply {
                    ToolCallReply::Result(result) => {
                        if let Some(structured) = result.structured_content.as_ref() {
                            match serde_json::to_vec(structured) {
                                Ok(bytes) if bytes.len() <= MAX_STRUCTURED_CONTENT_BYTES => {}
                                Ok(_) => {
                                    send_jsonrpc_error(
                                        &writer_clone,
                                        request_id,
                                        -32000,
                                        "tool structuredContent exceeds 512 KiB limit",
                                        None,
                                    )
                                    .await;
                                    return;
                                }
                                Err(err) => {
                                    send_jsonrpc_error(
                                        &writer_clone,
                                        request_id,
                                        -32000,
                                        &format!("failed to encode structuredContent: {err}"),
                                        None,
                                    )
                                    .await;
                                    return;
                                }
                            }
                        }
                        json!({
                            "jsonrpc": "2.0",
                            "id": request_id,
                            "result": result,
                        })
                    }
                    ToolCallReply::JsonRpcError {
                        code,
                        message,
                        data,
                    } => build_jsonrpc_error_frame(&request_id, code, &message, data),
                };
                send_frame_or_error(&writer_clone, &request_id, &wire).await;
            });
        }
        (Some(unknown_method), Some(request_id)) => {
            send_jsonrpc_error(
                writer_tx,
                request_id,
                -32601,
                &format!("method not found: {unknown_method}"),
                None,
            )
            .await;
        }
        _ => {}
    }
}

fn build_jsonrpc_error_frame(
    request_id: &Value,
    code: i64,
    message: &str,
    data: Option<Value>,
) -> Value {
    let mut error_obj = json!({
        "code": code,
        "message": sanitize_error_message(message),
    });
    if let Some(extra) = data.filter(Value::is_object) {
        error_obj["data"] = extra;
    }
    json!({
        "jsonrpc": "2.0",
        "id": request_id,
        "error": error_obj,
    })
}

async fn send_frame_or_error(writer_tx: &mpsc::Sender<Vec<u8>>, request_id: &Value, wire: &Value) {
    match encode_line_frame(wire) {
        Ok(encoded) => {
            let _ = writer_tx.send(encoded).await;
        }
        Err(err) => {
            let fallback = build_jsonrpc_error_frame(
                request_id,
                -32000,
                &format!("response framing failed: {err}"),
                None,
            );
            if let Ok(encoded) = encode_line_frame(&fallback) {
                let _ = writer_tx.send(encoded).await;
                return;
            }
            let minimal =
                build_jsonrpc_error_frame(&Value::Null, -32000, "response framing failed", None);
            if let Ok(encoded) = encode_line_frame(&minimal) {
                let _ = writer_tx.send(encoded).await;
            }
        }
    }
}

async fn send_jsonrpc_error(
    writer_tx: &mpsc::Sender<Vec<u8>>,
    request_id: Value,
    code: i64,
    message: &str,
    data: Option<Value>,
) {
    let wire = build_jsonrpc_error_frame(&request_id, code, message, data);
    send_frame_or_error(writer_tx, &request_id, &wire).await;
}

fn extract_invocation_meta(params: &Value) -> Result<InvocationMeta, String> {
    let Some(meta_value) = params.get("_meta") else {
        return Ok(InvocationMeta::default());
    };
    let Some(meta_object) = meta_value.as_object() else {
        return Err("invalid _meta object".to_owned());
    };
    let Some(liyanlabs_value) = meta_object.get("liyanlabs") else {
        return Ok(InvocationMeta::default());
    };
    if !liyanlabs_value.is_object() {
        return Err("invalid _meta.liyanlabs object".to_owned());
    }
    let parsed: InvocationMeta = serde_json::from_value(liyanlabs_value.clone())
        .map_err(|err| format!("invalid _meta.liyanlabs metadata: {err}"))?;
    parsed.validate()?;
    Ok(parsed)
}

fn canonical_id_key(id: &Value) -> Result<String, String> {
    match id {
        Value::String(text) if !text.is_empty() && text.len() <= 256 => Ok(format!("s:{text}")),
        Value::Number(num) => {
            if let Some(signed) = num.as_i64() {
                Ok(format!("n:{signed}"))
            } else if let Some(unsigned) = num.as_u64() {
                Ok(format!("n:{unsigned}"))
            } else {
                Err("non-integer JSON-RPC id".to_owned())
            }
        }
        _ => Err("unsupported JSON-RPC id".to_owned()),
    }
}

pub fn encode_line_frame(value: &Value) -> Result<Vec<u8>, String> {
    let mut encoded =
        serde_json::to_vec(value).map_err(|err| format!("failed to serialize frame: {err}"))?;
    if encoded.is_empty() || encoded.len() > MAX_FRAME_BYTES || encoded.contains(&b'\n') {
        return Err("encoded JSON-RPC frame violates framing bounds".to_owned());
    }
    encoded.push(b'\n');
    Ok(encoded)
}

async fn read_bounded_line<Reader: AsyncBufRead + Unpin>(
    reader: &mut Reader,
    buffer: &mut Vec<u8>,
) -> std::io::Result<usize> {
    let mut total_read = 0usize;
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            return Ok(total_read);
        }
        let newline_pos = available.iter().position(|byte| *byte == b'\n');
        let consume_len = newline_pos.map_or(available.len(), |idx| idx + 1);
        if buffer.len().saturating_add(consume_len) > MAX_FRAME_BYTES + 1 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "JSON-RPC frame exceeds 1 MiB limit",
            ));
        }
        buffer.extend_from_slice(&available[..consume_len]);
        reader.consume(consume_len);
        total_read += consume_len;
        if newline_pos.is_some() {
            if buffer.last() == Some(&b'\n') {
                buffer.pop();
            }
            if buffer.last() == Some(&b'\r') {
                buffer.pop();
            }
            return Ok(total_read);
        }
    }
}

fn sanitize_error_message(message: &str) -> String {
    let cleaned: String = message
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return "provider error".to_owned();
    }
    truncate_utf8(trimmed, 1900)
}

fn sanitize_text(message: &str) -> String {
    let cleaned: String = message
        .chars()
        .filter(|character| *character != '\0')
        .collect();
    if cleaned.is_empty() {
        return "operation failed".to_owned();
    }
    truncate_utf8(&cleaned, MAX_TEXT_BYTES)
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_owned();
    }
    let mut boundary = max_bytes;
    while boundary > 0 && !input.is_char_boundary(boundary) {
        boundary -= 1;
    }
    input[..boundary].to_owned()
}
