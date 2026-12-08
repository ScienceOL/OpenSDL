//! tonic service implementation backed by an `EngineHandle`.

mod wait_for_device;
use std::pin::Pin;
use std::sync::Arc;

use osdl_core::protocol::DeviceCommand;
use osdl_core::EngineHandle;
use osdl_proto::v1 as pb;
use tokio::sync::{broadcast, Notify};
use tokio_stream::Stream;
use tonic::{Request, Response, Status};

use crate::authorization::stream::{expires, guard_stream};
use crate::authorization::{Authorizer, Permission};
use crate::convert::{
    command_result_to_pb, device_to_pb, event_to_pb, hashmap_to_struct, json_to_struct,
    lagged_event, node_to_pb, now_ts, status_to_pb, struct_to_json_map,
};

/// Shared identity the gRPC layer needs at request-handling time.
#[derive(Debug, Clone)]
pub struct ServerIdentity {
    pub instance: String,
    pub version: String,
    pub pid: u32,
    pub started_at: prost_types::Timestamp,
    pub socket_path: Option<String>,
    pub listen_addr: Option<String>,
}

#[derive(Clone)]
pub struct OsdlService {
    authorizer: Authorizer,
    engine: EngineHandle,
    identity: ServerIdentity,
    lab_profile: Option<Arc<crate::lab_profile::Store>>,
    worker_telemetry: Option<Arc<crate::cluster::telemetry::WorkerTelemetry>>,
    /// Stops the media publisher when the server shuts down.
    shutdown: Arc<Notify>,
    media_publishers: crate::media_publish::Publishers,
    prepared_scene: Arc<tokio::sync::Mutex<Option<crate::simulation_asset::PreparedScene>>>,
    scene_templates: crate::simulation_asset::SceneTemplates,
}

impl OsdlService {
    pub(crate) fn with_identity(mut self, identity: ServerIdentity) -> Self {
        self.identity = identity;
        self
    }

    pub fn with_account(mut self, account: crate::account::AccountAuth) -> Self {
        self.authorizer = Authorizer::Account(account);
        self
    }
    pub fn with_authorizer(mut self, authorizer: Authorizer) -> Self {
        self.authorizer = authorizer;
        self
    }

    pub(crate) fn with_lab_profile(mut self, profile: Option<crate::lab_profile::Store>) -> Self {
        self.lab_profile = profile.map(Arc::new);
        self
    }

    pub(crate) fn with_worker_telemetry(mut self) -> Self {
        self.worker_telemetry = Some(Arc::default());
        self
    }

    pub fn new(engine: EngineHandle, identity: ServerIdentity) -> Self {
        Self::with_shutdown(engine, identity, Arc::new(Notify::new()))
    }

    pub fn with_shutdown(
        engine: EngineHandle,
        identity: ServerIdentity,
        shutdown: Arc<Notify>,
    ) -> Self {
        Self {
            authorizer: Authorizer::Local,
            engine,
            identity,
            worker_telemetry: None,
            lab_profile: None,
            shutdown,
            prepared_scene: Default::default(),
            scene_templates: Default::default(),
            media_publishers: crate::media_publish::Publishers::default(),
        }
    }
}

#[tonic::async_trait]
impl pb::osdl_server::Osdl for OsdlService {
    type PublishMediaStream = crate::media_publish::PublishStream;

    async fn publish_media(
        &self,
        request: Request<pb::PublishMediaRequest>,
    ) -> Result<Response<Self::PublishMediaStream>, Status> {
        let lease = self.authorizer.authorize(&request, Permission::Read)?;
        let stream = tokio::select! {
            biased;
            status = expires(lease.as_ref()) => return Err(status),
            result = self.media_publishers.start(&self.engine, request.into_inner(), self.shutdown.clone()) => result?,
        };
        Ok(Response::new(guard_stream(stream, lease)))
    }
    async fn prepare_scene(
        &self,
        request: Request<pb::PrepareSceneRequest>,
    ) -> Result<Response<pb::PrepareSceneResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Shutdown)?;
        let mut pending = self.prepared_scene.lock().await;
        let scene = crate::simulation_asset::prepare_revision(
            &self.engine,
            request.into_inner().revision,
            self.scene_templates.clone(),
        )
        .await
        .map_err(|e| Status::failed_precondition(e.to_string()))?;
        let ticket = scene.ticket.to_string();
        *pending = Some(scene);
        Ok(Response::new(pb::PrepareSceneResponse { ticket }))
    }
    async fn apply_scene(
        &self,
        request: Request<pb::ApplySceneRequest>,
    ) -> Result<Response<pb::ApplySceneResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Shutdown)?;
        let ticket = request.into_inner().ticket;
        let mut pending = self.prepared_scene.lock().await;
        let scene = pending
            .take_if(|scene| uuid::Uuid::try_parse(&ticket) == Ok(scene.ticket))
            .ok_or_else(|| Status::aborted("prepared scene expired"))?;
        scene.apply(&self.engine).await.map_err(Status::internal)?;
        Ok(Response::new(pb::ApplySceneResponse {}))
    }

    async fn read_snapshot(
        &self,
        request: Request<pb::ReadSnapshotRequest>,
    ) -> Result<Response<pb::ReadSnapshotResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        let root = self
            .engine
            .snapshot_root()
            .ok_or_else(|| Status::failed_precondition("snapshot unavailable"))?;
        let path = request.into_inner().path;
        if path.len() > 4096 {
            return Err(Status::invalid_argument("snapshot path rejected"));
        }
        let jpeg =
            tokio::task::spawn_blocking(move || crate::snapshot::snapshot_bytes(&root, &path))
                .await
                .map_err(|_| Status::internal("snapshot unavailable"))??;
        Ok(Response::new(pb::ReadSnapshotResponse { jpeg }))
    }

    async fn status(
        &self,
        req: Request<pb::StatusRequest>,
    ) -> Result<Response<pb::StatusResponse>, Status> {
        let (_lease, writable) = self.authorizer.authorize_lab_profile_read(&req)?;
        let engine = status_to_pb(&self.engine.status());
        let laboratory = self.lab_profile.as_ref().map(|store| {
            let mut profile = store.snapshot(writable);
            profile.members = self.authorizer.lab_members();
            profile
        });
        Ok(Response::new(pb::StatusResponse {
            version: self.identity.version.clone(),
            instance: self.identity.instance.clone(),
            pid: self.identity.pid,
            socket_path: self.identity.socket_path.clone(),
            listen_addr: self.identity.listen_addr.clone(),
            engine: Some(engine),
            started_at: Some(self.identity.started_at.clone()),
            laboratory,
        }))
    }

    async fn update_lab_profile(
        &self,
        request: Request<pb::UpdateLabProfileRequest>,
    ) -> Result<Response<pb::LabProfile>, Status> {
        let lease = self.authorizer.authorize_lab_profile_update(&request)?;
        let store = self
            .lab_profile
            .clone()
            .ok_or_else(|| Status::failed_precondition("laboratory profile unavailable"))?;
        let (mut profile, _lease) = store.update(request.into_inner(), lease).await?;
        profile.members = self.authorizer.lab_members();
        Ok(Response::new(profile))
    }

    async fn list_nodes(
        &self,
        req: Request<pb::ListNodesRequest>,
    ) -> Result<Response<pb::ListNodesResponse>, Status> {
        self.authorizer.authorize(&req, Permission::Read)?;
        let nodes = self
            .engine
            .list_nodes()
            .await
            .iter()
            .map(node_to_pb)
            .collect();
        Ok(Response::new(pb::ListNodesResponse { nodes }))
    }

    async fn list_devices(
        &self,
        req: Request<pb::ListDevicesRequest>,
    ) -> Result<Response<pb::ListDevicesResponse>, Status> {
        self.authorizer.authorize(&req, Permission::Read)?;
        let filter = req.into_inner();
        let devices = self
            .engine
            .list_devices()
            .await
            .into_iter()
            .filter(|d| {
                filter.adapter.as_deref().is_none_or(|a| d.adapter == a)
                    && filter
                        .device_type
                        .as_deref()
                        .is_none_or(|t| d.device_type == t)
                    && filter
                        .role
                        .as_deref()
                        .is_none_or(|r| d.role.as_deref() == Some(r))
            })
            .map(|d| device_to_pb(&d))
            .collect();
        let workers = self
            .worker_telemetry
            .iter()
            .map(|telemetry| telemetry.sample(&self.identity.instance))
            .collect();
        Ok(Response::new(pb::ListDevicesResponse { devices, workers }))
    }

    async fn get_device(
        &self,
        req: Request<pb::GetDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        self.authorizer.authorize(&req, Permission::Read)?;
        let device_id = req.into_inner().device_id;
        match self.engine.get_device(&device_id).await {
            Some(d) => Ok(Response::new(device_to_pb(&d))),
            None => Err(Status::not_found(format!("unknown device: {device_id}"))),
        }
    }

    async fn wait_for_device(
        &self,
        req: Request<pb::WaitForDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        let lease = self.authorizer.authorize(&req, Permission::Read)?;
        // Subscribe before snapshot lookup so an arriving device cannot be missed.
        wait_for_device::wait(
            &self.engine,
            req.into_inner(),
            self.engine.subscribe_events(),
            lease,
        )
        .await
    }

    async fn send_command(
        &self,
        req: Request<pb::SendCommandRequest>,
    ) -> Result<Response<pb::CommandResult>, Status> {
        let authority = self.authorizer.authorize(&req, Permission::Operate)?;
        let mut r = req.into_inner();
        assign_command_id(&mut r);

        let params = r
            .params
            .as_ref()
            .map(|s| serde_json::Value::Object(struct_to_json_map(s)))
            .unwrap_or(serde_json::Value::Null);

        let cmd = DeviceCommand {
            command_id: r.command_id,
            device_id: r.device_id,
            action: r.action,
            params,
        };

        if let Some(lease) = authority {
            lease.check_current()?;
            lease.audit_account(
                "send_command",
                (
                    &self.identity.instance,
                    &cmd.command_id,
                    &cmd.device_id,
                    &cmd.action,
                ),
            );
        }
        let result = self
            .engine
            .send_command(cmd)
            .await
            .map_err(Status::failed_precondition)?;

        Ok(Response::new(command_result_to_pb(&result)))
    }

    type StreamEventsStream =
        Pin<Box<dyn Stream<Item = Result<pb::Event, Status>> + Send + 'static>>;

    async fn stream_events(
        &self,
        req: Request<pb::StreamEventsRequest>,
    ) -> Result<Response<Self::StreamEventsStream>, Status> {
        let lease = self.authorizer.authorize(&req, Permission::Read)?;
        let kinds = req.into_inner().kinds;
        // Subscribe BEFORE reading the snapshot so we don't lose any
        // event fired between the snapshot read and the loop start.
        // The snapshot may overlap with a live event still in the
        // broadcast buffer; clients are expected to dedupe by id (the
        // runner already does this via its `media_sources` cache).
        let mut rx = self.engine.subscribe_events();
        let engine = self.engine.clone();

        // Replay the current media-source snapshot so a subscriber
        // that connects after engine startup learns about cameras —
        // the live `MediaSourceOnline` event is only emitted once at
        // mediamtx start and there's no ListMediaSources RPC for
        // late-comers to reconcile against.
        let media_snapshot = self.engine.list_media_sources().await;

        let stream = async_stream::stream! {
            // Synthesize a `MediaSourceOnline` event per snapshot entry
            // and pipe it through the same `event_to_pb` used for live
            // events so the wire shape stays in sync with the canonical
            // converter.
            for src in media_snapshot {
                let synthetic = osdl_core::OsdlEvent::MediaSourceOnline {
                    id: src.id,
                    description: src.description,
                    endpoints: src.endpoints,
                };
                let pb_event = event_to_pb(&synthetic);
                if !kinds.is_empty() && !event_kind_matches(&pb_event, &kinds) {
                    continue;
                }
                yield Ok(pb_event);
            }
            let stopped = engine.stop_requested();
            tokio::pin!(stopped);
            loop {
                tokio::select! {
                    biased;
                    _ = &mut stopped => {
                        // Server is shutting down. Cleanly end the
                        // stream so tonic's graceful shutdown can
                        // finish draining this RPC.
                        break;
                    }
                    msg = rx.recv() => match msg {
                        Ok(ev) => {
                            let pb_event = event_to_pb(&ev);
                            if !kinds.is_empty() && !event_kind_matches(&pb_event, &kinds) {
                                continue;
                            }
                            yield Ok(pb_event);
                        }
                        Err(broadcast::error::RecvError::Lagged(n)) => {
                            yield Ok(lagged_event(n));
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        };

        Ok(Response::new(guard_stream(Box::pin(stream), lease)))
    }

    async fn shutdown(
        &self,
        req: Request<pb::ShutdownRequest>,
    ) -> Result<Response<pb::ShutdownResponse>, Status> {
        self.authorizer.authorize(&req, Permission::Shutdown)?;
        self.engine.request_stop();
        Ok(Response::new(pb::ShutdownResponse {}))
    }
}

fn event_kind_matches(ev: &pb::Event, allowed: &[String]) -> bool {
    let name = match &ev.kind {
        Some(pb::event::Kind::DeviceOnline(_)) => "device_online",
        Some(pb::event::Kind::SimulationSceneChanged(_)) => "simulation_scene_changed",
        Some(pb::event::Kind::DeviceOffline(_)) => "device_offline",
        Some(pb::event::Kind::DeviceStatus(_)) => "device_status",
        Some(pb::event::Kind::CommandResult(_)) => "command_result",
        Some(pb::event::Kind::UnknownNode(_)) => "unknown_node",
        Some(pb::event::Kind::MediaSourceOnline(_)) => "media_source_online",
        Some(pb::event::Kind::MediaGatewayDown(_)) => "media_gateway_down",
        Some(pb::event::Kind::WorkerUnavailable(_)) => "worker_unavailable",
        Some(pb::event::Kind::Lagged(_)) => "lagged",
        None => return false,
    };
    allowed.iter().any(|k| k == name)
}

pub(crate) fn assign_command_id(command: &mut pb::SendCommandRequest) {
    if command.command_id.is_empty() {
        command.command_id = uuid::Uuid::new_v4().to_string();
    }
}

// Suppress unused import warnings for items only referenced inside other
// trait impls or future code.
#[allow(dead_code)]
fn _silence_unused() {
    let _ = (now_ts(), hashmap_to_struct, json_to_struct);
}
