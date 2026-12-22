use std::collections::VecDeque;
use std::sync::Mutex as StdMutex;
use std::time::Duration;

use osdl_proto::v1 as pb;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use tonic::{Code, Status};

use super::{OsdlClientManager, SceneCursor, SceneUpdate, SimulationStatusSnapshot};
use crate::public_projection::DeviceStatusView;

const MAX_SIM_CHANGE_RING: usize = 512;
const SIM_OBSERVE_LONG_POLL_TIMEOUT: Duration = Duration::from_secs(20);

struct SimulationChangeEntry {
    revision: u64,
    status: DeviceStatusView,
}

struct SimSceneInner {
    source: String,
    revision: u64,
    lag_generation: u64,
    lagged: bool,
    changes: VecDeque<SimulationChangeEntry>,
}

impl Default for SimSceneInner {
    fn default() -> Self {
        Self {
            source: String::new(),
            revision: 0,
            lag_generation: 0,
            lagged: true,
            changes: VecDeque::new(),
        }
    }
}

enum ObservePoll {
    Changes(SceneCursor, Vec<DeviceStatusView>),
    Wait(SceneCursor),
    NeedSnapshot,
}

#[derive(Default)]
pub struct SimSceneState {
    inner: StdMutex<SimSceneInner>,
    notify: Notify,
}

impl SimSceneState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset_for_epoch(&self, source: String) {
        {
            let mut state = self.inner.lock().expect("sim scene state");
            state.source = source;
            state.revision = 0;
            state.lag_generation = state.lag_generation.saturating_add(1);
            state.lagged = false;
            state.changes.clear();
        }
        self.notify.notify_waiters();
    }

    pub fn disconnect(&self) {
        {
            let mut state = self.inner.lock().expect("sim scene state");
            state.source.clear();
            state.revision = 0;
            state.lag_generation = state.lag_generation.saturating_add(1);
            state.lagged = true;
            state.changes.clear();
        }
        self.notify.notify_waiters();
    }

    pub fn push_status(&self, status: DeviceStatusView) {
        {
            let mut state = self.inner.lock().expect("sim scene state");
            state.revision = state.revision.saturating_add(1);
            if state.changes.len() >= MAX_SIM_CHANGE_RING {
                state.changes.pop_front();
            }
            let next_revision = state.revision;
            state.changes.push_back(SimulationChangeEntry {
                revision: next_revision,
                status,
            });
        }
        self.notify.notify_waiters();
    }

    pub fn mark_lagged(&self) {
        {
            let mut state = self.inner.lock().expect("sim scene state");
            state.revision = state.revision.saturating_add(1);
            state.lag_generation = state.lag_generation.saturating_add(1);
            state.lagged = true;
            state.changes.clear();
        }
        self.notify.notify_waiters();
    }

    pub fn snapshot_watermark(&self, fallback_source: String) -> (String, u64, u64) {
        let mut state = self.inner.lock().expect("sim scene state");
        if state.source.is_empty() {
            state.source = fallback_source;
            state.revision = 0;
            state.lag_generation = state.lag_generation.saturating_add(1);
            state.lagged = false;
            state.changes.clear();
        }
        (state.source.clone(), state.revision, state.lag_generation)
    }

    pub fn finish_snapshot(&self, expected_source: &str, expected_lag_generation: u64) {
        let mut state = self.inner.lock().expect("sim scene state");
        if state.source == expected_source && state.lag_generation == expected_lag_generation {
            state.lagged = false;
        }
    }

    fn poll_after(&self, after: Option<&SceneCursor>) -> ObservePoll {
        let state = self.inner.lock().expect("sim scene state");
        let Some(cursor) = after else {
            return ObservePoll::NeedSnapshot;
        };
        if state.source.is_empty()
            || cursor.source != state.source
            || state.lagged
            || cursor.revision > state.revision
        {
            return ObservePoll::NeedSnapshot;
        }
        if cursor.revision == state.revision {
            return ObservePoll::Wait(SceneCursor {
                source: state.source.clone(),
                revision: state.revision,
            });
        }
        let oldest_available = state
            .changes
            .front()
            .map(|entry| entry.revision)
            .unwrap_or(state.revision.saturating_add(1));
        if cursor.revision.saturating_add(1) < oldest_available {
            return ObservePoll::NeedSnapshot;
        }
        let updates: Vec<DeviceStatusView> = state
            .changes
            .iter()
            .filter(|entry| entry.revision > cursor.revision)
            .map(|entry| entry.status.clone())
            .collect();
        ObservePoll::Changes(
            SceneCursor {
                source: state.source.clone(),
                revision: state.revision,
            },
            updates,
        )
    }

    pub async fn wait_observe(
        &self,
        after: Option<SceneCursor>,
        timeout: Duration,
        cancel: &CancellationToken,
    ) -> Result<Option<SceneUpdate>, String> {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            if cancel.is_cancelled() {
                return Err("cancelled".to_owned());
            }
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            match self.poll_after(after.as_ref()) {
                ObservePoll::Changes(cursor, updates) => {
                    return Ok(Some(SceneUpdate::Changes(cursor, updates)));
                }
                ObservePoll::NeedSnapshot => return Ok(None),
                ObservePoll::Wait(cursor) => {
                    let Some(remaining) =
                        deadline.checked_duration_since(tokio::time::Instant::now())
                    else {
                        return Ok(Some(SceneUpdate::Changes(cursor, Vec::new())));
                    };
                    tokio::select! {
                        biased;
                        _ = cancel.cancelled() => return Err("cancelled".to_owned()),
                        _ = notified => continue,
                        _ = tokio::time::sleep(remaining) => {
                            return Ok(Some(SceneUpdate::Changes(cursor, Vec::new())));
                        }
                    }
                }
            }
        }
    }
}

impl OsdlClientManager {
    pub async fn hub_config_read(&self) -> Result<pb::HubConfig, String> {
        let mut client = self.simulation_client().await?;
        client
            .get_hub_config(pb::GetHubConfigRequest {})
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("get_hub_config RPC failed: {}", status.message()))
    }

    pub async fn hub_config_update(&self, origin: Option<String>) -> Result<pb::HubConfig, String> {
        let mut client = self.simulation_client().await?;
        client
            .update_hub_config(pb::UpdateHubConfigRequest { origin })
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("update_hub_config RPC failed: {}", status.message()))
    }

    pub async fn get_simulation_status(&self) -> Result<SimulationStatusSnapshot, String> {
        let mut client = self.simulation_client().await?;
        client
            .get_simulation_status(pb::GetSimulationStatusRequest {})
            .await
            .map(|resp| SimulationStatusSnapshot::from_pb(resp.into_inner()))
            .map_err(|status| format!("get_simulation_status RPC failed: {}", status.message()))
    }

    pub async fn list_scenes(&self) -> Result<pb::ListScenesResponse, String> {
        let mut client = self.simulation_client().await?;
        client
            .list_scenes(pb::ListScenesRequest {})
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("list_scenes RPC failed: {}", status.message()))
    }

    pub async fn get_scene(&self, scene_id: Option<String>) -> Result<pb::SceneView, String> {
        let mut client = self.simulation_client().await?;
        client
            .get_scene(pb::GetSceneRequest { scene_id })
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("get_scene RPC failed: {}", status.message()))
    }

    pub async fn create_scene(
        &self,
        request: pb::CreateSceneRequest,
    ) -> Result<pb::SceneArchive, String> {
        let mut client = self.simulation_client().await?;
        client
            .create_scene(request)
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("create_scene RPC failed: {}", status.message()))
    }

    pub async fn update_scene(
        &self,
        request: pb::UpdateSceneRequest,
    ) -> Result<pb::SceneView, Status> {
        let mut client = self
            .simulation_client()
            .await
            .map_err(|message| Status::new(Code::Unavailable, message))?;
        client
            .update_scene(request)
            .await
            .map(tonic::Response::into_inner)
    }

    pub async fn delete_scene(&self, scene_id: String) -> Result<(), String> {
        let mut client = self.simulation_client().await?;
        client
            .delete_scene(pb::DeleteSceneRequest { scene_id })
            .await
            .map(|_| ())
            .map_err(|status| format!("delete_scene RPC failed: {}", status.message()))
    }

    pub async fn select_scene(&self, scene_id: String) -> Result<SimulationStatusSnapshot, String> {
        let mut client = self.simulation_client().await?;
        client
            .select_scene(pb::SelectSceneRequest { scene_id })
            .await
            .map(|resp| SimulationStatusSnapshot::from_pb(resp.into_inner()))
            .map_err(|status| format!("select_scene RPC failed: {}", status.message()))
    }

    pub async fn start_simulation(
        &self,
        scene_id: Option<String>,
    ) -> Result<SimulationStatusSnapshot, String> {
        let mut client = self.simulation_client().await?;
        client
            .start_simulation(pb::StartSimulationRequest { scene_id })
            .await
            .map(|resp| SimulationStatusSnapshot::from_pb(resp.into_inner()))
            .map_err(|status| format!("start_simulation RPC failed: {}", status.message()))
    }

    pub async fn stop_simulation(&self) -> Result<SimulationStatusSnapshot, String> {
        let mut client = self.simulation_client().await?;
        client
            .stop_simulation(pb::StopSimulationRequest {})
            .await
            .map(|resp| SimulationStatusSnapshot::from_pb(resp.into_inner()))
            .map_err(|status| format!("stop_simulation RPC failed: {}", status.message()))
    }

    pub async fn reset_simulation(&self) -> Result<SimulationStatusSnapshot, String> {
        let mut client = self.simulation_client().await?;
        client
            .reset_simulation(pb::ResetSimulationRequest {})
            .await
            .map(|resp| SimulationStatusSnapshot::from_pb(resp.into_inner()))
            .map_err(|status| format!("reset_simulation RPC failed: {}", status.message()))
    }

    pub async fn search_hub_assets(
        &self,
        request: pb::SearchHubAssetsRequest,
    ) -> Result<pb::SearchHubAssetsResponse, String> {
        let mut client = self.simulation_client().await?;
        client
            .search_hub_assets(request)
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("search_hub_assets RPC failed: {}", status.message()))
    }

    pub async fn resolve_scene_room(
        &self,
        room: String,
    ) -> Result<pb::ResolveSceneRoomResponse, String> {
        let mut client = self.simulation_client().await?;
        client
            .resolve_scene_room(pb::ResolveSceneRoomRequest { room })
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("resolve_scene_room RPC failed: {}", status.message()))
    }

    pub async fn read_asset_preview(
        &self,
        manifest_digest: String,
        preview_digest: String,
        offset: u64,
        max_bytes: u32,
    ) -> Result<pb::ReadAssetPreviewResponse, String> {
        let mut client = self.simulation_client().await?;
        client
            .read_asset_preview(pb::ReadAssetPreviewRequest {
                manifest_digest,
                preview_digest,
                offset,
                max_bytes,
            })
            .await
            .map(tonic::Response::into_inner)
            .map_err(|status| format!("read_asset_preview RPC failed: {}", status.message()))
    }

    pub async fn simulation_observe(
        &self,
        after: Option<SceneCursor>,
        cancel: &CancellationToken,
    ) -> Result<SceneUpdate, String> {
        if !self.is_connected().await {
            return Err("OpenSDL laboratory runtime is not connected".to_owned());
        }
        if let Some(changes_update) = self
            .sim_scene_state
            .wait_observe(after, SIM_OBSERVE_LONG_POLL_TIMEOUT, cancel)
            .await?
        {
            if !self.is_connected().await {
                return Err("OpenSDL laboratory runtime is not connected".to_owned());
            }
            return Ok(changes_update);
        }
        if !self.is_connected().await {
            return Err("OpenSDL laboratory runtime is not connected".to_owned());
        }
        let (snapshot_source, snapshot_revision, lag_generation) = self
            .sim_scene_state
            .snapshot_watermark(format!("epoch-{}", self.runtime_epoch()));
        let inventory = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err("cancelled".to_owned()),
            outcome = self.list_simulation_devices() => outcome?,
        };
        self.sim_scene_state
            .finish_snapshot(&snapshot_source, lag_generation);
        Ok(SceneUpdate::Snapshot(
            SceneCursor {
                source: snapshot_source,
                revision: snapshot_revision,
            },
            inventory.devices,
        ))
    }
}
