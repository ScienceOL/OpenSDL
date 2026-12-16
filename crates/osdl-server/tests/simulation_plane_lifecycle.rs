use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use opensdl_assets::{pack_directory, AssetCache};
use osdl_core::config::SimulationConfig;
use osdl_proto::v1 as pb;
use osdl_proto::v1::simulation_server::Simulation;
use osdl_server::authorization::Authorizer;
use osdl_server::simulation_plane::assets::DEFAULT_BUILTIN_ROOM_REF;
use osdl_server::simulation_plane::{
    InitialSceneSource, LocalKinematicDriver, RunningSimulation, SceneArchiveSeed,
    SimulationDriver, SimulationPlane, SimulationService,
};
use serde_json::json;
use tokio::sync::{watch, Notify};
use tokio_stream::StreamExt;
use tonic::{Code, Request, Status};

fn vec3(x: f64, y: f64, z: f64) -> Option<pb::Vec3> {
    Some(pb::Vec3 { x, y, z })
}

fn patch_request(
    scene_id: Option<String>,
    expected_revision: u64,
    patch: pb::ScenePatch,
) -> Request<pb::UpdateSceneRequest> {
    Request::new(pb::UpdateSceneRequest {
        scene_id,
        expected_revision,
        change: Some(pb::update_scene_request::Change::Patch(patch)),
    })
}

fn import_balance_package(root: &Path) -> (String, String) {
    let cache = AssetCache::open(root.join("assets")).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/instruments/analytical-balance/package");
    let layout = root.join("balance-layout");
    let packed = pack_directory(&source, &layout).unwrap();
    cache.import_layout(&layout).unwrap();
    let preview_digest = packed
        .layers
        .iter()
        .find(|layer| layer.media_type == opensdl_assets::PREVIEW_MEDIA_TYPE)
        .unwrap()
        .digest
        .clone();
    (packed.manifest_digest, preview_digest)
}

fn make_simulation_service(
    root: &Path,
    instance: &str,
) -> (SimulationService, Arc<SimulationPlane>) {
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::open(
            root,
            instance,
            "https://hub.test.liyanlabs.com",
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);
    (service, plane)
}

struct GatedDriver {
    entered: Arc<Notify>,
    release: Arc<Notify>,
    inner: LocalKinematicDriver,
}

#[async_trait]
impl SimulationDriver for GatedDriver {
    async fn start(&self, config: SimulationConfig) -> Result<RunningSimulation, Status> {
        self.entered.notify_waiters();
        self.release.notified().await;
        self.inner.start(config).await
    }
}

#[tokio::test]
async fn scene_archives_crud_clone_optimistic_conflict_restore_and_persistence() {
    let temp = tempfile::tempdir().unwrap();
    let (balance_manifest, balance_preview) = import_balance_package(temp.path());
    let asset_ref =
        format!("oci://hub.test.liyanlabs.com/opensdl/analytical-balance@{balance_manifest}");
    let (service, plane) = make_simulation_service(temp.path(), "crud-lab");

    let listed = service
        .list_scenes(Request::new(pb::ListScenesRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(listed.scenes.len(), 1);
    assert_eq!(listed.scenes[0].name, "Studio 516");
    assert_eq!(listed.scenes[0].room, DEFAULT_BUILTIN_ROOM_REF);
    assert_eq!(listed.active_scene_id, listed.scenes[0].id);
    let default_id = listed.active_scene_id.clone();

    assert_eq!(
        service
            .get_scene(Request::new(pb::GetSceneRequest {
                scene_id: Some(String::new()),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );
    assert_eq!(
        service
            .start_simulation(Request::new(pb::StartSimulationRequest {
                scene_id: Some(String::new()),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );
    assert_eq!(
        service
            .update_scene(Request::new(pb::UpdateSceneRequest {
                scene_id: Some(default_id.clone()),
                expected_revision: 1,
                change: None,
            }))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );
    assert_eq!(
        service
            .update_scene(patch_request(
                Some(default_id.clone()),
                1,
                pb::ScenePatch::default(),
            ))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );
    assert_eq!(
        service
            .update_scene(patch_request(
                Some(default_id.clone()),
                1,
                pb::ScenePatch {
                    instruments: Some(pb::SceneInstrumentList {
                        items: vec![pb::SceneInstrument {
                            id: "bad-ver".into(),
                            asset: asset_ref.clone(),
                            version: "   ".into(),
                            position: vec3(0.0, 0.0, 0.0),
                            rotation: vec3(0.0, 0.0, 0.0),
                            parent: None,
                        }],
                    }),
                    ..Default::default()
                },
            ))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );
    assert_eq!(
        service
            .delete_scene(Request::new(pb::DeleteSceneRequest {
                scene_id: default_id.clone(),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );

    let populated = service
        .update_scene(patch_request(
            Some(default_id.clone()),
            1,
            pb::ScenePatch {
                name: Some("Weighing Bench".into()),
                description: Some("Precision weighing layout".into()),
                room: None,
                instruments: Some(pb::SceneInstrumentList {
                    items: vec![pb::SceneInstrument {
                        id: "balance-a".into(),
                        asset: asset_ref,
                        version: String::new(),
                        position: vec3(0.2, 0.86, -0.3),
                        rotation: vec3(0.0, 0.0, 0.0),
                        parent: None,
                    }],
                }),
            },
        ))
        .await
        .unwrap()
        .into_inner();
    let scene_rev2 = populated.scene.unwrap();
    assert_eq!(scene_rev2.revision, 2);
    assert_eq!(scene_rev2.name, "Weighing Bench");
    assert_eq!(
        populated.previews.get(&balance_manifest),
        Some(&balance_preview)
    );
    assert!(populated
        .room_layout_json
        .as_deref()
        .unwrap()
        .contains("front"));

    let conflict = service
        .update_scene(patch_request(
            Some(default_id.clone()),
            1,
            pb::ScenePatch {
                name: Some("Stale".into()),
                ..Default::default()
            },
        ))
        .await
        .unwrap_err();
    assert_eq!(conflict.code(), Code::Aborted);

    let cloned = service
        .create_scene(Request::new(pb::CreateSceneRequest {
            name: "Weighing Clone".into(),
            description: "Cloned from Weighing Bench".into(),
            room: String::new(),
            clone_from_scene_id: Some(default_id.clone()),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(cloned.instruments.len(), 1);
    assert_eq!(cloned.instruments[0].id, "balance-a");
    assert_eq!(cloned.room, DEFAULT_BUILTIN_ROOM_REF);

    let restored = service
        .update_scene(Request::new(pb::UpdateSceneRequest {
            scene_id: Some(default_id.clone()),
            expected_revision: 2,
            change: Some(pb::update_scene_request::Change::RestoreRevision(1)),
        }))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    assert_eq!(restored.revision, 3);
    assert_eq!(restored.name, "Studio 516");
    assert!(restored.instruments.is_empty());

    service
        .select_scene(Request::new(pb::SelectSceneRequest {
            scene_id: cloned.id.clone(),
        }))
        .await
        .unwrap();
    service
        .delete_scene(Request::new(pb::DeleteSceneRequest {
            scene_id: default_id,
        }))
        .await
        .unwrap();

    plane.shutdown().await;
    drop(service);
    drop(plane);

    let (reopened, plane2) = make_simulation_service(temp.path(), "crud-lab");
    let persisted = reopened
        .list_scenes(Request::new(pb::ListScenesRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(persisted.scenes.len(), 1);
    assert_eq!(persisted.active_scene_id, cloned.id);
    assert_eq!(persisted.scenes[0].name, "Weighing Clone");
    plane2.shutdown().await;
}

#[tokio::test]
async fn strict_three_state_lifecycle_events_reset_and_empty_scene() {
    let temp = tempfile::tempdir().unwrap();
    let (balance_manifest, _) = import_balance_package(temp.path());
    let (service, plane) = make_simulation_service(temp.path(), "life-lab");
    let default_id = service
        .list_scenes(Request::new(pb::ListScenesRequest {}))
        .await
        .unwrap()
        .into_inner()
        .active_scene_id;

    let empty_started = service
        .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        empty_started.state,
        pb::simulation_status::State::Running as i32
    );
    assert_eq!(empty_started.device_count, 0);
    let empty_stopped = service
        .stop_simulation(Request::new(pb::StopSimulationRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        empty_stopped.state,
        pb::simulation_status::State::Stopped as i32
    );

    let second = service
        .create_scene(Request::new(pb::CreateSceneRequest {
            name: "Active Balance".into(),
            description: String::new(),
            room: String::new(),
            clone_from_scene_id: None,
        }))
        .await
        .unwrap()
        .into_inner();
    let updated = service
        .update_scene(patch_request(
            Some(second.id.clone()),
            1,
            pb::ScenePatch {
                instruments: Some(pb::SceneInstrumentList {
                    items: vec![pb::SceneInstrument {
                        id: "balance".into(),
                        asset: format!(
                            "oci://hub.test.liyanlabs.com/opensdl/analytical-balance@{balance_manifest}"
                        ),
                        version: String::new(),
                        position: vec3(0.0, 0.86, 0.0),
                        rotation: vec3(0.0, 0.0, 0.0),
                        parent: None,
                    }],
                }),
                ..Default::default()
            },
        ))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();

    let mut events = service
        .stream_simulation_events(Request::new(pb::StreamEventsRequest { kinds: vec![] }))
        .await
        .unwrap()
        .into_inner();

    let started = service
        .start_simulation(Request::new(pb::StartSimulationRequest {
            scene_id: Some(second.id.clone()),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(started.state, pb::simulation_status::State::Running as i32);
    assert_eq!(started.running_scene_id, second.id);
    assert_eq!(started.device_count, 1);

    let mut ordered_kinds = Vec::new();
    for _ in 0..4 {
        let event = tokio::time::timeout(Duration::from_secs(2), events.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        match event.kind {
            Some(pb::event::Kind::SimulationStatus(status_ev)) => {
                let state = status_ev.status.unwrap().state;
                ordered_kinds.push(format!("status:{state}"));
            }
            Some(pb::event::Kind::DeviceOnline(_)) => ordered_kinds.push("online".into()),
            Some(pb::event::Kind::SimulationSceneChanged(changed))
                if changed.revision == updated.revision =>
            {
                ordered_kinds.push("scene_changed".into());
            }
            other => {
                panic!("unexpected startup event before lifecycle sequence completed: {other:?}")
            }
        }
    }
    assert_eq!(
        ordered_kinds,
        vec![
            format!("status:{}", pb::simulation_status::State::Starting as i32),
            format!("status:{}", pb::simulation_status::State::Running as i32),
            "online".into(),
            "scene_changed".into(),
        ]
    );

    assert_eq!(
        service
            .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );
    assert_eq!(
        service
            .select_scene(Request::new(pb::SelectSceneRequest {
                scene_id: second.id.clone(),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );
    assert_eq!(
        service
            .delete_scene(Request::new(pb::DeleteSceneRequest {
                scene_id: second.id.clone(),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );
    service
        .delete_scene(Request::new(pb::DeleteSceneRequest {
            scene_id: default_id,
        }))
        .await
        .unwrap();
    assert_eq!(
        service
            .update_scene(patch_request(
                Some(second.id.clone()),
                updated.revision,
                pb::ScenePatch {
                    instruments: Some(pb::SceneInstrumentList { items: vec![] }),
                    ..Default::default()
                },
            ))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );

    let renamed = service
        .update_scene(patch_request(
            Some(second.id.clone()),
            updated.revision,
            pb::ScenePatch {
                name: Some("Renamed While Running".into()),
                ..Default::default()
            },
        ))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    assert_eq!(renamed.name, "Renamed While Running");

    let devices = service
        .list_simulation_devices(Request::new(pb::ListDevicesRequest::default()))
        .await
        .unwrap()
        .into_inner()
        .devices;
    assert_eq!(devices.len(), 1);
    let device_id = devices[0].id.clone();
    let fetched = service
        .get_simulation_device(Request::new(pb::GetDeviceRequest {
            device_id: device_id.clone(),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(fetched.id, device_id);

    let open_door = service
        .send_simulation_command(Request::new(pb::SendCommandRequest {
            command_id: String::new(),
            device_id: device_id.clone(),
            action: "set_door".into(),
            params: Some(osdl_server::convert::json_to_struct(&json!({
                "door": "left",
                "opening_m": 0.12
            }))),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        open_door.status,
        pb::command_result::Status::Succeeded as i32
    );
    let load_first = service
        .send_simulation_command(Request::new(pb::SendCommandRequest {
            command_id: String::new(),
            device_id: device_id.clone(),
            action: "load_sample".into(),
            params: Some(osdl_server::convert::json_to_struct(&json!({
                "sample_id": "mass_5g"
            }))),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        load_first.status,
        pb::command_result::Status::Succeeded as i32
    );
    let duplicate_load = service
        .send_simulation_command(Request::new(pb::SendCommandRequest {
            command_id: String::new(),
            device_id: device_id.clone(),
            action: "load_sample".into(),
            params: Some(osdl_server::convert::json_to_struct(&json!({
                "sample_id": "mass_5g"
            }))),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        duplicate_load.status,
        pb::command_result::Status::Failed as i32
    );

    let reset = service
        .reset_simulation(Request::new(pb::ResetSimulationRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(reset.state, pb::simulation_status::State::Running as i32);
    assert_eq!(reset.device_count, 1);
    let closed_after_reset = service
        .send_simulation_command(Request::new(pb::SendCommandRequest {
            command_id: String::new(),
            device_id: device_id.clone(),
            action: "load_sample".into(),
            params: Some(osdl_server::convert::json_to_struct(&json!({
                "sample_id": "mass_5g"
            }))),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        closed_after_reset.status,
        pb::command_result::Status::Failed as i32
    );
    let reopen_door = service
        .send_simulation_command(Request::new(pb::SendCommandRequest {
            command_id: String::new(),
            device_id: device_id.clone(),
            action: "set_door".into(),
            params: Some(osdl_server::convert::json_to_struct(&json!({
                "door": "left",
                "opening_m": 0.12
            }))),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        reopen_door.status,
        pb::command_result::Status::Succeeded as i32
    );
    let reload_after_reset = service
        .send_simulation_command(Request::new(pb::SendCommandRequest {
            command_id: String::new(),
            device_id: device_id.clone(),
            action: "load_sample".into(),
            params: Some(osdl_server::convert::json_to_struct(&json!({
                "sample_id": "mass_5g"
            }))),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        reload_after_reset.status,
        pb::command_result::Status::Succeeded as i32
    );

    service
        .stop_simulation(Request::new(pb::StopSimulationRequest {}))
        .await
        .unwrap();
    assert!(service
        .list_simulation_devices(Request::new(pb::ListDevicesRequest::default()))
        .await
        .unwrap()
        .into_inner()
        .devices
        .is_empty());
    assert_eq!(
        service
            .get_simulation_device(Request::new(pb::GetDeviceRequest {
                device_id: device_id.clone(),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::NotFound
    );
    assert_eq!(
        service
            .send_simulation_command(Request::new(pb::SendCommandRequest {
                command_id: String::new(),
                device_id,
                action: "tare".into(),
                params: None,
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );

    plane.shutdown().await;
}

#[tokio::test]
async fn start_simulation_cancellation_and_stop_preemption_do_not_wedge() {
    let temp = tempfile::tempdir().unwrap();
    let entered = Arc::new(Notify::new());
    let release = Arc::new(Notify::new());
    let driver = Arc::new(GatedDriver {
        entered: entered.clone(),
        release: release.clone(),
        inner: LocalKinematicDriver,
    });
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::with_driver(
            temp.path(),
            "cancel-lab",
            "https://hub.test.liyanlabs.com",
            driver,
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);
    let mut status_events = service
        .stream_simulation_events(Request::new(pb::StreamEventsRequest {
            kinds: vec!["simulation_status".into()],
        }))
        .await
        .unwrap()
        .into_inner();

    let entered_wait = entered.notified();
    tokio::pin!(entered_wait);
    entered_wait.as_mut().enable();
    let dropped_start = {
        let service_clone = service.clone();
        tokio::spawn(async move {
            service_clone
                .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
                .await
        })
    };
    tokio::time::timeout(Duration::from_secs(2), entered_wait)
        .await
        .unwrap();
    assert_eq!(
        plane.status().state,
        pb::simulation_status::State::Starting as i32
    );
    dropped_start.abort();
    let _ = dropped_start.await;
    assert_eq!(
        plane.status().state,
        pb::simulation_status::State::Stopped as i32
    );

    let first_ev = tokio::time::timeout(Duration::from_secs(2), status_events.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let second_ev = tokio::time::timeout(Duration::from_secs(2), status_events.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let states: Vec<i32> = [first_ev, second_ev]
        .into_iter()
        .map(|ev| match ev.kind {
            Some(pb::event::Kind::SimulationStatus(status_ev)) => status_ev.status.unwrap().state,
            other => panic!("expected simulation_status, got {other:?}"),
        })
        .collect();
    assert_eq!(
        states,
        vec![
            pb::simulation_status::State::Starting as i32,
            pb::simulation_status::State::Stopped as i32,
        ]
    );

    let entered_wait_two = entered.notified();
    tokio::pin!(entered_wait_two);
    entered_wait_two.as_mut().enable();
    let preempted_start = {
        let service_clone = service.clone();
        tokio::spawn(async move {
            service_clone
                .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
                .await
        })
    };
    tokio::time::timeout(Duration::from_secs(2), entered_wait_two)
        .await
        .unwrap();
    let stopped = service
        .stop_simulation(Request::new(pb::StopSimulationRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(stopped.state, pb::simulation_status::State::Stopped as i32);
    let start_error = tokio::time::timeout(Duration::from_secs(2), preempted_start)
        .await
        .unwrap()
        .unwrap()
        .unwrap_err();
    assert_eq!(start_error.code(), Code::Cancelled);

    let entered_wait_three = entered.notified();
    tokio::pin!(entered_wait_three);
    entered_wait_three.as_mut().enable();
    let recovered_start = {
        let service_clone = service.clone();
        tokio::spawn(async move {
            service_clone
                .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
                .await
        })
    };
    tokio::time::timeout(Duration::from_secs(2), entered_wait_three)
        .await
        .unwrap();
    release.notify_one();
    let running = tokio::time::timeout(Duration::from_secs(5), recovered_start)
        .await
        .unwrap()
        .unwrap()
        .unwrap()
        .into_inner();
    assert_eq!(running.state, pb::simulation_status::State::Running as i32);

    plane.shutdown().await;
}

#[tokio::test]
async fn seed_active_scene_is_atomic_and_idempotent() {
    let temp = tempfile::tempdir().unwrap();
    let (balance_manifest, _) = import_balance_package(temp.path());
    let (service, plane) = make_simulation_service(temp.path(), "seed-lab");
    let default_id = service
        .list_scenes(Request::new(pb::ListScenesRequest {}))
        .await
        .unwrap()
        .into_inner()
        .active_scene_id;

    let invalid_seed = SceneArchiveSeed {
        source: InitialSceneSource::Archive {
            name: "Broken".into(),
            description: String::new(),
            room: DEFAULT_BUILTIN_ROOM_REF.into(),
            instruments: vec![pb::SceneInstrument {
                id: "bad".into(),
                asset: "not-an-oci-ref".into(),
                version: String::new(),
                position: vec3(0.0, 0.0, 0.0),
                rotation: vec3(0.0, 0.0, 0.0),
                parent: None,
            }],
        },
        auto_start: false,
    };
    assert_eq!(
        plane.seed_and_start(invalid_seed).await.unwrap_err().code(),
        Code::InvalidArgument
    );
    let after_failed = service
        .list_scenes(Request::new(pb::ListScenesRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(after_failed.scenes.len(), 1);
    assert_eq!(after_failed.active_scene_id, default_id);

    let valid_seed = SceneArchiveSeed {
        source: InitialSceneSource::Archive {
            name: "CLI Scene".into(),
            description: "Seeded from CLI".into(),
            room: DEFAULT_BUILTIN_ROOM_REF.into(),
            instruments: vec![pb::SceneInstrument {
                id: "bal-1".into(),
                asset: format!(
                    "hub.test.liyanlabs.com/opensdl/analytical-balance@{balance_manifest}"
                ),
                version: String::new(),
                position: vec3(0.0, 0.86, 0.0),
                rotation: vec3(0.0, 0.0, 0.0),
                parent: None,
            }],
        },
        auto_start: false,
    };
    let first_status = plane.seed_and_start(valid_seed.clone()).await.unwrap();
    assert_eq!(first_status.scene_revision, 1);
    let second_status = plane.seed_and_start(valid_seed).await.unwrap();
    assert_eq!(second_status.active_scene_id, first_status.active_scene_id);
    assert_eq!(second_status.scene_revision, 1);
    assert_eq!(
        service
            .list_scenes(Request::new(pb::ListScenesRequest {}))
            .await
            .unwrap()
            .into_inner()
            .scenes
            .len(),
        2
    );

    let updated_seed = SceneArchiveSeed {
        source: InitialSceneSource::Archive {
            name: "CLI Scene Updated".into(),
            description: "Seeded from CLI".into(),
            room: DEFAULT_BUILTIN_ROOM_REF.into(),
            instruments: vec![],
        },
        auto_start: false,
    };
    let third_status = plane.seed_and_start(updated_seed).await.unwrap();
    assert_eq!(third_status.active_scene_id, first_status.active_scene_id);
    assert_eq!(third_status.scene_revision, 2);
    assert_eq!(
        service
            .list_scenes(Request::new(pb::ListScenesRequest {}))
            .await
            .unwrap()
            .into_inner()
            .scenes
            .len(),
        2
    );
    plane.shutdown().await;
}
