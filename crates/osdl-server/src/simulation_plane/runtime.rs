use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

use osdl_core::config::SimulationConfig;
use osdl_core::EngineHandle;
use osdl_proto::v1 as pb;
use tokio::sync::{broadcast, oneshot, watch, OwnedMutexGuard};
use tokio::task::JoinHandle;
use tokio_stream::Stream;
use tonic::Status;

use crate::authorization::lease::Resource;
use crate::authorization::stream::expires;
use crate::convert::{device_to_pb, event_to_pb, filter_devices, lagged_event, now_ts};
use crate::service::event_kind_matches;
use crate::simulation_asset::{self, SceneInstrument, SceneTemplates};

use super::assets::AssetService;
use super::driver::{RunningSimulation, SimulationDriver};
use super::scene_validation::validate_vec3;

const EVENT_BUFFER: usize = 256;

pub type SimulationEventStream =
    Pin<Box<dyn Stream<Item = Result<pb::Event, Status>> + Send + 'static>>;

struct AbortOnDrop(JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

struct ActiveRuntime {
    running: RunningSimulation,
    forwarder: AbortOnDrop,
    scene_id: String,
    scene_revision: u64,
    device_count: u32,
}

enum RuntimeState {
    Stopped,
    Starting {
        generation: u64,
        scene_id: String,
        scene_revision: u64,
        cancel_tx: watch::Sender<bool>,
    },
    Running(ActiveRuntime),
    Error {
        scene_revision: u64,
        message: String,
    },
}

impl RuntimeState {
    fn to_status(&self, active_scene: &pb::SceneArchive) -> pb::SimulationStatus {
        match self {
            RuntimeState::Stopped => pb::SimulationStatus {
                state: pb::simulation_status::State::Stopped as i32,
                active_scene_id: active_scene.id.clone(),
                running_scene_id: String::new(),
                scene_revision: active_scene.revision,
                device_count: 0,
                error_message: String::new(),
            },
            RuntimeState::Starting {
                scene_id,
                scene_revision,
                ..
            } => pb::SimulationStatus {
                state: pb::simulation_status::State::Starting as i32,
                active_scene_id: active_scene.id.clone(),
                running_scene_id: scene_id.clone(),
                scene_revision: *scene_revision,
                device_count: 0,
                error_message: String::new(),
            },
            RuntimeState::Running(runtime) => pb::SimulationStatus {
                state: pb::simulation_status::State::Running as i32,
                active_scene_id: active_scene.id.clone(),
                running_scene_id: runtime.scene_id.clone(),
                scene_revision: runtime.scene_revision,
                device_count: runtime.device_count,
                error_message: String::new(),
            },
            RuntimeState::Error {
                scene_revision,
                message,
            } => pb::SimulationStatus {
                state: pb::simulation_status::State::Error as i32,
                active_scene_id: active_scene.id.clone(),
                running_scene_id: String::new(),
                scene_revision: *scene_revision,
                device_count: 0,
                error_message: message.clone(),
            },
        }
    }
}

pub(crate) enum StartAbort {
    Cancelled,
    ShuttingDown,
    Unauthorized(Status),
    Failed(Status),
}

pub(crate) struct StartingGuard {
    state: Arc<RwLock<RuntimeState>>,
    events_tx: broadcast::Sender<pb::Event>,
    generation: u64,
    scene_snapshot: pb::SceneArchive,
    armed: bool,
}

impl StartingGuard {
    pub(crate) fn generation(&self) -> u64 {
        self.generation
    }

    pub(crate) fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for StartingGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let mut guard = self.state.write().unwrap();
        if matches!(
            &*guard,
            RuntimeState::Starting { generation, .. } if *generation == self.generation
        ) {
            *guard = RuntimeState::Stopped;
            let status = guard.to_status(&self.scene_snapshot);
            emit_simulation_status(&self.events_tx, status);
        }
    }
}

pub(crate) struct SimulationRuntime {
    instance: String,
    root_dir: PathBuf,
    templates: SceneTemplates,
    driver: Arc<dyn SimulationDriver>,
    state: Arc<RwLock<RuntimeState>>,
    events_tx: broadcast::Sender<pb::Event>,
    shutdown_rx: watch::Receiver<bool>,
    next_generation: AtomicU64,
}

impl SimulationRuntime {
    pub(crate) fn new(
        instance: String,
        root_dir: PathBuf,
        driver: Arc<dyn SimulationDriver>,
        shutdown_rx: watch::Receiver<bool>,
    ) -> Self {
        let (events_tx, _) = broadcast::channel(EVENT_BUFFER);
        Self {
            instance,
            root_dir,
            templates: SceneTemplates::default(),
            driver,
            state: Arc::new(RwLock::new(RuntimeState::Stopped)),
            events_tx,
            shutdown_rx,
            next_generation: AtomicU64::new(0),
        }
    }

    pub(crate) fn status(&self, active_scene: &pb::SceneArchive) -> pb::SimulationStatus {
        self.state.read().unwrap().to_status(active_scene)
    }

    pub(crate) fn shutdown_receiver(&self) -> watch::Receiver<bool> {
        self.shutdown_rx.clone()
    }

    pub(crate) fn is_starting_or_running(&self) -> bool {
        matches!(
            *self.state.read().unwrap(),
            RuntimeState::Starting { .. } | RuntimeState::Running(_)
        )
    }

    pub(crate) fn is_scene_active(&self, scene_id: &str) -> bool {
        match &*self.state.read().unwrap() {
            RuntimeState::Starting {
                scene_id: active, ..
            } => active == scene_id,
            RuntimeState::Running(runtime) => runtime.scene_id == scene_id,
            RuntimeState::Stopped | RuntimeState::Error { .. } => false,
        }
    }

    pub(crate) fn is_starting_generation(&self, target_generation: u64) -> bool {
        matches!(
            *self.state.read().unwrap(),
            RuntimeState::Starting { generation, .. } if generation == target_generation
        )
    }

    pub(crate) fn active_handle(&self) -> Option<EngineHandle> {
        match &*self.state.read().unwrap() {
            RuntimeState::Running(runtime) => Some(runtime.running.handle().clone()),
            _ => None,
        }
    }

    pub(crate) fn cancel_pending_start(&self) {
        let guard = self.state.read().unwrap();
        if let RuntimeState::Starting { cancel_tx, .. } = &*guard {
            let _ = cancel_tx.send(true);
        }
    }

    pub(crate) fn clear_error(&self, active_scene: &pb::SceneArchive) {
        let mut guard = self.state.write().unwrap();
        if matches!(*guard, RuntimeState::Error { .. }) {
            *guard = RuntimeState::Stopped;
            let status = guard.to_status(active_scene);
            emit_simulation_status(&self.events_tx, status);
        }
    }

    pub(crate) fn begin_starting(
        &self,
        scene: &pb::SceneArchive,
    ) -> (StartingGuard, watch::Receiver<bool>) {
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed) + 1;
        let (cancel_tx, cancel_rx) = watch::channel(false);
        {
            let mut guard = self.state.write().unwrap();
            if let RuntimeState::Starting {
                cancel_tx: previous,
                ..
            } = &*guard
            {
                let _ = previous.send(true);
            }
            *guard = RuntimeState::Starting {
                generation,
                scene_id: scene.id.clone(),
                scene_revision: scene.revision,
                cancel_tx,
            };
            let status = guard.to_status(scene);
            emit_simulation_status(&self.events_tx, status);
        }
        let guard = StartingGuard {
            state: self.state.clone(),
            events_tx: self.events_tx.clone(),
            generation,
            scene_snapshot: scene.clone(),
            armed: true,
        };
        (guard, cancel_rx)
    }

    pub(crate) fn handle_start_abort(
        &self,
        starting_guard: &mut StartingGuard,
        scene: &pb::SceneArchive,
        abort: StartAbort,
    ) -> Status {
        match abort {
            StartAbort::Cancelled => Status::cancelled("simulation start cancelled"),
            StartAbort::ShuttingDown => Status::unavailable("simulation plane shutting down"),
            StartAbort::Unauthorized(status) => status,
            StartAbort::Failed(status) => {
                let target_generation = starting_guard.generation();
                let mut guard = self.state.write().unwrap();
                if matches!(
                    &*guard,
                    RuntimeState::Starting { generation, .. } if *generation == target_generation
                ) {
                    *guard = RuntimeState::Error {
                        scene_revision: scene.revision,
                        message: status.message().to_owned(),
                    };
                    let next_status = guard.to_status(scene);
                    emit_simulation_status(&self.events_tx, next_status);
                }
                starting_guard.disarm();
                status
            }
        }
    }

    pub(crate) async fn compose_config(
        &self,
        assets: &AssetService,
        scene: &pb::SceneArchive,
    ) -> Result<SimulationConfig, Status> {
        if scene.instruments.is_empty() {
            return Ok(SimulationConfig {
                scene_revision: scene.revision,
                world_id: self.instance.clone(),
                engine: "kinematic".into(),
                tick_hz: 10,
                seed: 0,
                devices: Vec::new(),
                samples: Vec::new(),
            });
        }
        let cache = assets.cache().clone();
        let templates = self.templates.clone();
        let root_owned = self.root_dir.clone();
        let world_id = self.instance.clone();
        let revision = scene.revision;
        let instruments: Vec<SceneInstrument> = scene
            .instruments
            .iter()
            .map(pb_to_asset_instrument)
            .collect::<Result<Vec<_>, _>>()?;
        tokio::task::spawn_blocking(move || {
            let staging = tempfile::tempdir_in(&root_owned)
                .map_err(|error| Status::internal(format!("staging dir failed: {error}")))?;
            let mut templates_guard = templates
                .lock()
                .map_err(|_| Status::internal("scene template cache unavailable"))?;
            let mut composed = simulation_asset::compose_packages(
                &cache,
                &instruments,
                staging.path(),
                &world_id,
                &mut templates_guard,
            )
            .map_err(|error| Status::failed_precondition(error.to_string()))?;
            composed.scene_revision = revision;
            Ok::<_, Status>(composed)
        })
        .await
        .map_err(|_| Status::internal("scene composition task failed"))?
    }

    pub(crate) async fn finish_starting(
        &self,
        mut starting_guard: StartingGuard,
        config: SimulationConfig,
        scene: &pb::SceneArchive,
        shutdown_rx: &mut watch::Receiver<bool>,
        cancel_rx: &mut watch::Receiver<bool>,
        authority: Option<&Resource>,
    ) -> Result<pb::SimulationStatus, Status> {
        let started =
            race_start(self.driver.start(config), shutdown_rx, cancel_rx, authority).await;
        let running = match started {
            Ok(running) => running,
            Err(abort) => return Err(self.handle_start_abort(&mut starting_guard, scene, abort)),
        };
        if let Some(lease) = authority {
            if let Err(status) = lease.check_current() {
                running.shutdown().await;
                return Err(status);
            }
        }
        let mut engine_events = running.handle().subscribe_events();
        let devices = running.handle().list_devices().await;
        let device_count = devices.len() as u32;
        let (forward_tx, forward_rx) = oneshot::channel();
        let sender = self.events_tx.clone();
        let forwarder = tokio::spawn(async move {
            if forward_rx.await.is_err() {
                return;
            }
            loop {
                match engine_events.recv().await {
                    Ok(event) => {
                        let _ = sender.send(event_to_pb(&event));
                    }
                    Err(broadcast::error::RecvError::Lagged(dropped)) => {
                        let _ = sender.send(lagged_event(dropped));
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        });
        let target_generation = starting_guard.generation();
        let committed = {
            let mut guard = self.state.write().unwrap();
            if !matches!(
                &*guard,
                RuntimeState::Starting { generation, .. } if *generation == target_generation
            ) {
                Err(running)
            } else {
                *guard = RuntimeState::Running(ActiveRuntime {
                    running,
                    forwarder: AbortOnDrop(forwarder),
                    scene_id: scene.id.clone(),
                    scene_revision: scene.revision,
                    device_count,
                });
                let status = guard.to_status(scene);
                emit_simulation_status(&self.events_tx, status.clone());
                for device in &devices {
                    let _ = self.events_tx.send(pb::Event {
                        timestamp: Some(now_ts()),
                        kind: Some(pb::event::Kind::DeviceOnline(pb::DeviceOnlineEvent {
                            device: Some(device_to_pb(device)),
                        })),
                    });
                }
                emit_scene_changed(&self.events_tx, scene.revision);
                Ok(status)
            }
        };
        let status = match committed {
            Ok(status) => {
                starting_guard.disarm();
                status
            }
            Err(stale_running) => {
                drop(forward_tx);
                starting_guard.disarm();
                stale_running.shutdown().await;
                return Err(Status::cancelled("simulation start cancelled"));
            }
        };
        let _ = forward_tx.send(());
        Ok(status)
    }

    pub(crate) async fn stop_active(
        &self,
        active_scene: &pb::SceneArchive,
        lifecycle: OwnedMutexGuard<()>,
    ) -> Option<OwnedMutexGuard<()>> {
        let previous = {
            let mut guard = self.state.write().unwrap();
            match &*guard {
                RuntimeState::Stopped => return Some(lifecycle),
                RuntimeState::Starting { cancel_tx, .. } => {
                    let _ = cancel_tx.send(true);
                    *guard = RuntimeState::Stopped;
                    let status = guard.to_status(active_scene);
                    emit_simulation_status(&self.events_tx, status);
                    return Some(lifecycle);
                }
                RuntimeState::Error { .. } => {
                    *guard = RuntimeState::Stopped;
                    let status = guard.to_status(active_scene);
                    emit_simulation_status(&self.events_tx, status);
                    return Some(lifecycle);
                }
                RuntimeState::Running(_) => std::mem::replace(&mut *guard, RuntimeState::Stopped),
            }
        };
        let RuntimeState::Running(runtime) = previous else {
            return Some(lifecycle);
        };
        let events_tx = self.events_tx.clone();
        let active_scene_owned = active_scene.clone();
        let cleanup = tokio::spawn(async move {
            let revision = runtime.scene_revision;
            let device_ids: Vec<String> = runtime
                .running
                .handle()
                .list_devices()
                .await
                .into_iter()
                .map(|device| device.id)
                .collect();
            drop(runtime.forwarder);
            runtime.running.shutdown().await;
            for device_id in device_ids {
                let _ = events_tx.send(pb::Event {
                    timestamp: Some(now_ts()),
                    kind: Some(pb::event::Kind::DeviceOffline(pb::DeviceOfflineEvent {
                        device_id,
                    })),
                });
            }
            emit_simulation_status(
                &events_tx,
                RuntimeState::Stopped.to_status(&active_scene_owned),
            );
            emit_scene_changed(&events_tx, revision);
            lifecycle
        });
        cleanup.await.ok()
    }

    pub(crate) async fn list_filtered_devices(
        &self,
        filter: &pb::ListDevicesRequest,
    ) -> pb::ListDevicesResponse {
        let Some(handle) = self.active_handle() else {
            return pb::ListDevicesResponse {
                devices: Vec::new(),
                workers: Vec::new(),
            };
        };
        pb::ListDevicesResponse {
            devices: filter_devices(handle.list_devices().await, filter),
            workers: Vec::new(),
        }
    }

    pub(crate) fn build_event_stream(&self, kinds: Vec<String>) -> SimulationEventStream {
        let mut receiver = self.events_tx.subscribe();
        let mut shutdown_rx = self.shutdown_rx.clone();
        let stream = async_stream::stream! {
            let stopped = wait_for_true(&mut shutdown_rx);
            tokio::pin!(stopped);
            loop {
                tokio::select! {
                    biased;
                    _ = &mut stopped => break,
                    message = receiver.recv() => match message {
                        Ok(event) => {
                            if !kinds.is_empty() && !event_kind_matches(&event, &kinds) {
                                continue;
                            }
                            yield Ok(event);
                        }
                        Err(broadcast::error::RecvError::Lagged(dropped)) => {
                            yield Ok(lagged_event(dropped));
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        };
        Box::pin(stream)
    }
}

pub(crate) async fn wait_for_true(rx: &mut watch::Receiver<bool>) {
    if *rx.borrow_and_update() {
        return;
    }
    while rx.changed().await.is_ok() {
        if *rx.borrow_and_update() {
            return;
        }
    }
    std::future::pending::<()>().await;
}

pub(crate) async fn race_start<T>(
    future: impl Future<Output = Result<T, Status>>,
    shutdown_rx: &mut watch::Receiver<bool>,
    cancel_rx: &mut watch::Receiver<bool>,
    authority: Option<&Resource>,
) -> Result<T, StartAbort> {
    tokio::select! {
        biased;
        _ = wait_for_true(shutdown_rx) => Err(StartAbort::ShuttingDown),
        _ = wait_for_true(cancel_rx) => Err(StartAbort::Cancelled),
        status = expires(authority) => Err(StartAbort::Unauthorized(status)),
        result = future => result.map_err(StartAbort::Failed),
    }
}

fn emit_simulation_status(events_tx: &broadcast::Sender<pb::Event>, status: pb::SimulationStatus) {
    let _ = events_tx.send(pb::Event {
        timestamp: Some(now_ts()),
        kind: Some(pb::event::Kind::SimulationStatus(
            pb::SimulationStatusEvent {
                status: Some(status),
            },
        )),
    });
}

fn emit_scene_changed(events_tx: &broadcast::Sender<pb::Event>, revision: u64) {
    let _ = events_tx.send(pb::Event {
        timestamp: Some(now_ts()),
        kind: Some(pb::event::Kind::SimulationSceneChanged(
            pb::SimulationSceneChangedEvent { revision },
        )),
    });
}

fn pb_to_asset_instrument(item: &pb::SceneInstrument) -> Result<SceneInstrument, Status> {
    let position = validate_vec3(item.position.as_ref(), "instrument position")?;
    let rotation = validate_vec3(item.rotation.as_ref(), "instrument rotation")?;
    Ok(SceneInstrument {
        id: item.id.clone(),
        asset: item.asset.clone(),
        version: item.version.clone(),
        position,
        rotation,
        parent: item.parent.clone(),
    })
}
