use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use osdl_proto::v1 as pb;
use serde_json::{json, Value};
use tokio::process::Child;
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tonic::metadata::MetadataValue;
use tonic::transport::{Channel, Endpoint};
use uuid::Uuid;

use super::{
    RuntimeStatus, ACCOUNT_RENEW_LEAD_SECS, ACCOUNT_RENEW_MIN_SLEEP_SECS, CONNECT_TIMEOUT,
    READY_POLL_INTERVAL, READY_TIMEOUT, RPC_TIMEOUT,
};
use crate::config::{local_profile_dir, publish_active_cli, ActiveCliPublication, Connections};
use crate::grpc::OsdlClientManager;
use crate::public_projection::is_valid_laboratory_icon;
use crate::rpc::{HostRpcClient, IdentityAssertionResponse, PromptField, PromptSpec};

pub fn build_inspection_value(
    saved: &Connections,
    status: &RuntimeStatus,
    hub: Option<Value>,
) -> Value {
    json!({
        "config": saved.selected_profile().map(|entry| &entry.config),
        "selected_profile_id": saved.selected_profile().map(|entry| entry.id),
        "connections": saved.saved_views(),
        "status": status,
        "hub": hub,
    })
}

pub(super) fn sync_cached_profile_metadata(
    saved: &mut Connections,
    status: &RuntimeStatus,
) -> bool {
    if status.state != "running" {
        return false;
    }
    let Some(profile_id) = status.profile_id else {
        return false;
    };
    let before = saved.profile(profile_id).cloned();
    let (name, description, icon) = match &status.laboratory {
        Some(profile) => (
            Some(profile.name.clone()),
            Some(profile.description.clone()),
            Some(profile.icon.clone()),
        ),
        None => (None, None, None),
    };
    let has_physical = status.capabilities.map(|caps| caps.has_physical);
    saved.update_cached_metadata(profile_id, name, description, icon, has_physical);
    saved.profile(profile_id) != before.as_ref()
}

pub(super) async fn request_account_identity_assertion(
    host: &HostRpcClient,
    lab_id: &str,
    cancel: &CancellationToken,
) -> Result<(IdentityAssertionResponse, &'static str), String> {
    match host
        .request_identity_assertion(
            lab_id.to_owned(),
            vec!["opensdl:read".to_owned(), "opensdl:operate".to_owned()],
            cancel,
        )
        .await
    {
        Ok(assertion) => Ok((assertion, "operate")),
        Err(operate_err) => {
            if cancel.is_cancelled() {
                return Err(operate_err);
            }
            let read_assertion = host
                .request_identity_assertion(
                    lab_id.to_owned(),
                    vec!["opensdl:read".to_owned()],
                    cancel,
                )
                .await?;
            Ok((read_assertion, "read"))
        }
    }
}

pub(super) async fn run_interactive_pairing(
    store: &osdl_auth::ProfileStore,
    store_key: &str,
    expected_endpoint: &str,
    replace_pairing: bool,
    host: &HostRpcClient,
    cancel: &CancellationToken,
) -> Result<(), String> {
    let invite_prompt = PromptSpec {
        title: "Pair Remote OpenSDL Laboratory".to_owned(),
        description: truncate_prompt_text(&format!("Endpoint: {expected_endpoint}"), 120),
        cancel_label: "Cancel".to_owned(),
        submit_label: "Continue".to_owned(),
        fields: vec![PromptField {
            name: "invitation".to_owned(),
            label: "Pairing Invitation".to_owned(),
            field_type: "password".to_owned(),
            required: Some(true),
            min_length: Some(16),
            max_length: Some(8192),
            format: None,
            placeholder: Some("opensdl-pair-v1...".to_owned()),
            default_value: None,
            options: None,
        }],
        timeout_ms: Some(90_000),
    };
    let invite_reply = host.request_prompt(invite_prompt, cancel).await?;
    if !invite_reply.submitted {
        return Err("pairing cancelled by user".to_owned());
    }
    let raw_invitation = invite_reply
        .values
        .get("invitation")
        .map(|val| val.trim())
        .filter(|val| !val.is_empty())
        .ok_or_else(|| "pairing invitation was empty".to_owned())?;
    let invitation = osdl_auth::Invitation::parse(raw_invitation)
        .map_err(|err| format!("invalid pairing invitation: {err}"))?;
    if invitation.endpoint != expected_endpoint {
        return Err("invitation endpoint does not match configured laboratory".to_owned());
    }
    let described = osdl_auth::inspect_invitation(&invitation)
        .await
        .map_err(|err| format!("failed to inspect invitation: {err}"))?;
    let access_text = match pb::GrantAccess::try_from(described.access) {
        Ok(pb::GrantAccess::Operate) => "operate",
        _ => "read",
    };
    let confirm_desc = truncate_prompt_text(
        &format!(
            "Instance {} ({}) access: {}",
            described.instance, described.lab_id, access_text
        ),
        120,
    );
    let confirm_prompt = PromptSpec {
        title: if replace_pairing {
            "Replace Laboratory Pairing".to_owned()
        } else {
            "Confirm Laboratory Pairing".to_owned()
        },
        description: confirm_desc,
        cancel_label: "Cancel".to_owned(),
        submit_label: "Pair".to_owned(),
        fields: Vec::new(),
        timeout_ms: Some(60_000),
    };
    let confirm_reply = host.request_prompt(confirm_prompt, cancel).await?;
    if !confirm_reply.submitted {
        return Err("pairing confirmation declined by user".to_owned());
    }
    store
        .pair(store_key, &invitation, "LiyanLabs Desktop", replace_pairing)
        .await
        .map_err(|err| format!("pairing failed: {err}"))?;
    Ok(())
}

const ACCOUNT_RENEW_INITIAL_BACKOFF_SECS: u64 = 15;
const ACCOUNT_RENEW_MAX_BACKOFF_SECS: u64 = 60;

pub(super) struct AccountRenewalParams {
    pub channel: Channel,
    pub endpoint: String,
    pub lab_id: String,
    pub instance: String,
    pub profile_id: Uuid,
    pub initial_expires_at: i64,
    pub data_dir: PathBuf,
    pub grpc: Arc<OsdlClientManager>,
    pub status: Arc<Mutex<RuntimeStatus>>,
    pub lifecycle_epoch: Arc<AtomicU64>,
    pub expected_epoch: u64,
    pub host: HostRpcClient,
    pub cancel: CancellationToken,
}

fn next_renewal_sleep(next_expiry: i64) -> Duration {
    let now_secs = osdl_auth::now() as i64;
    let wait_secs = next_expiry
        .saturating_sub(now_secs)
        .saturating_sub(ACCOUNT_RENEW_LEAD_SECS)
        .max(ACCOUNT_RENEW_MIN_SLEEP_SECS as i64) as u64;
    Duration::from_secs(wait_secs)
}

async fn record_renewal_error(
    status: &Mutex<RuntimeStatus>,
    lifecycle_epoch: &AtomicU64,
    expected_epoch: u64,
    message: String,
) -> bool {
    let mut guard = status.lock().await;
    if lifecycle_epoch.load(Ordering::SeqCst) != expected_epoch {
        return false;
    }
    guard.last_error = Some(json!({ "message": message }));
    true
}

pub(super) fn spawn_account_renewal_task(params: AccountRenewalParams) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut sleep_duration = next_renewal_sleep(params.initial_expires_at);
        let mut retry_backoff_secs = ACCOUNT_RENEW_INITIAL_BACKOFF_SECS;
        loop {
            if params.lifecycle_epoch.load(Ordering::SeqCst) != params.expected_epoch {
                break;
            }
            tokio::select! {
                biased;
                _ = params.cancel.cancelled() => break,
                _ = tokio::time::sleep(sleep_duration) => {}
            }
            if params.lifecycle_epoch.load(Ordering::SeqCst) != params.expected_epoch {
                break;
            }
            let (assertion, access_label) = match request_account_identity_assertion(
                &params.host,
                &params.lab_id,
                &params.cancel,
            )
            .await
            {
                Ok(pair) => pair,
                Err(err) => {
                    if !record_renewal_error(
                        &params.status,
                        &params.lifecycle_epoch,
                        params.expected_epoch,
                        format!("account identity assertion renewal failed: {err}"),
                    )
                    .await
                    {
                        break;
                    }
                    sleep_duration = Duration::from_secs(retry_backoff_secs);
                    retry_backoff_secs =
                        (retry_backoff_secs.saturating_mul(2)).min(ACCOUNT_RENEW_MAX_BACKOFF_SECS);
                    continue;
                }
            };
            let Ok(header) = MetadataValue::try_from(format!("Bearer {}", assertion.token)) else {
                if !record_renewal_error(
                    &params.status,
                    &params.lifecycle_epoch,
                    params.expected_epoch,
                    "renewed account token contains invalid ASCII metadata".to_owned(),
                )
                .await
                {
                    break;
                }
                sleep_duration = Duration::from_secs(retry_backoff_secs);
                retry_backoff_secs =
                    (retry_backoff_secs.saturating_mul(2)).min(ACCOUNT_RENEW_MAX_BACKOFF_SECS);
                continue;
            };
            let mut auth_client =
                pb::authentication_client::AuthenticationClient::new(params.channel.clone());
            let mut renew_req = tonic::Request::new(pb::AuthenticationRenewRequest {});
            renew_req.metadata_mut().insert("authorization", header);
            let renewed_expiry = match auth_client.renew(renew_req).await {
                Ok(resp) => resp.into_inner().expires_at,
                Err(status) => {
                    if !record_renewal_error(
                        &params.status,
                        &params.lifecycle_epoch,
                        params.expected_epoch,
                        format!("remote account lease renewal failed: {}", status.message()),
                    )
                    .await
                    {
                        break;
                    }
                    sleep_duration = Duration::from_secs(retry_backoff_secs);
                    retry_backoff_secs =
                        (retry_backoff_secs.saturating_mul(2)).min(ACCOUNT_RENEW_MAX_BACKOFF_SECS);
                    continue;
                }
            };
            let effective_expiry = renewed_expiry.max(assertion.expires_at);
            {
                let mut guard = params.status.lock().await;
                if params.lifecycle_epoch.load(Ordering::SeqCst) != params.expected_epoch {
                    break;
                }
                if let Err(err) = params.grpc.update_bearer_token(&assertion.token).await {
                    guard.last_error = Some(json!({
                        "message": format!("failed to apply renewed bearer token: {err}"),
                    }));
                    drop(guard);
                    sleep_duration = Duration::from_secs(retry_backoff_secs);
                    retry_backoff_secs =
                        (retry_backoff_secs.saturating_mul(2)).min(ACCOUNT_RENEW_MAX_BACKOFF_SECS);
                    continue;
                }
                let _ = publish_active_cli(
                    &params.data_dir,
                    &ActiveCliPublication::tcp_bearer(
                        params.endpoint.clone(),
                        Some(assertion.token),
                        Some(params.instance.clone()),
                        Some(params.profile_id),
                    ),
                );
                if let Some(auth_details) = guard.authorization.as_mut() {
                    auth_details.expires_at = effective_expiry;
                    auth_details.access = Some(access_label);
                }
                guard.last_error = None;
            }
            retry_backoff_secs = ACCOUNT_RENEW_INITIAL_BACKOFF_SECS;
            sleep_duration = next_renewal_sleep(effective_expiry);
        }
    })
}

pub(super) async fn wait_for_local_channel(
    child: &mut Child,
    endpoint_uri: &str,
    cancel: &CancellationToken,
) -> Result<Channel, String> {
    let deadline = tokio::time::Instant::now() + READY_TIMEOUT;
    loop {
        if cancel.is_cancelled() {
            return Err("local runtime startup cancelled".to_owned());
        }
        if let Ok(Some(exit_status)) = child.try_wait() {
            return Err(format!("local lab serve exited early with {exit_status}"));
        }
        if let Ok(channel) = dial_plain_channel(endpoint_uri).await {
            return Ok(channel);
        }
        if tokio::time::Instant::now() >= deadline {
            return Err("local lab serve readiness timed out".to_owned());
        }
        tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("local runtime startup cancelled".to_owned()),
            _ = tokio::time::sleep(READY_POLL_INTERVAL) => {}
        }
    }
}

pub(super) async fn dial_plain_channel(endpoint_uri: &str) -> Result<Channel, String> {
    Endpoint::from_shared(endpoint_uri.to_owned())
        .map_err(|err| format!("invalid gRPC endpoint: {err}"))?
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(RPC_TIMEOUT)
        .connect()
        .await
        .map_err(|err| format!("failed to connect to OpenSDL server: {err}"))
}

pub(super) fn allocate_loopback_address() -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|err| format!("failed to reserve loopback port: {err}"))?;
    let addr = listener
        .local_addr()
        .map_err(|err| format!("failed to inspect loopback port: {err}"))?;
    drop(listener);
    Ok(addr.to_string())
}

pub fn resolve_lab_binary(explicit: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(path) = explicit {
        if path.is_file() {
            return Ok(path.to_path_buf());
        }
    }
    if let Some(env_path) = std::env::var_os("LIYANLABS_OPENSDL_LAB_BIN") {
        let candidate = PathBuf::from(env_path);
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    let binary_name = if cfg!(windows) { "lab.exe" } else { "lab" };
    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(parent) = current_exe.parent() {
            let sibling = parent.join(binary_name);
            if sibling.is_file() {
                return Ok(sibling);
            }
            let nested = parent.join("bin").join(binary_name);
            if nested.is_file() {
                return Ok(nested);
            }
        }
    }
    Err(format!("sibling {binary_name} executable not found"))
}

pub(super) fn remove_local_profile_directory(
    data_dir: &Path,
    profile_id: Uuid,
) -> Result<(), String> {
    let dir = local_profile_dir(data_dir, profile_id);
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("failed to remove profile directory: {err}")),
    }
}

pub(super) fn validate_profile_name(raw: &str) -> Result<String, String> {
    if raw.chars().any(|character| {
        character.is_control() || character == '\u{2028}' || character == '\u{2029}'
    }) {
        return Err("profile name contains disallowed characters".to_owned());
    }
    let trimmed = raw.trim().to_owned();
    if trimmed.is_empty() || trimmed.chars().count() > 128 {
        return Err("profile name must be 1..=128 characters".to_owned());
    }
    Ok(trimmed)
}

pub(super) fn validate_profile_description(raw: Option<String>) -> Result<Option<String>, String> {
    match raw {
        None => Ok(None),
        Some(text) => {
            if text
                .chars()
                .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
            {
                return Err("profile description contains disallowed characters".to_owned());
            }
            let trimmed = text.trim().to_owned();
            if trimmed.chars().count() > 500 {
                return Err("profile description exceeds 500 characters".to_owned());
            }
            Ok((!trimmed.is_empty()).then_some(trimmed))
        }
    }
}

pub(super) fn validate_profile_icon(raw: Option<String>) -> Result<Option<String>, String> {
    match raw {
        None => Ok(None),
        Some(text) => {
            if text.chars().any(|character| {
                character.is_control() || character == '\u{2028}' || character == '\u{2029}'
            }) {
                return Err("profile icon contains disallowed characters".to_owned());
            }
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            if !is_valid_laboratory_icon(trimmed) {
                return Err("invalid laboratory icon".to_owned());
            }
            Ok(Some(trimmed.to_owned()))
        }
    }
}

pub(super) fn validate_room_reference(raw: &str) -> Result<(), String> {
    if raw.is_empty()
        || raw.len() > 512
        || raw
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err("invalid room reference".to_owned());
    }
    Ok(())
}

fn truncate_prompt_text(text: &str, max_chars: usize) -> String {
    let sanitized: String = text
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let trimmed = sanitized.trim();
    let bounded = if trimmed.chars().count() <= max_chars {
        trimmed.to_owned()
    } else {
        trimmed
            .chars()
            .take(max_chars)
            .collect::<String>()
            .trim()
            .to_owned()
    };
    if bounded.is_empty() {
        "OpenSDL".to_owned()
    } else {
        bounded
    }
}
