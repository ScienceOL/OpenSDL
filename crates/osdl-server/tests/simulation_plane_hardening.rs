use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use opensdl_assets::{pack_directory, AssetCache};
use osdl_core::config::SimulationConfig;
use osdl_proto::v1 as pb;
use osdl_proto::v1::simulation_server::Simulation;
use osdl_server::authorization::Authorizer;
use osdl_server::simulation_plane::{
    InitialSceneSource, LocalKinematicDriver, RunningSimulation, SceneArchiveSeed,
    SimulationDriver, SimulationPlane, SimulationService, DEFAULT_BUILTIN_ROOM_REF,
};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{watch, Notify};
use tokio_stream::StreamExt;
use tonic::{Code, Request, Status};

fn vec3(x: f64, y: f64, z: f64) -> Option<pb::Vec3> {
    Some(pb::Vec3 { x, y, z })
}

fn import_balance_package(root: &Path) -> String {
    let cache = AssetCache::open(root.join("assets")).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/instruments/analytical-balance/package");
    let layout = root.join("balance-layout");
    let packed = pack_directory(&source, &layout).unwrap();
    cache.import_layout(&layout).unwrap();
    packed.manifest_digest
}

struct PerCallGatedDriver {
    gates: Vec<(Arc<Notify>, Arc<Notify>)>,
    calls: AtomicUsize,
    inner: LocalKinematicDriver,
}

#[async_trait]
impl SimulationDriver for PerCallGatedDriver {
    async fn start(&self, config: SimulationConfig) -> Result<RunningSimulation, Status> {
        let index = self.calls.fetch_add(1, Ordering::SeqCst);
        if let Some((entered, release)) = self.gates.get(index) {
            let wait_release = release.notified();
            tokio::pin!(wait_release);
            wait_release.as_mut().enable();
            entered.notify_one();
            wait_release.await;
        }
        self.inner.start(config).await
    }
}

struct AlwaysFailDriver;

#[async_trait]
impl SimulationDriver for AlwaysFailDriver {
    async fn start(&self, _config: SimulationConfig) -> Result<RunningSimulation, Status> {
        Err(Status::failed_precondition("synthetic start failure"))
    }
}

#[tokio::test]
async fn cross_generation_start_cancel_does_not_cancel_next_generation() {
    let temp = tempfile::tempdir().unwrap();
    let entered_one = Arc::new(Notify::new());
    let release_one = Arc::new(Notify::new());
    let entered_two = Arc::new(Notify::new());
    let release_two = Arc::new(Notify::new());
    let driver = Arc::new(PerCallGatedDriver {
        gates: vec![
            (entered_one.clone(), release_one.clone()),
            (entered_two.clone(), release_two.clone()),
        ],
        calls: AtomicUsize::new(0),
        inner: LocalKinematicDriver,
    });
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::with_driver(
            temp.path(),
            "gen-fence-lab",
            "https://hub.test.liyanlabs.com",
            driver,
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);

    let wait_one = entered_one.notified();
    tokio::pin!(wait_one);
    wait_one.as_mut().enable();
    let first_start = {
        let service_clone = service.clone();
        tokio::spawn(async move {
            service_clone
                .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
                .await
        })
    };
    tokio::time::timeout(Duration::from_secs(2), wait_one)
        .await
        .unwrap();

    service
        .stop_simulation(Request::new(pb::StopSimulationRequest {}))
        .await
        .unwrap();
    let first_error = tokio::time::timeout(Duration::from_secs(2), first_start)
        .await
        .unwrap()
        .unwrap()
        .unwrap_err();
    assert_eq!(first_error.code(), Code::Cancelled);

    let wait_two = entered_two.notified();
    tokio::pin!(wait_two);
    wait_two.as_mut().enable();
    let second_start = {
        let service_clone = service.clone();
        tokio::spawn(async move {
            service_clone
                .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
                .await
        })
    };
    tokio::time::timeout(Duration::from_secs(2), wait_two)
        .await
        .unwrap();

    release_one.notify_one();
    tokio::task::yield_now().await;
    assert_eq!(
        plane.status().state,
        pb::simulation_status::State::Starting as i32
    );

    release_two.notify_one();
    let running = tokio::time::timeout(Duration::from_secs(5), second_start)
        .await
        .unwrap()
        .unwrap()
        .unwrap()
        .into_inner();
    assert_eq!(running.state, pb::simulation_status::State::Running as i32);

    plane.shutdown().await;
    let after_shutdown = service
        .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
        .await
        .unwrap_err();
    assert_eq!(after_shutdown.code(), Code::Unavailable);
}

#[tokio::test]
async fn filtered_simulation_event_stream_always_emits_lagged_and_closes_on_shutdown() {
    let temp = tempfile::tempdir().unwrap();
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::with_driver(
            temp.path(),
            "lagged-lab",
            "https://hub.test.liyanlabs.com",
            Arc::new(AlwaysFailDriver),
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);

    let mut filtered_stream = service
        .stream_simulation_events(Request::new(pb::StreamEventsRequest {
            kinds: vec!["device_online".into()],
        }))
        .await
        .unwrap()
        .into_inner();

    for _ in 0..160 {
        let _ = service
            .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
            .await;
    }

    let lagged = tokio::time::timeout(Duration::from_secs(2), filtered_stream.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    match lagged.kind {
        Some(pb::event::Kind::Lagged(info)) => assert!(info.dropped > 0),
        other => panic!("expected unconditional Lagged event, got {other:?}"),
    }

    plane.shutdown().await;
    let closed = tokio::time::timeout(Duration::from_secs(2), filtered_stream.next())
        .await
        .unwrap();
    assert!(closed.is_none());
}

#[tokio::test]
async fn oci_canonicalization_preserves_seed_idempotency_and_bounds_asset_ref() {
    let temp = tempfile::tempdir().unwrap();
    let balance_manifest = import_balance_package(temp.path());
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::open(
            temp.path(),
            "canon-lab",
            "https://hub.test.liyanlabs.com",
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);

    let bare_asset =
        format!("hub.test.liyanlabs.com/opensdl/analytical-balance@{balance_manifest}");
    let oci_asset = format!("oci://{bare_asset}");

    let first = plane
        .seed_and_start(SceneArchiveSeed {
            source: InitialSceneSource::Archive {
                name: "Canonical CLI".into(),
                description: String::new(),
                room: DEFAULT_BUILTIN_ROOM_REF.into(),
                instruments: vec![pb::SceneInstrument {
                    id: "bal".into(),
                    asset: oci_asset,
                    version: String::new(),
                    position: vec3(0.0, 0.86, 0.0),
                    rotation: vec3(0.0, 0.0, 0.0),
                    parent: None,
                }],
            },
            auto_start: false,
        })
        .await
        .unwrap();
    assert_eq!(first.scene_revision, 1);

    let view = service
        .get_scene(Request::new(pb::GetSceneRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner();
    let scene = view.scene.unwrap();
    assert_eq!(scene.instruments[0].asset, bare_asset);

    let second = plane
        .seed_and_start(SceneArchiveSeed {
            source: InitialSceneSource::Archive {
                name: "Canonical CLI".into(),
                description: String::new(),
                room: DEFAULT_BUILTIN_ROOM_REF.into(),
                instruments: vec![pb::SceneInstrument {
                    id: "bal".into(),
                    asset: bare_asset,
                    version: String::new(),
                    position: vec3(0.0, 0.86, 0.0),
                    rotation: vec3(0.0, 0.0, 0.0),
                    parent: None,
                }],
            },
            auto_start: false,
        })
        .await
        .unwrap();
    assert_eq!(second.active_scene_id, first.active_scene_id);
    assert_eq!(second.scene_revision, 1);

    let huge_repo = format!(
        "hub.test.liyanlabs.com/opensdl/{}@{balance_manifest}",
        "a".repeat(4100)
    );
    let oversized_err = service
        .update_scene(Request::new(pb::UpdateSceneRequest {
            scene_id: Some(scene.id),
            expected_revision: scene.revision,
            change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                instruments: Some(pb::SceneInstrumentList {
                    items: vec![pb::SceneInstrument {
                        id: "huge".into(),
                        asset: huge_repo,
                        version: String::new(),
                        position: vec3(0.0, 0.0, 0.0),
                        rotation: vec3(0.0, 0.0, 0.0),
                        parent: None,
                    }],
                }),
                ..Default::default()
            })),
        }))
        .await
        .unwrap_err();
    assert_eq!(oversized_err.code(), Code::InvalidArgument);
    plane.shutdown().await;
}

#[tokio::test]
async fn hub_catalog_rejects_invalid_segments_and_formats_all_and_scene_identically() {
    let temp = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let digest = format!("sha256:{}", "c".repeat(64));
    let mock_digest = digest.clone();
    let mock_server = tokio::spawn(async move {
        let mut buf = [0_u8; 2048];
        for index in 0..3 {
            let (mut socket, _) = listener.accept().await.unwrap();
            let _ = socket.read(&mut buf).await;
            let body = if index == 0 {
                serde_json::to_vec(&json!({
                    "items": [{
                        "namespace": "../escape",
                        "name": "room",
                        "version": "1.0.0",
                        "manifest_digest": mock_digest,
                        "pull_reference": format!("127.0.0.1:{}/opensdl/room:1.0.0@{mock_digest}", addr.port())
                    }]
                }))
                .unwrap()
            } else {
                serde_json::to_vec(&json!({
                    "items": [{
                        "namespace": "opensdl",
                        "name": "room",
                        "type": "scene",
                        "version": "1.0.0",
                        "manifest_digest": mock_digest,
                        "pull_reference": format!("oci://127.0.0.1:{}/opensdl/room:1.0.0@{mock_digest}", addr.port())
                    }]
                }))
                .unwrap()
            };
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(header.as_bytes()).await;
            let _ = socket.write_all(&body).await;
        }
    });

    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::open(
            temp.path(),
            "catalog-hardening",
            &format!("http://127.0.0.1:{}", addr.port()),
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);

    let invalid_err = service
        .search_hub_assets(Request::new(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            ..Default::default()
        }))
        .await
        .unwrap_err();
    assert_eq!(invalid_err.code(), Code::Unavailable);

    let scene_res = service
        .search_hub_assets(Request::new(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            ..Default::default()
        }))
        .await
        .unwrap()
        .into_inner();
    let all_res = service
        .search_hub_assets(Request::new(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::All as i32,
            ..Default::default()
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(scene_res.assets[0].reference, all_res.assets[0].reference);
    assert!(!scene_res.assets[0].reference.starts_with("oci://"));
    mock_server.await.unwrap();
    plane.shutdown().await;
}
