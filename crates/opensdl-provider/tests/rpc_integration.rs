use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Value};
use tempfile::tempdir;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use opensdl_provider::catalog::{self, ToolCatalogDocument};
use opensdl_provider::handlers::{OpenSdlDispatcher, REGISTERED_TOOL_NAMES};
use opensdl_provider::media::MediaManager;
use opensdl_provider::rpc::{
    encode_line_frame, serve_duplex, PromptField, PromptSpec, RpcHandler, ToolCallReply,
    ToolCallRequest, MAX_STRUCTURED_CONTENT_BYTES,
};
use opensdl_provider::{ProviderBootstrap, ProviderContext, BOOTSTRAP_PROTOCOL};

async fn send_frame(writer: &mut DuplexStream, value: &Value) {
    let encoded = encode_line_frame(value).expect("encode jsonrpc frame");
    writer.write_all(&encoded).await.expect("write frame");
    writer.flush().await.expect("flush frame");
}

async fn read_frame(reader: &mut BufReader<DuplexStream>) -> Value {
    let mut line = String::new();
    let count = tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line))
        .await
        .expect("read frame timeout")
        .expect("read frame io");
    assert!(count > 0, "unexpected EOF while reading frame");
    serde_json::from_str(line.trim_end()).expect("parse jsonrpc frame")
}

struct MultiplexTestHandler {
    slow_started: Arc<Notify>,
    slow_release: Arc<Notify>,
    cancelled_seen: Arc<Notify>,
    media: Arc<MediaManager>,
}

#[async_trait]
impl RpcHandler for MultiplexTestHandler {
    async fn call_tool(&self, request: ToolCallRequest) -> ToolCallReply {
        match request.tool_name.as_str() {
            "test.slow" => {
                self.slow_started.notify_one();
                tokio::select! {
                    biased;
                    _ = request.cancellation.cancelled() => {
                        self.cancelled_seen.notify_one();
                        ToolCallReply::tool_error("cancelled", "request cancelled by host")
                    }
                    _ = self.slow_release.notified() => {
                        ToolCallReply::ok(json!({ "kind": "slow", "done": true }))
                    }
                }
            }
            "test.fast" => ToolCallReply::ok(json!({
                "kind": "fast",
                "echo": request.arguments.get("tag").cloned().unwrap_or(Value::Null),
            })),
            "test.oversize" => ToolCallReply::ok(json!({
                "blob": "x".repeat(MAX_STRUCTURED_CONTENT_BYTES + 1024),
            })),
            "test.reverse_rpc" => {
                let assertion = match request
                    .host
                    .request_identity_assertion(
                        "lab-alpha-01".to_owned(),
                        vec!["opensdl:read".to_owned(), "opensdl:operate".to_owned()],
                        &request.cancellation,
                    )
                    .await
                {
                    Ok(reply) => reply,
                    Err(err) => return ToolCallReply::tool_error("identity_failed", err),
                };
                let prompt_spec = PromptSpec {
                    title: "Pair Laboratory".to_owned(),
                    description: "Enter invitation".to_owned(),
                    cancel_label: "Cancel".to_owned(),
                    submit_label: "Submit".to_owned(),
                    fields: vec![PromptField {
                        name: "invitation".to_owned(),
                        label: "Invitation".to_owned(),
                        field_type: "password".to_owned(),
                        required: Some(true),
                        min_length: Some(4),
                        max_length: Some(128),
                        format: None,
                        placeholder: None,
                        default_value: None,
                        options: None,
                    }],
                    timeout_ms: Some(10_000),
                };
                let prompt_reply = match request
                    .host
                    .request_prompt(prompt_spec, &request.cancellation)
                    .await
                {
                    Ok(reply) => reply,
                    Err(err) => return ToolCallReply::tool_error("prompt_failed", err),
                };
                ToolCallReply::ok(json!({
                    "token": assertion.token,
                    "expires_at": assertion.expires_at,
                    "submitted": prompt_reply.submitted,
                    "invitation": prompt_reply.values.get("invitation").cloned().unwrap_or_default(),
                }))
            }
            _ => ToolCallReply::rpc_error(-32601, "unknown test tool"),
        }
    }

    async fn handle_media_stop(&self, reason: &str) {
        self.media.stop_all(reason).await;
    }
}

#[tokio::test]
async fn concurrent_tools_call_multiplexing_responds_out_of_order() {
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);

    let slow_started = Arc::new(Notify::new());
    let slow_release = Arc::new(Notify::new());
    let handler = Arc::new(MultiplexTestHandler {
        slow_started: Arc::clone(&slow_started),
        slow_release: Arc::clone(&slow_release),
        cancelled_seen: Arc::new(Notify::new()),
        media: Arc::new(MediaManager::new()),
    });
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            handler,
            server_shutdown,
        )
        .await
    });

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "protocolVersion": "2025-03-26" }
        }),
    )
    .await;
    let init_reply = read_frame(&mut host_reader).await;
    assert_eq!(init_reply["id"], 1);
    assert_eq!(init_reply["result"]["protocolVersion"], "2025-03-26");
    assert_eq!(
        init_reply["result"]["serverInfo"]["name"],
        "liyanlabs-plugin-opensdl"
    );

    send_frame(
        &mut host_write,
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    )
    .await;

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": { "name": "test.slow", "arguments": {} }
        }),
    )
    .await;
    tokio::time::timeout(Duration::from_secs(2), slow_started.notified())
        .await
        .expect("slow request started");

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": { "name": "test.fast", "arguments": { "tag": "immediate" } }
        }),
    )
    .await;
    let first_reply = read_frame(&mut host_reader).await;
    assert_eq!(first_reply["id"], 11);
    assert_eq!(first_reply["result"]["isError"], false);
    assert_eq!(
        first_reply["result"]["structuredContent"]["echo"],
        "immediate"
    );

    slow_release.notify_one();
    let second_reply = read_frame(&mut host_reader).await;
    assert_eq!(second_reply["id"], 10);
    assert_eq!(second_reply["result"]["isError"], false);
    assert_eq!(second_reply["result"]["structuredContent"]["done"], true);

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
}

#[tokio::test]
async fn cancel_and_media_stop_notifications_preserve_persistent_session() {
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);

    let slow_started = Arc::new(Notify::new());
    let cancelled_seen = Arc::new(Notify::new());
    let media = Arc::new(MediaManager::new());

    let stream_cancel_one = CancellationToken::new();
    let stream_clone_one = stream_cancel_one.clone();
    let stream_handle_one = tokio::spawn(async move {
        stream_clone_one.cancelled().await;
    });
    media
        .register_managed_stream(
            "cam:front".to_owned(),
            "gen-1".to_owned(),
            stream_cancel_one.clone(),
            stream_handle_one,
        )
        .await;
    let stream_cancel_two = CancellationToken::new();
    let stream_clone_two = stream_cancel_two.clone();
    let stream_handle_two = tokio::spawn(async move {
        stream_clone_two.cancelled().await;
    });
    media
        .register_managed_stream(
            "cam:overhead".to_owned(),
            "gen-2".to_owned(),
            stream_cancel_two.clone(),
            stream_handle_two,
        )
        .await;
    assert_eq!(media.active_count().await, 2);

    let handler = Arc::new(MultiplexTestHandler {
        slow_started: Arc::clone(&slow_started),
        slow_release: Arc::new(Notify::new()),
        cancelled_seen: Arc::clone(&cancelled_seen),
        media: Arc::clone(&media),
    });
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            handler,
            server_shutdown,
        )
        .await
    });

    let req_uuid = Uuid::new_v4().to_string();
    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": req_uuid,
            "method": "tools/call",
            "params": { "name": "test.slow", "arguments": {} }
        }),
    )
    .await;
    tokio::time::timeout(Duration::from_secs(2), slow_started.notified())
        .await
        .expect("slow request started");

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/liyanlabs/cancel",
            "params": { "requestId": req_uuid }
        }),
    )
    .await;
    tokio::time::timeout(Duration::from_secs(2), cancelled_seen.notified())
        .await
        .expect("cancel token fired");
    let cancelled_reply = read_frame(&mut host_reader).await;
    assert_eq!(cancelled_reply["id"], req_uuid);
    assert_eq!(cancelled_reply["result"]["isError"], true);
    assert_eq!(
        cancelled_reply["result"]["structuredContent"]["error"]["code"],
        "cancelled"
    );

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/liyanlabs/media-stop",
            "params": { "reason": "grant_revoked" }
        }),
    )
    .await;
    tokio::time::timeout(Duration::from_secs(2), async {
        while media.active_count().await > 0 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("media streams stopped");
    assert!(stream_cancel_one.is_cancelled());
    assert!(stream_cancel_two.is_cancelled());
    assert_eq!(media.active_count().await, 0);

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "after-cancel",
            "method": "tools/call",
            "params": { "name": "test.fast", "arguments": { "tag": "still-alive" } }
        }),
    )
    .await;
    let followup = read_frame(&mut host_reader).await;
    assert_eq!(followup["id"], "after-cancel");
    assert_eq!(followup["result"]["isError"], false);
    assert_eq!(
        followup["result"]["structuredContent"]["echo"],
        "still-alive"
    );

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
}

#[tokio::test]
async fn reverse_rpc_identity_assertion_and_prompt_round_trip() {
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);

    let handler = Arc::new(MultiplexTestHandler {
        slow_started: Arc::new(Notify::new()),
        slow_release: Arc::new(Notify::new()),
        cancelled_seen: Arc::new(Notify::new()),
        media: Arc::new(MediaManager::new()),
    });
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            handler,
            server_shutdown,
        )
        .await
    });

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": 77,
            "method": "tools/call",
            "params": { "name": "test.reverse_rpc", "arguments": {} }
        }),
    )
    .await;

    let identity_req = read_frame(&mut host_reader).await;
    assert_eq!(identity_req["method"], "liyanlabs/identity-assertion");
    assert_eq!(identity_req["params"]["audience"], "lab-alpha-01");
    assert_eq!(
        identity_req["params"]["scopes"],
        json!(["opensdl:read", "opensdl:operate"])
    );
    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": identity_req["id"],
            "result": {
                "token": "signed-account-jwt-001",
                "expiresAt": 1999999999
            }
        }),
    )
    .await;

    let prompt_req = read_frame(&mut host_reader).await;
    assert_eq!(prompt_req["method"], "liyanlabs/prompt");
    assert_eq!(prompt_req["params"]["title"], "Pair Laboratory");
    assert_eq!(prompt_req["params"]["fields"][0]["name"], "invitation");
    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": prompt_req["id"],
            "result": {
                "submitted": true,
                "values": {
                    "invitation": "opensdl-pair-v1-secret"
                }
            }
        }),
    )
    .await;

    let tool_reply = read_frame(&mut host_reader).await;
    assert_eq!(tool_reply["id"], 77);
    assert_eq!(tool_reply["result"]["isError"], false);
    assert_eq!(
        tool_reply["result"]["structuredContent"],
        json!({
            "token": "signed-account-jwt-001",
            "expires_at": 1999999999,
            "submitted": true,
            "invitation": "opensdl-pair-v1-secret"
        })
    );

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
}

#[tokio::test]
async fn tools_list_matches_canonical_tools_json_and_all_handlers_registered() {
    catalog::validate_catalog(catalog::catalog()).expect("embedded catalog passes validation");

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let disk_path = manifest_dir
        .parent()
        .and_then(|dir| dir.parent())
        .expect("workspace root")
        .join("liyanlabs-plugin")
        .join("tools.json");
    let disk_raw = std::fs::read_to_string(&disk_path).expect("read liyanlabs-plugin/tools.json");
    let disk_doc: ToolCatalogDocument =
        serde_json::from_str(&disk_raw).expect("parse liyanlabs-plugin/tools.json");
    catalog::validate_catalog(&disk_doc).expect("disk tools.json passes validation");

    let declared_names: BTreeSet<&str> = disk_doc
        .tools
        .iter()
        .map(|tool| tool.name.as_str())
        .collect();
    let registered_names: BTreeSet<&str> = REGISTERED_TOOL_NAMES.iter().copied().collect();
    assert_eq!(
        declared_names, registered_names,
        "declared tools.json entries must match registered handlers 1:1"
    );
    assert_eq!(declared_names.len(), 46);

    let temp = tempdir().expect("tempdir");
    let context = ProviderContext::new(
        temp.path().to_path_buf(),
        None,
        Some("owner-user-1".to_owned()),
        Some("dev".to_owned()),
    )
    .await
    .expect("create provider context");
    let dispatcher = Arc::new(OpenSdlDispatcher::new(context.clone()));

    let (mut host_write, server_read) = tokio::io::duplex(256 * 1024);
    let (server_write, host_read) = tokio::io::duplex(256 * 1024);
    let mut host_reader = BufReader::new(host_read);
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            dispatcher,
            server_shutdown,
        )
        .await
    });

    send_frame(
        &mut host_write,
        &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} }),
    )
    .await;
    let list_reply = read_frame(&mut host_reader).await;
    let wire_tools = list_reply["result"]["tools"]
        .as_array()
        .expect("tools/list array");
    assert_eq!(wire_tools.len(), disk_doc.tools.len());
    for (wire_entry, declared) in wire_tools.iter().zip(disk_doc.tools.iter()) {
        assert_eq!(wire_entry["name"], declared.name);
        assert_eq!(wire_entry["description"], declared.description);
        let declared_schema: Value =
            serde_json::from_str(declared.input_schema.get()).expect("parse declared schema");
        assert_eq!(wire_entry["inputSchema"], declared_schema);
        assert_eq!(
            wire_entry["annotations"]["readOnlyHint"],
            declared.read_only
        );
    }
    let camera_publish = disk_doc
        .tools
        .iter()
        .find(|tool| tool.name == "camera.publish")
        .expect("camera.publish declared");
    assert!(camera_publish.read_only);
    assert_eq!(camera_publish.visibility.as_deref(), Some("internal"));
    assert_eq!(camera_publish.team_role.as_deref(), Some("viewer"));
    assert_eq!(camera_publish.effect_class.as_deref(), Some("read"));
    assert_eq!(camera_publish.confirmation.as_deref(), Some("never"));

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "nonexistent.tool", "arguments": {} }
        }),
    )
    .await;
    let unknown_reply = read_frame(&mut host_reader).await;
    assert_eq!(unknown_reply["error"]["code"], -32601);

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
    context.shutdown().await;
}

#[tokio::test]
async fn malformed_meta_liyanlabs_fails_closed_with_invalid_params() {
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);

    let handler = Arc::new(MultiplexTestHandler {
        slow_started: Arc::new(Notify::new()),
        slow_release: Arc::new(Notify::new()),
        cancelled_seen: Arc::new(Notify::new()),
        media: Arc::new(MediaManager::new()),
    });
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            handler,
            server_shutdown,
        )
        .await
    });

    for (req_id, bad_meta) in [
        ("meta-not-object", json!("not-an-object")),
        ("liyanlabs-not-object", json!({ "liyanlabs": "bad" })),
        (
            "actor-missing-user-id",
            json!({ "liyanlabs": { "actor": { "role": "viewer" } } }),
        ),
        (
            "actor-unknown-field",
            json!({ "liyanlabs": { "actor": { "user_id": "u1", "isOwner": false } } }),
        ),
        (
            "actor-empty-user-id",
            json!({ "liyanlabs": { "actor": { "user_id": "   " } } }),
        ),
        (
            "meta-unknown-key",
            json!({ "liyanlabs": { "unexpectedKey": true } }),
        ),
    ] {
        send_frame(
            &mut host_write,
            &json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "method": "tools/call",
                "params": {
                    "name": "test.fast",
                    "arguments": { "tag": "blocked" },
                    "_meta": bad_meta
                }
            }),
        )
        .await;
        let reply = read_frame(&mut host_reader).await;
        assert_eq!(reply["id"], req_id);
        assert_eq!(reply["error"]["code"], -32602);
    }

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "meta-absent-liyanlabs",
            "method": "tools/call",
            "params": {
                "name": "test.fast",
                "arguments": { "tag": "allowed" },
                "_meta": { "other": 1 }
            }
        }),
    )
    .await;
    let ok_reply = read_frame(&mut host_reader).await;
    assert_eq!(ok_reply["id"], "meta-absent-liyanlabs");
    assert_eq!(ok_reply["result"]["isError"], false);
    assert_eq!(ok_reply["result"]["structuredContent"]["echo"], "allowed");

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
}

#[tokio::test]
async fn duplicate_in_flight_request_id_rejected_without_clobbering_cancellation() {
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);

    let slow_started = Arc::new(Notify::new());
    let cancelled_seen = Arc::new(Notify::new());
    let handler = Arc::new(MultiplexTestHandler {
        slow_started: Arc::clone(&slow_started),
        slow_release: Arc::new(Notify::new()),
        cancelled_seen: Arc::clone(&cancelled_seen),
        media: Arc::new(MediaManager::new()),
    });
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            handler,
            server_shutdown,
        )
        .await
    });

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "dup-id",
            "method": "tools/call",
            "params": { "name": "test.slow", "arguments": {} }
        }),
    )
    .await;
    tokio::time::timeout(Duration::from_secs(2), slow_started.notified())
        .await
        .expect("initial slow request started");

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "dup-id",
            "method": "tools/call",
            "params": { "name": "test.fast", "arguments": { "tag": "collision" } }
        }),
    )
    .await;
    let duplicate_reply = read_frame(&mut host_reader).await;
    assert_eq!(duplicate_reply["id"], "dup-id");
    assert_eq!(duplicate_reply["error"]["code"], -32600);

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/liyanlabs/cancel",
            "params": { "requestId": "dup-id" }
        }),
    )
    .await;
    tokio::time::timeout(Duration::from_secs(2), cancelled_seen.notified())
        .await
        .expect("original cancellation token preserved");
    let cancelled_reply = read_frame(&mut host_reader).await;
    assert_eq!(cancelled_reply["id"], "dup-id");
    assert_eq!(cancelled_reply["result"]["isError"], true);
    assert_eq!(
        cancelled_reply["result"]["structuredContent"]["error"]["code"],
        "cancelled"
    );

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
}

#[tokio::test]
async fn oversize_structured_content_returns_bounded_jsonrpc_error() {
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);

    let handler = Arc::new(MultiplexTestHandler {
        slow_started: Arc::new(Notify::new()),
        slow_release: Arc::new(Notify::new()),
        cancelled_seen: Arc::new(Notify::new()),
        media: Arc::new(MediaManager::new()),
    });
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            handler,
            server_shutdown,
        )
        .await
    });

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": 901,
            "method": "tools/call",
            "params": { "name": "test.oversize", "arguments": {} }
        }),
    )
    .await;
    let reply = read_frame(&mut host_reader).await;
    assert_eq!(reply["id"], 901);
    assert_eq!(reply["error"]["code"], -32000);

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
}

#[test]
fn bootstrap_validation_enforces_strict_opensdl_contract() {
    let temp_dir = tempdir().expect("tempdir");
    let abs_dir = temp_dir.path().to_string_lossy().into_owned();
    let valid_payload = json!({
        "protocol": BOOTSTRAP_PROTOCOL,
        "provider": "opensdl",
        "binding": {
            "owner": "owner-1",
            "deviceId": "dev-1",
            "generation": 1,
            "installationId": "inst-1",
            "capabilityKey": "opensdl.tools",
            "releaseDigest": "a".repeat(64)
        },
        "configurationSchemaDigest": "",
        "configurationVersion": 0,
        "configuration": {},
        "localDataDirectory": abs_dir,
        "deploymentChannel": "dev"
    });
    let encoded_valid = serde_json::to_vec(&valid_payload).expect("encode valid bootstrap");
    assert!(ProviderBootstrap::decode_opensdl(&encoded_valid).is_ok());

    let mut wrong_provider = valid_payload.clone();
    wrong_provider["provider"] = json!("other");
    assert!(
        ProviderBootstrap::decode_opensdl(&serde_json::to_vec(&wrong_provider).unwrap()).is_err()
    );

    let mut non_empty_config = valid_payload.clone();
    non_empty_config["configuration"] = json!({ "secret": "value" });
    assert!(
        ProviderBootstrap::decode_opensdl(&serde_json::to_vec(&non_empty_config).unwrap()).is_err()
    );

    let mut relative_dir = valid_payload.clone();
    relative_dir["localDataDirectory"] = json!("relative/data");
    assert!(
        ProviderBootstrap::decode_opensdl(&serde_json::to_vec(&relative_dir).unwrap()).is_err()
    );

    let mut with_channel = valid_payload.clone();
    with_channel["channel"] = json!({
        "journalAuthority": "auth",
        "journalRoot": "/tmp/journal"
    });
    assert!(
        ProviderBootstrap::decode_opensdl(&serde_json::to_vec(&with_channel).unwrap()).is_err()
    );

    let mut unknown_field = valid_payload;
    unknown_field["unexpected"] = json!(true);
    assert!(
        ProviderBootstrap::decode_opensdl(&serde_json::to_vec(&unknown_field).unwrap()).is_err()
    );
}
