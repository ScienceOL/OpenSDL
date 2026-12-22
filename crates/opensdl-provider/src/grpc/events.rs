use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use osdl_proto::v1 as pb;
use tokio::sync::{broadcast, oneshot};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tonic::metadata::{Ascii, MetadataValue};

use super::{AuthedOsdlClient, AuthedSimulationClient, SimSceneState};
use crate::public_projection::{
    project_status_properties, prost_struct_to_value, CameraView, CommandErrorView,
    CommandResultView, DeviceStatusView,
};

const INITIAL_RECONNECT_BACKOFF: Duration = Duration::from_millis(200);
const MAX_RECONNECT_BACKOFF: Duration = Duration::from_secs(5);

#[derive(Clone, Debug)]
pub struct DeviceStatusEvent {
    pub simulation_plane: bool,
    pub status: DeviceStatusView,
}

pub(super) struct PendingCommandWaiter {
    pub simulation_plane: bool,
    pub sender: oneshot::Sender<pb::CommandResult>,
}

pub(super) type CommandWaiterMap = Arc<StdMutex<HashMap<String, PendingCommandWaiter>>>;

pub(super) struct WaiterCleanup {
    pub waiters: CommandWaiterMap,
    pub command_id: String,
}

impl Drop for WaiterCleanup {
    fn drop(&mut self) {
        self.waiters
            .lock()
            .expect("command waiters lock")
            .remove(&self.command_id);
    }
}

pub(super) fn parse_bearer_header(
    token: Option<&str>,
) -> Result<Option<MetadataValue<Ascii>>, String> {
    match token {
        None => Ok(None),
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            MetadataValue::try_from(format!("Bearer {trimmed}"))
                .map(Some)
                .map_err(|_| "invalid ASCII bearer token".to_owned())
        }
    }
}

fn extract_scope_prefix(public_id: &str) -> Option<&str> {
    let bytes = public_id.as_bytes();
    if bytes.len() >= 33 && bytes[32] == b'~' && bytes[..32].iter().all(u8::is_ascii_hexdigit) {
        Some(&public_id[..33])
    } else {
        None
    }
}

pub fn strip_scope_prefix<'item>(
    public_id: &'item str,
    scope_prefix: &str,
) -> Result<&'item str, String> {
    if public_id.trim().is_empty() {
        return Err("device identifier cannot be empty".to_owned());
    }
    if let Some(found_prefix) = extract_scope_prefix(public_id) {
        if scope_prefix.is_empty() || found_prefix != scope_prefix {
            return Err("device identifier belongs to a different laboratory profile".to_owned());
        }
        let raw = &public_id[found_prefix.len()..];
        if raw.trim().is_empty() {
            return Err("device identifier cannot be empty".to_owned());
        }
        Ok(raw)
    } else {
        Ok(public_id)
    }
}

fn clear_plane_waiters(command_waiters: &CommandWaiterMap, simulation_plane: bool) {
    command_waiters
        .lock()
        .expect("command waiters lock")
        .retain(|_, entry| entry.simulation_plane != simulation_plane);
}

pub(super) fn is_terminal_command_status(status_code: i32) -> bool {
    matches!(
        pb::command_result::Status::try_from(status_code),
        Ok(pb::command_result::Status::Succeeded
            | pb::command_result::Status::Failed
            | pb::command_result::Status::Cancelled)
    )
}

pub(super) fn project_command_result(
    result: pb::CommandResult,
    scope_prefix: &str,
    fallback_public_id: &str,
) -> CommandResultView {
    let status_enum = pb::command_result::Status::try_from(result.status)
        .unwrap_or(pb::command_result::Status::Unspecified);
    let status_label = match status_enum {
        pb::command_result::Status::Pending => "pending",
        pb::command_result::Status::Running => "running",
        pb::command_result::Status::Succeeded => "succeeded",
        pb::command_result::Status::Failed => "failed",
        pb::command_result::Status::Cancelled => "cancelled",
        pb::command_result::Status::Unspecified => "pending",
    };
    let device_id = if result.device_id.is_empty() {
        fallback_public_id.to_owned()
    } else {
        format!("{scope_prefix}{}", result.device_id)
    };
    let final_status = result.data.as_ref().map(|data_struct| {
        let raw_props = prost_struct_to_value(Some(data_struct));
        DeviceStatusView {
            device_id: device_id.clone(),
            timestamp: now_millis(),
            properties: project_status_properties(&raw_props),
        }
    });
    let error = match status_enum {
        pb::command_result::Status::Failed | pb::command_result::Status::Cancelled => {
            Some(CommandErrorView {
                kind: status_label.to_owned(),
                message: if result.message.is_empty() {
                    format!("command {status_label}")
                } else {
                    result.message
                },
            })
        }
        _ => None,
    };
    CommandResultView {
        command_id: result.command_id,
        device_id,
        status: status_label.to_owned(),
        final_status,
        error,
    }
}

pub(super) fn spawn_physical_event_pump(
    mut client: AuthedOsdlClient,
    scope_prefix: String,
    cameras: Arc<StdMutex<HashMap<String, CameraView>>>,
    command_waiters: CommandWaiterMap,
    status_events: broadcast::Sender<DeviceStatusEvent>,
    cancel: CancellationToken,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut backoff = INITIAL_RECONNECT_BACKOFF;
        loop {
            if cancel.is_cancelled() {
                break;
            }
            let connect_result = tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                outcome = client.stream_events(pb::StreamEventsRequest { kinds: Vec::new() }) => outcome,
            };
            if let Ok(response) = connect_result {
                backoff = INITIAL_RECONNECT_BACKOFF;
                let mut stream = response.into_inner();
                loop {
                    let next_message = tokio::select! {
                        biased;
                        _ = cancel.cancelled() => {
                            clear_plane_waiters(&command_waiters, false);
                            return;
                        }
                        item = stream.message() => item,
                    };
                    let Ok(Some(event)) = next_message else {
                        break;
                    };
                    match event.kind {
                        Some(pb::event::Kind::DeviceStatus(status_event)) => {
                            let timestamp = status_event
                                .timestamp
                                .map(|ts| {
                                    ts.seconds.saturating_mul(1000)
                                        + i64::from(ts.nanos / 1_000_000)
                                })
                                .unwrap_or_else(now_millis);
                            let raw_props = prost_struct_to_value(status_event.properties.as_ref());
                            let status_view = DeviceStatusView {
                                device_id: format!("{scope_prefix}{}", status_event.device_id),
                                timestamp,
                                properties: project_status_properties(&raw_props),
                            };
                            let _ = status_events.send(DeviceStatusEvent {
                                simulation_plane: false,
                                status: status_view,
                            });
                        }
                        Some(pb::event::Kind::MediaSourceOnline(online_event)) => {
                            let public_id = format!("{scope_prefix}{}", online_event.id);
                            cameras.lock().expect("cameras lock").insert(
                                public_id.clone(),
                                CameraView {
                                    id: public_id,
                                    description: online_event.description,
                                },
                            );
                        }
                        Some(pb::event::Kind::MediaGatewayDown(down_event)) => {
                            let mut guard = cameras.lock().expect("cameras lock");
                            if let Some(namespace) = down_event.source_namespace {
                                let prefixed = format!("{scope_prefix}{namespace}:");
                                guard.retain(|camera_id, _| !camera_id.starts_with(&prefixed));
                            } else {
                                guard.clear();
                            }
                        }
                        Some(pb::event::Kind::CommandResult(cmd_event)) => {
                            if let Some(result) = cmd_event.result {
                                if is_terminal_command_status(result.status) {
                                    if let Some(waiter) = command_waiters
                                        .lock()
                                        .expect("command waiters lock")
                                        .remove(&result.command_id)
                                    {
                                        let _ = waiter.sender.send(result);
                                    }
                                }
                            }
                        }
                        Some(pb::event::Kind::Lagged(_)) => {
                            clear_plane_waiters(&command_waiters, false);
                        }
                        _ => {}
                    }
                }
            }
            clear_plane_waiters(&command_waiters, false);
            if cancel.is_cancelled() {
                break;
            }
            tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = backoff.saturating_mul(2).min(MAX_RECONNECT_BACKOFF);
        }
        clear_plane_waiters(&command_waiters, false);
    })
}

pub(super) fn spawn_simulation_event_pump(
    mut client: AuthedSimulationClient,
    command_waiters: CommandWaiterMap,
    sim_scene_state: Arc<SimSceneState>,
    status_events: broadcast::Sender<DeviceStatusEvent>,
    cancel: CancellationToken,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut backoff = INITIAL_RECONNECT_BACKOFF;
        loop {
            if cancel.is_cancelled() {
                break;
            }
            let connect_result = tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                outcome = client
                    .stream_simulation_events(pb::StreamEventsRequest { kinds: Vec::new() }) =>
                {
                    outcome
                }
            };
            if let Ok(response) = connect_result {
                backoff = INITIAL_RECONNECT_BACKOFF;
                let mut stream = response.into_inner();
                loop {
                    let next_message = tokio::select! {
                        biased;
                        _ = cancel.cancelled() => {
                            clear_plane_waiters(&command_waiters, true);
                            return;
                        }
                        item = stream.message() => item,
                    };
                    let Ok(Some(event)) = next_message else {
                        break;
                    };
                    match event.kind {
                        Some(pb::event::Kind::DeviceStatus(status_event)) => {
                            let timestamp = status_event
                                .timestamp
                                .map(|ts| {
                                    ts.seconds.saturating_mul(1000)
                                        + i64::from(ts.nanos / 1_000_000)
                                })
                                .unwrap_or_else(now_millis);
                            let raw_props = prost_struct_to_value(status_event.properties.as_ref());
                            let status_view = DeviceStatusView {
                                device_id: status_event.device_id,
                                timestamp,
                                properties: project_status_properties(&raw_props),
                            };
                            sim_scene_state.push_status(status_view.clone());
                            let _ = status_events.send(DeviceStatusEvent {
                                simulation_plane: true,
                                status: status_view,
                            });
                        }
                        Some(pb::event::Kind::CommandResult(cmd_event)) => {
                            if let Some(result) = cmd_event.result {
                                if is_terminal_command_status(result.status) {
                                    if let Some(waiter) = command_waiters
                                        .lock()
                                        .expect("command waiters lock")
                                        .remove(&result.command_id)
                                    {
                                        let _ = waiter.sender.send(result);
                                    }
                                }
                            }
                        }
                        Some(pb::event::Kind::Lagged(_)) => {
                            clear_plane_waiters(&command_waiters, true);
                            sim_scene_state.mark_lagged();
                        }
                        Some(pb::event::Kind::SimulationSceneChanged(_))
                        | Some(pb::event::Kind::SimulationStatus(_)) => {
                            sim_scene_state.mark_lagged();
                        }
                        _ => {}
                    }
                }
            }
            clear_plane_waiters(&command_waiters, true);
            sim_scene_state.mark_lagged();
            if cancel.is_cancelled() {
                break;
            }
            tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = backoff.saturating_mul(2).min(MAX_RECONNECT_BACKOFF);
        }
        clear_plane_waiters(&command_waiters, true);
    })
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
