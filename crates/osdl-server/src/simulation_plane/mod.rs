pub mod assets;
mod catalog;
pub mod driver;
mod grpc;
pub mod hub;
mod local_rooms;
mod runtime;
mod scene_io;
pub mod scene_store;
mod scene_validation;

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use osdl_proto::v1 as pb;
use tokio::sync::{watch, Mutex};
use tonic::Status;

use crate::authorization::lease::Resource;
use crate::authorization::stream::expires;
use crate::convert::{command_result_to_pb, device_to_pb, pb_to_device_command};
use crate::service::assign_command_id;

pub use assets::{AssetService, DEFAULT_BUILTIN_ROOM_REF};
pub use driver::{LocalKinematicDriver, RunningSimulation, SimulationDriver};
pub use grpc::SimulationService;
pub use hub::{default_hub_origin_for_channel, validate_hub_origin, HubConfigStore, HubOrigin};
pub use runtime::SimulationEventStream;
pub use scene_store::{InitialSceneSource, SceneArchiveSeed, SceneStore};

use assets::is_builtin_room_ref;
pub(crate) use runtime::wait_for_true;
use runtime::{race_start, SimulationRuntime};
use scene_validation::resolve_optional_scene_id;

pub struct SimulationPlane {
    instance: String,
    scenes: Arc<SceneStore>,
    hub: Arc<HubConfigStore>,
    assets: AssetService,
    runtime: SimulationRuntime,
    lifecycle: Arc<Mutex<()>>,
    shutdown: Arc<watch::Sender<bool>>,
    shutting_down: AtomicBool,
}

impl SimulationPlane {
    pub fn open(
        dir: &Path,
        instance: &str,
        default_hub_origin: &str,
        shutdown: Arc<watch::Sender<bool>>,
    ) -> anyhow::Result<Self> {
        Self::with_driver(
            dir,
            instance,
            default_hub_origin,
            Arc::new(LocalKinematicDriver),
            shutdown,
        )
    }

    pub fn with_driver(
        dir: &Path,
        instance: &str,
        default_hub_origin: &str,
        driver: Arc<dyn SimulationDriver>,
        shutdown: Arc<watch::Sender<bool>>,
    ) -> anyhow::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let root_dir = dir.canonicalize()?;
        let scenes = Arc::new(SceneStore::open(&root_dir, instance)?);
        let hub = Arc::new(HubConfigStore::open(
            &root_dir,
            instance,
            default_hub_origin,
        )?);
        let assets = AssetService::open(&root_dir)?;
        let runtime =
            SimulationRuntime::new(instance.to_owned(), root_dir, driver, shutdown.subscribe());
        Ok(Self {
            instance: instance.to_owned(),
            scenes,
            hub,
            assets,
            runtime,
            lifecycle: Arc::new(Mutex::new(())),
            shutdown,
            shutting_down: AtomicBool::new(false),
        })
    }

    pub fn assets(&self) -> &AssetService {
        &self.assets
    }

    pub fn status(&self) -> pb::SimulationStatus {
        self.runtime.status(&self.scenes.active_scene())
    }

    pub async fn seed_and_start(
        &self,
        seed: SceneArchiveSeed,
    ) -> Result<pb::SimulationStatus, Status> {
        let (name, description, room, instruments) = match seed.source {
            InitialSceneSource::Archive {
                name,
                description,
                room,
                instruments,
            } => (name, description, room, instruments),
            InitialSceneSource::Asset { reference } => {
                let origin = self.hub.current_origin();
                self.assets
                    .ensure_assets_cached(std::slice::from_ref(&reference), origin.registry_host())
                    .await?;
                let (canonical_ref, asset_name, asset_version) = self
                    .assets
                    .package_metadata(&reference, origin.registry_host())
                    .await?;
                (
                    asset_name,
                    String::new(),
                    DEFAULT_BUILTIN_ROOM_REF.to_owned(),
                    vec![pb::SceneInstrument {
                        id: "instrument".into(),
                        asset: canonical_ref,
                        version: asset_version,
                        position: Some(pb::Vec3::default()),
                        rotation: Some(pb::Vec3::default()),
                        parent: None,
                    }],
                )
            }
        };
        {
            let _lifecycle = self.lifecycle.lock().await;
            if self.shutting_down.load(Ordering::Acquire) {
                return Err(Status::unavailable("simulation plane shutting down"));
            }
            self.scenes
                .seed_active_scene(name, description, room, instruments)
                .await?;
        }
        if seed.auto_start {
            return self
                .start_scene_flow(None, true, "seed_start_simulation", None)
                .await;
        }
        Ok(self.status())
    }

    pub async fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::Release);
        self.shutdown.send_replace(true);
        self.runtime.cancel_pending_start();
        let lifecycle = self.lifecycle.clone().lock_owned().await;
        let active_scene = self.scenes.active_scene();
        let _ = self.runtime.stop_active(&active_scene, lifecycle).await;
    }

    pub fn list_scenes(&self) -> pb::ListScenesResponse {
        self.scenes.list()
    }

    pub async fn get_scene(&self, scene_id: Option<String>) -> Result<pb::SceneView, Status> {
        let scene = self.scenes.get(scene_id.as_deref())?;
        self.scene_view(scene).await
    }

    pub(crate) async fn create_scene(
        &self,
        request: pb::CreateSceneRequest,
        authority: Option<Resource>,
    ) -> Result<pb::SceneArchive, Status> {
        let _lifecycle = self.lifecycle.lock().await;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        let (created, _authority) = self.scenes.create(request, authority).await?;
        Ok(created)
    }

    pub(crate) async fn update_scene(
        &self,
        payload: pb::UpdateSceneRequest,
        authority: Option<Resource>,
    ) -> Result<pb::SceneView, Status> {
        let _lifecycle = self.lifecycle.lock().await;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        let target_id =
            resolve_optional_scene_id(payload.scene_id.as_deref(), &self.scenes.active_scene_id())?;
        let structural_edit = match payload.change.as_ref() {
            Some(pb::update_scene_request::Change::RestoreRevision(_)) => true,
            Some(pb::update_scene_request::Change::Patch(patch)) => {
                patch.room.is_some() || patch.instruments.is_some()
            }
            None => false,
        };
        if structural_edit && self.runtime.is_scene_active(&target_id) {
            return Err(Status::failed_precondition("simulation_running"));
        }
        let (updated, _authority) = self.scenes.update(payload, authority).await?;
        self.scene_view(updated).await
    }

    pub(crate) async fn delete_scene(
        &self,
        scene_id: String,
        authority: Option<Resource>,
    ) -> Result<(), Status> {
        let target_id = scene_id.trim().to_owned();
        if target_id.is_empty() {
            return Err(Status::invalid_argument("scene_id is required"));
        }
        let _lifecycle = self.lifecycle.lock().await;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        if self.runtime.is_scene_active(&target_id) {
            return Err(Status::failed_precondition("simulation_running"));
        }
        let _authority = self.scenes.delete(&target_id, authority).await?;
        Ok(())
    }

    pub(crate) async fn select_scene(
        &self,
        scene_id: String,
        authority: Option<Resource>,
    ) -> Result<pb::SimulationStatus, Status> {
        let _lifecycle = self.lifecycle.lock().await;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        if self.runtime.is_starting_or_running() {
            return Err(Status::failed_precondition("simulation_running"));
        }
        let (selected, _authority) = self.scenes.select(&scene_id, authority).await?;
        self.runtime.clear_error(&selected);
        Ok(self.status())
    }

    pub(crate) async fn start_simulation(
        &self,
        scene_id: Option<String>,
        authority: Option<Resource>,
    ) -> Result<pb::SimulationStatus, Status> {
        self.start_scene_flow(scene_id, false, "start_simulation", authority)
            .await
    }

    pub(crate) async fn stop_simulation(
        &self,
        authority: Option<Resource>,
    ) -> Result<pb::SimulationStatus, Status> {
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        self.runtime.cancel_pending_start();
        let lifecycle = self.lifecycle.clone().lock_owned().await;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        let active_scene = self.scenes.active_scene();
        let _lifecycle = self
            .runtime
            .stop_active(&active_scene, lifecycle)
            .await
            .ok_or_else(|| Status::internal("simulation stop task failed"))?;
        if let Some(lease) = authority.as_ref() {
            lease.audit_account("stop_simulation", &self.instance);
        }
        Ok(self.status())
    }

    pub(crate) async fn reset_simulation(
        &self,
        authority: Option<Resource>,
    ) -> Result<pb::SimulationStatus, Status> {
        self.start_scene_flow(None, true, "reset_simulation", authority)
            .await
    }

    pub async fn list_simulation_devices(
        &self,
        filter: &pb::ListDevicesRequest,
    ) -> pb::ListDevicesResponse {
        self.runtime.list_filtered_devices(filter).await
    }

    pub async fn get_simulation_device(&self, device_id: String) -> Result<pb::Device, Status> {
        let Some(handle) = self.runtime.active_handle() else {
            return Err(Status::not_found(format!(
                "unknown simulation device: {device_id}"
            )));
        };
        match handle.get_device(&device_id).await {
            Some(device) => Ok(device_to_pb(&device)),
            None => Err(Status::not_found(format!(
                "unknown simulation device: {device_id}"
            ))),
        }
    }

    pub(crate) async fn send_simulation_command(
        &self,
        mut payload: pb::SendCommandRequest,
        authority: Option<Resource>,
    ) -> Result<pb::CommandResult, Status> {
        assign_command_id(&mut payload);
        let handle = self
            .runtime
            .active_handle()
            .ok_or_else(|| Status::failed_precondition("simulation_stopped"))?;
        let command = pb_to_device_command(payload);
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
            lease.audit_account(
                "send_simulation_command",
                (
                    &self.instance,
                    &command.command_id,
                    &command.device_id,
                    &command.action,
                ),
            );
        }
        let result = handle
            .send_command(command)
            .await
            .map_err(Status::failed_precondition)?;
        drop(authority);
        Ok(command_result_to_pb(&result))
    }

    pub fn stream_simulation_events(&self, kinds: Vec<String>) -> SimulationEventStream {
        self.runtime.build_event_stream(kinds)
    }

    pub fn get_hub_config(&self, writable: bool) -> pb::HubConfig {
        self.hub.snapshot(writable)
    }

    pub(crate) async fn update_hub_config(
        &self,
        origin: Option<String>,
        authority: Option<Resource>,
    ) -> Result<pb::HubConfig, Status> {
        let (updated, _lease) = self.hub.clone().update(origin, authority).await?;
        Ok(updated)
    }

    pub(crate) async fn search_hub_assets(
        &self,
        request: &pb::SearchHubAssetsRequest,
        authority: Option<Resource>,
    ) -> Result<pb::SearchHubAssetsResponse, Status> {
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        let origin = self.hub.current_origin();
        let mut shutdown_rx = self.runtime.shutdown_receiver();
        let response = tokio::select! {
            biased;
            _ = wait_for_true(&mut shutdown_rx) => return Err(Status::unavailable("simulation plane shutting down")),
            status = expires(authority.as_ref()) => return Err(status),
            result = self.assets.search_hub_assets(&origin, request) => result?,
        };
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        Ok(response)
    }

    pub async fn try_resolve_cached_room(
        &self,
        room_ref: &str,
    ) -> Result<Option<pb::ResolveSceneRoomResponse>, Status> {
        self.assets
            .try_resolve_cached_room(room_ref, |digest| {
                self.scenes.is_manifest_authorized(digest)
            })
            .await
    }

    pub(crate) async fn pull_and_resolve_room(
        &self,
        room_ref: String,
        authority: Option<Resource>,
    ) -> Result<pb::ResolveSceneRoomResponse, Status> {
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        let origin = self.hub.current_origin();
        let mut shutdown_rx = self.runtime.shutdown_receiver();
        let resolved = tokio::select! {
            biased;
            _ = wait_for_true(&mut shutdown_rx) => return Err(Status::unavailable("simulation plane shutting down")),
            status = expires(authority.as_ref()) => return Err(status),
            result = self.assets.pull_and_resolve_room(&room_ref, origin.registry_host()) => result?,
        };
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
            lease.audit_account(
                "resolve_scene_room",
                (
                    &self.instance,
                    &resolved.room_ref,
                    &resolved.manifest_digest,
                ),
            );
        }
        Ok(resolved)
    }

    pub async fn read_asset_preview(
        &self,
        request: &pb::ReadAssetPreviewRequest,
    ) -> Result<pb::ReadAssetPreviewResponse, Status> {
        let authorized = self.scenes.is_manifest_authorized(&request.manifest_digest)
            || self.assets.is_local_room_manifest(&request.manifest_digest);
        self.assets.read_preview(request, authorized).await
    }

    pub(crate) async fn import_local_room(
        &self,
        stream: tonic::Streaming<pb::ImportLocalRoomChunk>,
        authority: Option<Resource>,
    ) -> Result<pb::ImportLocalRoomResponse, Status> {
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        let mut shutdown_rx = self.runtime.shutdown_receiver();
        let imported = self
            .assets
            .import_local_room(stream, &mut shutdown_rx, authority.as_ref())
            .await?;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
            lease.audit_account(
                "import_local_room",
                (
                    &self.instance,
                    &imported.reference,
                    &imported.manifest_digest,
                ),
            );
        }
        Ok(imported)
    }

    async fn start_scene_flow(
        &self,
        scene_id: Option<String>,
        stop_existing: bool,
        audit_action: &str,
        mut authority: Option<Resource>,
    ) -> Result<pb::SimulationStatus, Status> {
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        if stop_existing {
            self.runtime.cancel_pending_start();
        }
        let (scene, mut starting_guard, mut cancel_rx) = {
            let mut lifecycle = self.lifecycle.clone().lock_owned().await;
            if let Some(lease) = authority.as_ref() {
                lease.check_current()?;
            }
            if self.shutting_down.load(Ordering::Acquire) {
                return Err(Status::unavailable("simulation plane shutting down"));
            }
            if stop_existing {
                let current_active = self.scenes.active_scene();
                lifecycle = self
                    .runtime
                    .stop_active(&current_active, lifecycle)
                    .await
                    .ok_or_else(|| Status::internal("simulation stop task failed"))?;
            } else if self.runtime.is_starting_or_running() {
                return Err(Status::failed_precondition("simulation_running"));
            }
            let _lifecycle = lifecycle;
            let scene = match scene_id {
                Some(raw_scene_id) => {
                    let target_id = resolve_optional_scene_id(Some(&raw_scene_id), "")?;
                    let (selected, returned_authority) =
                        self.scenes.select(&target_id, authority).await?;
                    authority = returned_authority;
                    selected
                }
                None => self.scenes.active_scene(),
            };
            let (guard, cancel_rx) = self.runtime.begin_starting(&scene);
            (scene, guard, cancel_rx)
        };

        let origin = self.hub.current_origin();
        let mut shutdown_rx = self.runtime.shutdown_receiver();
        let config = match race_start(
            async {
                self.prepare_scene_assets(&scene, &origin).await?;
                self.runtime.compose_config(&self.assets, &scene).await
            },
            &mut shutdown_rx,
            &mut cancel_rx,
            authority.as_ref(),
        )
        .await
        {
            Ok(config) => config,
            Err(abort) => {
                return Err(self
                    .runtime
                    .handle_start_abort(&mut starting_guard, &scene, abort));
            }
        };

        let _lifecycle = self.lifecycle.lock().await;
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
        }
        if self.shutting_down.load(Ordering::Acquire) {
            return Err(Status::unavailable("simulation plane shutting down"));
        }
        if !self
            .runtime
            .is_starting_generation(starting_guard.generation())
        {
            starting_guard.disarm();
            return Err(Status::cancelled("simulation start cancelled"));
        }
        let status = self
            .runtime
            .finish_starting(
                starting_guard,
                config,
                &scene,
                &mut shutdown_rx,
                &mut cancel_rx,
                authority.as_ref(),
            )
            .await?;
        if let Some(lease) = authority.as_ref() {
            lease.audit_account(audit_action, (&self.instance, &scene.id, scene.revision));
        }
        Ok(status)
    }

    async fn prepare_scene_assets(
        &self,
        scene: &pb::SceneArchive,
        origin: &HubOrigin,
    ) -> Result<(), Status> {
        if !scene.room.is_empty() && !is_builtin_room_ref(&scene.room) {
            self.assets
                .pull_and_resolve_room(&scene.room, origin.registry_host())
                .await?;
        }
        let instrument_refs: Vec<String> = scene
            .instruments
            .iter()
            .map(|instrument| instrument.asset.clone())
            .collect();
        self.assets
            .ensure_assets_cached(&instrument_refs, origin.registry_host())
            .await
    }

    async fn scene_view(&self, scene: pb::SceneArchive) -> Result<pb::SceneView, Status> {
        let assets = self.assets.clone();
        let room = scene.room.clone();
        let instruments = scene.instruments.clone();
        let (previews, room_layout_json) = tokio::task::spawn_blocking(move || {
            let previews = assets.previews_for_scene(&room, &instruments);
            let layout = assets.cached_room_layout(&room);
            (previews, layout)
        })
        .await
        .map_err(|_| Status::internal("failed to inspect scene assets"))?;
        Ok(pb::SceneView {
            scene: Some(scene),
            previews: previews.into_iter().collect(),
            room_layout_json,
            simulation: Some(self.status()),
        })
    }
}
