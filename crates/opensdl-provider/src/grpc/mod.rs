mod events;
mod simulation;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, RwLock as StdRwLock};
use std::time::Duration;

use osdl_proto::v1 as pb;
use pb::osdl_client::OsdlClient;
use pb::simulation_client::SimulationClient;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, oneshot, Mutex as AsyncMutex, RwLock as AsyncRwLock};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tonic::codegen::InterceptedService;
use tonic::metadata::{Ascii, MetadataValue};
use tonic::service::Interceptor;
use tonic::transport::Channel;
use tonic::{Request, Status};
use uuid::Uuid;

use self::events::{
    is_terminal_command_status, parse_bearer_header, project_command_result,
    spawn_physical_event_pump, spawn_simulation_event_pump, CommandWaiterMap, PendingCommandWaiter,
    WaiterCleanup,
};
pub use self::events::{strip_scope_prefix, DeviceStatusEvent};
pub use self::simulation::SimSceneState;
use crate::public_projection::{
    json_to_prost_struct, project_device_from_pb, project_laboratory_profile_from_pb,
    project_worker_from_pb, prost_struct_to_value, CameraView, CommandResultView, DeviceStatusView,
    DeviceView, InventoryView, LaboratoryProfileView,
};
use crate::rpc::MAX_IMAGE_RAW_BYTES;

const STATUS_EVENT_CAPACITY: usize = 256;
const CAMERA_SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(15);
const CAMERA_NUDGE_TIMEOUT: Duration = Duration::from_secs(5);

type SharedBearer = Arc<StdRwLock<Option<MetadataValue<Ascii>>>>;
pub(super) type AuthedOsdlClient = OsdlClient<InterceptedService<Channel, BearerAuthInterceptor>>;
pub(super) type AuthedSimulationClient =
    SimulationClient<InterceptedService<Channel, BearerAuthInterceptor>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LabCapabilitiesView {
    pub has_physical: bool,
    pub has_simulation: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SimulationStatusSnapshot {
    pub state: &'static str,
    pub active_scene_id: String,
    pub running_scene_id: Option<String>,
    pub scene_revision: u64,
    pub device_count: u32,
    pub error_message: String,
    pub last_error: Option<Value>,
}

impl SimulationStatusSnapshot {
    pub fn from_pb(status: pb::SimulationStatus) -> Self {
        let state_label = match pb::simulation_status::State::try_from(status.state)
            .unwrap_or(pb::simulation_status::State::Unspecified)
        {
            pb::simulation_status::State::Stopped => "stopped",
            pb::simulation_status::State::Starting => "starting",
            pb::simulation_status::State::Running => "running",
            pb::simulation_status::State::Error => "error",
            pb::simulation_status::State::Unspecified => "stopped",
        };
        let running_scene_id =
            (!status.running_scene_id.is_empty()).then_some(status.running_scene_id);
        Self {
            state: state_label,
            active_scene_id: status.active_scene_id,
            running_scene_id,
            scene_revision: status.scene_revision,
            device_count: status.device_count,
            error_message: status.error_message,
            last_error: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SceneCursor {
    pub source: String,
    pub revision: u64,
}

#[derive(Clone, Debug)]
pub enum SceneUpdate {
    Snapshot(SceneCursor, Vec<DeviceView>),
    Changes(SceneCursor, Vec<DeviceStatusView>),
}

#[derive(Clone, Debug)]
pub struct ConnectedSnapshot {
    pub version: String,
    pub instance: String,
    pub capabilities: LabCapabilitiesView,
    pub laboratory: Option<LaboratoryProfileView>,
    pub simulation: Option<SimulationStatusSnapshot>,
    pub runtime_epoch: u64,
}

#[derive(Clone, Debug)]
pub struct CommandDispatch {
    pub command_id: Option<Uuid>,
    pub simulation_plane: bool,
    pub public_device_id: String,
    pub action: String,
    pub params: Value,
    pub timeout: Duration,
    pub wait_for_result: bool,
}

#[derive(Clone)]
pub struct BearerAuthInterceptor {
    bearer: SharedBearer,
}

impl BearerAuthInterceptor {
    fn new(bearer: SharedBearer) -> Self {
        Self { bearer }
    }
}

impl Interceptor for BearerAuthInterceptor {
    fn call(&mut self, mut request: Request<()>) -> Result<Request<()>, Status> {
        let header_opt = self.bearer.read().expect("bearer auth lock").clone();
        if let Some(header_value) = header_opt {
            request.metadata_mut().insert("authorization", header_value);
        }
        Ok(request)
    }
}

struct ConnectedClient {
    channel: Channel,
    bearer: SharedBearer,
    scope_prefix: String,
    profile_id: Option<Uuid>,
    capabilities: LabCapabilitiesView,
}

impl ConnectedClient {
    fn osdl(&self) -> AuthedOsdlClient {
        OsdlClient::with_interceptor(
            self.channel.clone(),
            BearerAuthInterceptor::new(Arc::clone(&self.bearer)),
        )
    }

    fn simulation(&self) -> AuthedSimulationClient {
        SimulationClient::with_interceptor(
            self.channel.clone(),
            BearerAuthInterceptor::new(Arc::clone(&self.bearer)),
        )
    }
}

struct EventPumpSet {
    cancel: CancellationToken,
    tasks: Vec<JoinHandle<()>>,
}

impl Default for EventPumpSet {
    fn default() -> Self {
        Self {
            cancel: CancellationToken::new(),
            tasks: Vec::new(),
        }
    }
}

fn remaining_budget(
    deadline: tokio::time::Instant,
    timeout_message: &str,
) -> Result<Duration, String> {
    deadline
        .checked_duration_since(tokio::time::Instant::now())
        .filter(|duration| !duration.is_zero())
        .ok_or_else(|| timeout_message.to_owned())
}

pub struct OsdlClientManager {
    active: AsyncRwLock<Option<ConnectedClient>>,
    runtime_epoch: AtomicU64,
    cameras: Arc<StdMutex<HashMap<String, CameraView>>>,
    command_waiters: CommandWaiterMap,
    sim_scene_state: Arc<SimSceneState>,
    status_events: broadcast::Sender<DeviceStatusEvent>,
    event_pumps: AsyncMutex<EventPumpSet>,
}

impl Default for OsdlClientManager {
    fn default() -> Self {
        Self::new()
    }
}

impl OsdlClientManager {
    pub fn new() -> Self {
        let (status_events, _receiver) = broadcast::channel(STATUS_EVENT_CAPACITY);
        Self {
            active: AsyncRwLock::new(None),
            runtime_epoch: AtomicU64::new(0),
            cameras: Arc::new(StdMutex::new(HashMap::new())),
            command_waiters: Arc::new(StdMutex::new(HashMap::new())),
            sim_scene_state: Arc::new(SimSceneState::new()),
            status_events,
            event_pumps: AsyncMutex::new(EventPumpSet::default()),
        }
    }

    pub fn subscribe_status_events(&self) -> broadcast::Receiver<DeviceStatusEvent> {
        self.status_events.subscribe()
    }

    pub async fn connect(
        &self,
        channel: Channel,
        bearer_token: Option<&str>,
        scope_prefix: String,
        profile_id: Option<Uuid>,
    ) -> Result<ConnectedSnapshot, String> {
        self.disconnect().await;
        let bearer_header = parse_bearer_header(bearer_token)?;
        let shared_bearer = Arc::new(StdRwLock::new(bearer_header));
        let mut probe_client = OsdlClient::with_interceptor(
            channel.clone(),
            BearerAuthInterceptor::new(Arc::clone(&shared_bearer)),
        );
        let status_response = probe_client
            .status(pb::StatusRequest {})
            .await
            .map_err(|status| format!("OpenSDL status probe failed: {}", status.message()))?
            .into_inner();
        let capabilities = status_response
            .capabilities
            .map(|caps| LabCapabilitiesView {
                has_physical: caps.has_physical,
                has_simulation: caps.has_simulation,
            })
            .unwrap_or(LabCapabilitiesView {
                has_physical: true,
                has_simulation: false,
            });
        let laboratory = status_response
            .laboratory
            .map(project_laboratory_profile_from_pb);
        let simulation = status_response
            .simulation
            .map(SimulationStatusSnapshot::from_pb);

        let next_epoch = self.runtime_epoch.fetch_add(1, Ordering::SeqCst) + 1;
        let source_token = format!("epoch-{next_epoch}-{}", Uuid::new_v4().simple());
        self.sim_scene_state.reset_for_epoch(source_token);

        let connected = ConnectedClient {
            channel: channel.clone(),
            bearer: Arc::clone(&shared_bearer),
            scope_prefix: scope_prefix.clone(),
            profile_id,
            capabilities,
        };
        let osdl_for_pump = connected.osdl();
        let sim_for_pump = connected.simulation();
        {
            let mut slot = self.active.write().await;
            *slot = Some(connected);
        }

        let pump_cancel = CancellationToken::new();
        let mut pump_set = self.event_pumps.lock().await;
        pump_set.cancel = pump_cancel.clone();
        pump_set.tasks.push(spawn_physical_event_pump(
            osdl_for_pump,
            scope_prefix.clone(),
            Arc::clone(&self.cameras),
            Arc::clone(&self.command_waiters),
            self.status_events.clone(),
            pump_cancel.clone(),
        ));
        if capabilities.has_simulation {
            pump_set.tasks.push(spawn_simulation_event_pump(
                sim_for_pump,
                Arc::clone(&self.command_waiters),
                Arc::clone(&self.sim_scene_state),
                self.status_events.clone(),
                pump_cancel,
            ));
        }

        Ok(ConnectedSnapshot {
            version: status_response.version,
            instance: status_response.instance,
            capabilities,
            laboratory,
            simulation,
            runtime_epoch: next_epoch,
        })
    }

    pub async fn disconnect(&self) {
        let drained_pumps = {
            let mut pump_set = self.event_pumps.lock().await;
            std::mem::take(&mut *pump_set)
        };
        drained_pumps.cancel.cancel();
        for handle in drained_pumps.tasks {
            handle.abort();
            let _ = handle.await;
        }
        {
            let mut slot = self.active.write().await;
            *slot = None;
        }
        self.cameras.lock().expect("cameras lock").clear();
        self.command_waiters
            .lock()
            .expect("command waiters lock")
            .clear();
        self.sim_scene_state.disconnect();
    }

    pub async fn update_bearer_token(&self, token: &str) -> Result<(), String> {
        let header = parse_bearer_header(Some(token))?;
        let slot = self.active.read().await;
        let Some(client) = slot.as_ref() else {
            return Err("OpenSDL client is not connected".to_owned());
        };
        *client.bearer.write().expect("bearer auth lock") = header;
        Ok(())
    }

    pub async fn is_connected(&self) -> bool {
        self.active.read().await.is_some()
    }

    pub fn runtime_epoch(&self) -> u64 {
        self.runtime_epoch.load(Ordering::SeqCst)
    }

    pub async fn active_profile_id(&self) -> Option<Uuid> {
        self.active
            .read()
            .await
            .as_ref()
            .and_then(|client| client.profile_id)
    }

    pub async fn capabilities(&self) -> Option<LabCapabilitiesView> {
        self.active
            .read()
            .await
            .as_ref()
            .map(|client| client.capabilities)
    }

    async fn osdl_client_and_scope(
        &self,
    ) -> Result<(AuthedOsdlClient, String, Option<Uuid>), String> {
        let slot = self.active.read().await;
        let Some(client) = slot.as_ref() else {
            return Err("OpenSDL laboratory runtime is not connected".to_owned());
        };
        Ok((
            client.osdl(),
            client.scope_prefix.clone(),
            client.profile_id,
        ))
    }

    async fn simulation_client(&self) -> Result<AuthedSimulationClient, String> {
        let slot = self.active.read().await;
        let Some(client) = slot.as_ref() else {
            return Err("OpenSDL laboratory runtime is not connected".to_owned());
        };
        Ok(client.simulation())
    }

    pub async fn status(&self) -> Result<pb::StatusResponse, String> {
        let (mut client, _, _) = self.osdl_client_and_scope().await?;
        client
            .status(pb::StatusRequest {})
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("OpenSDL status RPC failed: {}", status.message()))
    }

    pub async fn list_devices(&self) -> Result<InventoryView, String> {
        let (mut client, scope_prefix, profile_id) = self.osdl_client_and_scope().await?;
        let response = client
            .list_devices(pb::ListDevicesRequest {
                adapter: None,
                role: None,
                device_type: None,
            })
            .await
            .map_err(|status| format!("list_devices RPC failed: {}", status.message()))?
            .into_inner();
        let devices = response
            .devices
            .into_iter()
            .map(|device| project_device_from_pb(device, &scope_prefix))
            .collect();
        let workers = response
            .workers
            .into_iter()
            .map(project_worker_from_pb)
            .collect();
        let mut cameras: Vec<CameraView> = self
            .cameras
            .lock()
            .expect("cameras lock")
            .values()
            .cloned()
            .collect();
        cameras.sort_by(|left_cam, right_cam| left_cam.id.cmp(&right_cam.id));
        Ok(InventoryView {
            profile_id: profile_id.map(|id| id.to_string()),
            devices,
            cameras,
            workers,
        })
    }

    pub async fn list_simulation_devices(&self) -> Result<InventoryView, String> {
        let mut client = self.simulation_client().await?;
        let profile_id = self.active_profile_id().await;
        let response = client
            .list_simulation_devices(pb::ListDevicesRequest {
                adapter: None,
                role: None,
                device_type: None,
            })
            .await
            .map_err(|status| format!("list_simulation_devices RPC failed: {}", status.message()))?
            .into_inner();
        let devices = response
            .devices
            .into_iter()
            .map(|device| project_device_from_pb(device, ""))
            .collect();
        Ok(InventoryView {
            profile_id: profile_id.map(|id| id.to_string()),
            devices,
            cameras: Vec::new(),
            workers: Vec::new(),
        })
    }

    pub async fn send_command(
        &self,
        dispatch: CommandDispatch,
        cancel: &CancellationToken,
    ) -> Result<CommandResultView, String> {
        let CommandDispatch {
            command_id: requested_command_id,
            simulation_plane,
            public_device_id,
            action,
            params,
            timeout,
            wait_for_result,
        } = dispatch;
        let deadline = tokio::time::Instant::now() + timeout;
        let (scope_prefix, raw_device_id) = if simulation_plane {
            (String::new(), public_device_id.clone())
        } else {
            let (_, prefix, _) = self.osdl_client_and_scope().await?;
            let stripped = strip_scope_prefix(&public_device_id, &prefix)?;
            (prefix, stripped.to_owned())
        };
        let command_id = requested_command_id
            .unwrap_or_else(Uuid::new_v4)
            .to_string();
        let (waiter_tx, waiter_rx) = oneshot::channel::<pb::CommandResult>();
        let cleanup = if wait_for_result {
            self.command_waiters
                .lock()
                .expect("command waiters lock")
                .insert(
                    command_id.clone(),
                    PendingCommandWaiter {
                        simulation_plane,
                        sender: waiter_tx,
                    },
                );
            Some(WaiterCleanup {
                waiters: Arc::clone(&self.command_waiters),
                command_id: command_id.clone(),
            })
        } else {
            None
        };

        let request = pb::SendCommandRequest {
            command_id: command_id.clone(),
            device_id: raw_device_id.clone(),
            action,
            params: Some(json_to_prost_struct(&params)),
        };
        let immediate_result = if simulation_plane {
            let mut sim_client = self.simulation_client().await?;
            let send_budget = remaining_budget(deadline, "simulation command timed out")?;
            tokio::select! {
                biased;
                _ = cancel.cancelled() => return Err("command cancelled".to_owned()),
                rpc_res = tokio::time::timeout(send_budget, sim_client.send_simulation_command(request)) => {
                    rpc_res
                        .map_err(|_| "simulation command timed out".to_owned())?
                        .map_err(|status| format!("simulation command failed: {}", status.message()))?
                        .into_inner()
                }
            }
        } else {
            let (mut osdl_client, _, _) = self.osdl_client_and_scope().await?;
            let send_budget = remaining_budget(deadline, "device command timed out")?;
            tokio::select! {
                biased;
                _ = cancel.cancelled() => return Err("command cancelled".to_owned()),
                rpc_res = tokio::time::timeout(send_budget, osdl_client.send_command(request)) => {
                    rpc_res
                        .map_err(|_| "device command timed out".to_owned())?
                        .map_err(|status| format!("device command failed: {}", status.message()))?
                        .into_inner()
                }
            }
        };

        let final_pb = if !wait_for_result || is_terminal_command_status(immediate_result.status) {
            drop(cleanup);
            immediate_result
        } else {
            let wait_budget =
                remaining_budget(deadline, "device command timed out waiting for result")?;
            let awaited = tokio::select! {
                biased;
                _ = cancel.cancelled() => {
                    drop(cleanup);
                    return Err("command cancelled".to_owned());
                }
                timed = tokio::time::timeout(wait_budget, waiter_rx) => match timed {
                    Ok(Ok(settled)) => settled,
                    Ok(Err(_)) => {
                        drop(cleanup);
                        return Err("event stream disconnected while awaiting result".to_owned());
                    }
                    Err(_) => {
                        drop(cleanup);
                        return Err("device command timed out waiting for result".to_owned());
                    }
                },
            };
            drop(cleanup);
            awaited
        };

        Ok(project_command_result(
            final_pb,
            &scope_prefix,
            &public_device_id,
        ))
    }

    pub async fn camera_snapshot(
        &self,
        public_source_id: String,
        cancel: &CancellationToken,
    ) -> Result<(Vec<u8>, String), String> {
        let deadline = tokio::time::Instant::now() + CAMERA_SNAPSHOT_TIMEOUT;
        let (mut osdl_client, scope_prefix, _) = self.osdl_client_and_scope().await?;
        let raw_source_id = strip_scope_prefix(&public_source_id, &scope_prefix)?.to_owned();
        let command_id = Uuid::new_v4().to_string();
        let (waiter_tx, waiter_rx) = oneshot::channel::<pb::CommandResult>();
        self.command_waiters
            .lock()
            .expect("command waiters lock")
            .insert(
                command_id.clone(),
                PendingCommandWaiter {
                    simulation_plane: false,
                    sender: waiter_tx,
                },
            );
        let cleanup = WaiterCleanup {
            waiters: Arc::clone(&self.command_waiters),
            command_id: command_id.clone(),
        };

        let send_request = pb::SendCommandRequest {
            command_id: command_id.clone(),
            device_id: raw_source_id,
            action: "snapshot".to_owned(),
            params: Some(prost_types::Struct::default()),
        };
        let send_budget = remaining_budget(deadline, "camera snapshot command timed out")?;
        let immediate = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("snapshot cancelled".to_owned()),
            rpc_res = tokio::time::timeout(send_budget, osdl_client.send_command(send_request)) => {
                rpc_res
                    .map_err(|_| "camera snapshot command timed out".to_owned())?
                    .map_err(|status| format!("camera snapshot command failed: {}", status.message()))?
                    .into_inner()
            }
        };
        let final_result = if is_terminal_command_status(immediate.status) {
            drop(cleanup);
            immediate
        } else {
            let wait_budget = remaining_budget(deadline, "camera snapshot timed out")?;
            let awaited = tokio::select! {
                biased;
                _ = cancel.cancelled() => {
                    drop(cleanup);
                    return Err("snapshot cancelled".to_owned());
                }
                timed = tokio::time::timeout(wait_budget, waiter_rx) => match timed {
                    Ok(Ok(settled)) => settled,
                    Ok(Err(_)) => {
                        drop(cleanup);
                        return Err("event stream disconnected while awaiting result".to_owned());
                    }
                    Err(_) => {
                        drop(cleanup);
                        return Err("camera snapshot timed out".to_owned());
                    }
                },
            };
            drop(cleanup);
            awaited
        };
        let final_status = pb::command_result::Status::try_from(final_result.status)
            .unwrap_or(pb::command_result::Status::Unspecified);
        if final_status != pb::command_result::Status::Succeeded {
            let reason = if final_result.message.is_empty() {
                "camera snapshot failed".to_owned()
            } else {
                final_result.message
            };
            return Err(reason);
        }
        let data_json = prost_struct_to_value(final_result.data.as_ref());
        let snapshot_path = data_json
            .get("snapshot_path")
            .or_else(|| data_json.get("path"))
            .and_then(Value::as_str)
            .filter(|path_str| !path_str.is_empty())
            .ok_or_else(|| "camera snapshot response missing snapshot_path".to_owned())?
            .to_owned();
        let read_budget = remaining_budget(deadline, "reading snapshot timed out")?;
        let read_response = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("snapshot cancelled".to_owned()),
            rpc_res = tokio::time::timeout(
                read_budget,
                osdl_client.read_snapshot(pb::ReadSnapshotRequest { path: snapshot_path }),
            ) => {
                rpc_res
                    .map_err(|_| "reading snapshot timed out".to_owned())?
                    .map_err(|status| format!("read_snapshot RPC failed: {}", status.message()))?
                    .into_inner()
            }
        };
        if read_response.jpeg.is_empty() || read_response.jpeg.len() > MAX_IMAGE_RAW_BYTES {
            return Err("camera snapshot payload empty or exceeds 512 KiB".to_owned());
        }
        Ok((read_response.jpeg, "image/jpeg".to_owned()))
    }

    pub async fn camera_nudge(
        &self,
        public_source_id: String,
        direction: &str,
        cancel: &CancellationToken,
    ) -> Result<CommandResultView, String> {
        if !matches!(
            direction,
            "up" | "down" | "left" | "right" | "zoom_in" | "zoom_out"
        ) {
            return Err("invalid camera nudge direction".to_owned());
        }
        self.send_command(
            CommandDispatch {
                command_id: None,
                simulation_plane: false,
                public_device_id: public_source_id,
                action: "ptz_move".to_owned(),
                params: json!({
                    "direction": direction,
                    "speed": 0.5,
                    "duration_ms": 1000,
                }),
                timeout: CAMERA_NUDGE_TIMEOUT,
                wait_for_result: false,
            },
            cancel,
        )
        .await
    }

    pub async fn open_publish_media_stream(
        &self,
        public_source_id: String,
        publish_url: String,
    ) -> Result<tonic::Streaming<pb::PublishMediaStatus>, String> {
        let (mut client, scope_prefix, _) = self.osdl_client_and_scope().await?;
        let raw_source_id = strip_scope_prefix(&public_source_id, &scope_prefix)?.to_owned();
        client
            .publish_media(pb::PublishMediaRequest {
                source_id: raw_source_id,
                publish_url,
            })
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("publish_media RPC failed: {}", status.message()))
    }

    pub async fn laboratory_profile_read(&self) -> Result<LaboratoryProfileView, String> {
        let status = self.status().await?;
        let profile = status
            .laboratory
            .ok_or_else(|| "laboratory profile unavailable".to_owned())?;
        Ok(project_laboratory_profile_from_pb(profile))
    }

    pub async fn laboratory_profile_update(
        &self,
        name: String,
        description: String,
        icon: String,
        revision: String,
    ) -> Result<LaboratoryProfileView, String> {
        let (mut client, _, _) = self.osdl_client_and_scope().await?;
        let updated = client
            .update_lab_profile(pb::UpdateLabProfileRequest {
                name,
                description,
                revision,
                icon,
            })
            .await
            .map_err(|status| format!("update_lab_profile RPC failed: {}", status.message()))?
            .into_inner();
        Ok(project_laboratory_profile_from_pb(updated))
    }
}
