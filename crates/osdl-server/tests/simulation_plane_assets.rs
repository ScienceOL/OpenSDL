use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use opensdl_assets::{pack_directory, AssetCache};
use osdl_core::config::OsdlConfig;
use osdl_core::protocol::Device;
use osdl_core::transport::Transport;
use osdl_proto::v1 as pb;
use osdl_proto::v1::osdl_server::Osdl;
use osdl_proto::v1::simulation_server::Simulation;
use osdl_server::authorization::Authorizer;
use osdl_server::simulation_plane::assets::DEFAULT_BUILTIN_ROOM_REF;
use osdl_server::simulation_plane::{SimulationPlane, SimulationService};
use osdl_server::{ListenConfig, OsdlService, ServeConfig, ServerIdentity, SimulationPlaneConfig};
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::watch;
use tonic::transport::{Certificate, ClientTlsConfig, Endpoint, Identity};
use tonic::{Code, Request};

struct DummyTransport;

#[async_trait]
impl Transport for DummyTransport {
    fn transport_type(&self) -> &str {
        "serial"
    }

    fn description(&self) -> String {
        "dummy serial transport".to_owned()
    }

    async fn send(&self, _data: &[u8]) -> Result<(), String> {
        Ok(())
    }

    fn is_connected(&self) -> bool {
        true
    }
}

fn test_identity(instance: &str) -> ServerIdentity {
    ServerIdentity {
        instance: instance.to_owned(),
        version: "test".to_owned(),
        pid: 1,
        started_at: Default::default(),
        socket_path: None,
        listen_addr: None,
    }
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

fn build_glb_with_layout(layout: serde_json::Value, extra_binary_bytes: usize) -> Vec<u8> {
    let mut json_bytes = serde_json::to_vec(&json!({
        "asset": { "version": "2.0" },
        "scene": 0,
        "scenes": [{ "extras": { "laboratory": layout } }]
    }))
    .unwrap();
    while !json_bytes.len().is_multiple_of(4) {
        json_bytes.push(b' ');
    }
    let bin_len = extra_binary_bytes.div_ceil(4) * 4;
    let total_len = 12 + 8 + json_bytes.len() + if bin_len > 0 { 8 + bin_len } else { 0 };
    let mut glb = Vec::with_capacity(total_len);
    glb.extend_from_slice(b"glTF");
    glb.extend_from_slice(&2_u32.to_le_bytes());
    glb.extend_from_slice(&(total_len as u32).to_le_bytes());
    glb.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    glb.extend_from_slice(b"JSON");
    glb.extend_from_slice(&json_bytes);
    if bin_len > 0 {
        glb.extend_from_slice(&(bin_len as u32).to_le_bytes());
        glb.extend_from_slice(b"BIN\0");
        glb.resize(glb.len() + bin_len, 0x5A);
    }
    glb
}

fn cache_glb_manifest(root: &Path, glb_bytes: &[u8]) -> (String, String) {
    let blobs = root.join("assets/blobs/sha256");
    std::fs::create_dir_all(&blobs).unwrap();
    let preview_hash = format!("{:x}", Sha256::digest(glb_bytes));
    let preview_digest = format!("sha256:{preview_hash}");
    std::fs::write(blobs.join(&preview_hash), glb_bytes).unwrap();
    let manifest_bytes = serde_json::to_vec(&json!({
        "layers": [{
            "mediaType": "model/gltf-binary",
            "digest": preview_digest
        }]
    }))
    .unwrap();
    let manifest_hash = format!("{:x}", Sha256::digest(&manifest_bytes));
    let manifest_digest = format!("sha256:{manifest_hash}");
    std::fs::write(blobs.join(&manifest_hash), manifest_bytes).unwrap();
    (manifest_digest, preview_digest)
}

fn make_service(
    root: &Path,
    instance: &str,
    has_physical: bool,
) -> (
    OsdlService,
    SimulationService,
    Arc<SimulationPlane>,
    osdl_core::EngineHandle,
    tokio::task::JoinHandle<()>,
) {
    let mut engine = osdl_core::OsdlEngine::new(
        OsdlConfig {
            mqtt: None,
            data_dir: Some(root.to_path_buf()),
            simulation: None,
            ..Default::default()
        },
        vec![],
    );
    let handle = engine.handle();
    let task = tokio::spawn(async move { engine.run().await });
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let shutdown = Arc::new(shutdown_tx);
    let plane = Arc::new(
        SimulationPlane::open(
            root,
            instance,
            "https://hub.test.liyanlabs.com",
            shutdown.clone(),
        )
        .unwrap(),
    );
    let service = OsdlService::new(handle.clone(), test_identity(instance))
        .with_authorizer(Authorizer::ProtectedLocal)
        .with_physical(has_physical)
        .with_simulation_plane(plane.clone());
    let simulation = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);
    (service, simulation, plane, handle, task)
}

#[tokio::test]
async fn dual_plane_isolation_for_physical_plus_simulation_and_simulation_only() {
    let temp_dual = tempfile::tempdir().unwrap();
    let balance_manifest = import_balance_package(temp_dual.path());
    let (dual_service, dual_sim, dual_plane, dual_handle, dual_task) =
        make_service(temp_dual.path(), "dual-lab", true);

    dual_handle
        .register_transport("serial:0".into(), Arc::new(DummyTransport))
        .await;
    dual_handle
        .register_device(Device {
            id: "phys:balance-1".into(),
            device_type: "physical.balance".into(),
            adapter: "unilabos".into(),
            transport_id: "serial:0".into(),
            role: Some("balance".into()),
            description: "Physical balance".into(),
            online: true,
            actions: vec![],
            properties: Default::default(),
            properties_timestamp_ms: 0,
            model: None,
        })
        .await
        .unwrap();
    let scene = dual_sim
        .get_scene(Request::new(pb::GetSceneRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    dual_sim
        .update_scene(Request::new(pb::UpdateSceneRequest {
            scene_id: Some(scene.id),
            expected_revision: scene.revision,
            change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                instruments: Some(pb::SceneInstrumentList {
                    items: vec![pb::SceneInstrument {
                        id: "sim-bal".into(),
                        asset: format!(
                            "hub.test.liyanlabs.com/opensdl/analytical-balance@{balance_manifest}"
                        ),
                        version: "1.2.0".into(),
                        position: Some(pb::Vec3::default()),
                        rotation: Some(pb::Vec3::default()),
                        parent: None,
                    }],
                }),
                ..Default::default()
            })),
        }))
        .await
        .unwrap();
    dual_sim
        .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
        .await
        .unwrap();

    let dual_status = dual_service
        .status(Request::new(pb::StatusRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        dual_status.capabilities,
        Some(pb::LabCapabilities {
            has_physical: true,
            has_simulation: true,
        })
    );
    let phys_devices = dual_service
        .list_devices(Request::new(pb::ListDevicesRequest::default()))
        .await
        .unwrap()
        .into_inner()
        .devices;
    let sim_devices = dual_sim
        .list_simulation_devices(Request::new(pb::ListDevicesRequest::default()))
        .await
        .unwrap()
        .into_inner()
        .devices;
    assert_eq!(phys_devices.len(), 1);
    assert_eq!(phys_devices[0].id, "phys:balance-1");
    assert_eq!(sim_devices.len(), 1);
    assert_eq!(sim_devices[0].id, "sim:dual-lab:sim-bal");

    dual_sim
        .stop_simulation(Request::new(pb::StopSimulationRequest {}))
        .await
        .unwrap();
    assert_eq!(dual_handle.list_devices().await.len(), 1);
    dual_plane.shutdown().await;
    dual_handle.request_stop();
    dual_task.await.unwrap();

    let temp_sim_only = tempfile::tempdir().unwrap();
    let (sim_service, _sim_only_rpc, sim_plane, sim_handle, sim_task) =
        make_service(temp_sim_only.path(), "sim-only", false);
    let status = sim_service
        .status(Request::new(pb::StatusRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        status.capabilities,
        Some(pb::LabCapabilities {
            has_physical: false,
            has_simulation: true,
        })
    );
    assert!(sim_service
        .list_nodes(Request::new(pb::ListNodesRequest {}))
        .await
        .unwrap()
        .into_inner()
        .nodes
        .is_empty());
    assert!(sim_service
        .list_devices(Request::new(pb::ListDevicesRequest::default()))
        .await
        .unwrap()
        .into_inner()
        .devices
        .is_empty());
    assert_eq!(
        sim_service
            .get_device(Request::new(pb::GetDeviceRequest {
                device_id: "any".into(),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::NotFound
    );
    let wait_started = Instant::now();
    assert_eq!(
        sim_service
            .wait_for_device(Request::new(pb::WaitForDeviceRequest {
                selector: Some(pb::wait_for_device_request::Selector::Role(
                    "balance".into(),
                )),
                timeout_ms: 5_000,
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );
    assert!(wait_started.elapsed() < Duration::from_secs(1));
    assert_eq!(
        sim_service
            .send_command(Request::new(pb::SendCommandRequest {
                command_id: String::new(),
                device_id: "any".into(),
                action: "ping".into(),
                params: None,
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );
    assert_eq!(
        sim_service
            .read_snapshot(Request::new(pb::ReadSnapshotRequest {
                path: "cam/frame.jpg".into(),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::FailedPrecondition
    );
    assert_eq!(
        sim_service
            .publish_media(Request::new(pb::PublishMediaRequest {
                source_id: "cam".into(),
                publish_url: "rtmps://relay.example:1935/live/cam".into(),
            }))
            .await
            .err()
            .unwrap()
            .code(),
        Code::FailedPrecondition
    );
    sim_plane.shutdown().await;
    sim_handle.request_stop();
    sim_task.await.unwrap();
}

#[tokio::test]
async fn hub_config_search_room_resolution_and_preview_chunking() {
    let temp = tempfile::tempdir().unwrap();
    let room_layout = json!({
        "benches": [{
            "id": "main",
            "center": [0, 0.86, 0],
            "size": [2.0, 0.8],
            "surfaceY": 0.86
        }],
        "floorY": 0,
        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] }
    });
    let expected_layout: opensdl_assets::RoomLayout =
        serde_json::from_value(room_layout.clone()).unwrap();
    let room_glb = build_glb_with_layout(room_layout.clone(), 300_000);
    let (room_manifest, room_preview) = cache_glb_manifest(temp.path(), &room_glb);
    let unreferenced_glb = build_glb_with_layout(room_layout.clone(), 64);
    let (unreferenced_manifest, unreferenced_preview) =
        cache_glb_manifest(temp.path(), &unreferenced_glb);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let mock_manifest = room_manifest.clone();
    let mock_preview = room_preview.clone();
    let mock_server = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut buf = [0_u8; 2048];
        let read = socket.read(&mut buf).await.unwrap();
        let request_line = String::from_utf8_lossy(&buf[..read]);
        if request_line.starts_with("GET /api/v1/assets") {
            let body = serde_json::to_vec(&json!({
                "items": [{
                    "preview": { "url": "/previews/room.glb", "digest": mock_preview },
                    "thumbnail_url": "/thumbnails/room.png",
                    "namespace": "opensdl",
                    "name": "clean-room",
                    "display_name": "Clean Room",
                    "description": "ISO-5 room",
                    "type": "scene",
                    "category": "laboratory",
                    "version": "1.0.0",
                    "manifest_digest": mock_manifest,
                    "pull_reference": format!(
                        "127.0.0.1:{}/opensdl/clean-room:1.0.0@{}",
                        addr.port(),
                        mock_manifest
                    ),
                    "tags": ["laboratory", "clean"]
                }],
                "next_cursor": "cursor-2"
            }))
            .unwrap();
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(header.as_bytes()).await;
            let _ = socket.write_all(&body).await;
        }
    });

    let (osdl_service, service, plane, handle, task) = make_service(temp.path(), "hub-lab", true);
    let initial_hub = service
        .get_hub_config(Request::new(pb::GetHubConfigRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(initial_hub.origin, "https://hub.test.liyanlabs.com");
    assert!(!initial_hub.customized);
    assert!(initial_hub.writable);

    assert_eq!(
        service
            .update_hub_config(Request::new(pb::UpdateHubConfigRequest {
                origin: Some("http://insecure.example.com".into()),
            }))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );

    let custom_origin = format!("http://127.0.0.1:{}", addr.port());
    let updated_hub = service
        .update_hub_config(Request::new(pb::UpdateHubConfigRequest {
            origin: Some(custom_origin.clone()),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(updated_hub.origin, custom_origin);
    assert!(updated_hub.customized);

    let room_ref = format!(
        "127.0.0.1:{}/opensdl/clean-room:1.0.0@{}",
        addr.port(),
        room_manifest
    );
    let catalog = service
        .search_hub_assets(Request::new(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            query: "clean".into(),
            cursor: String::new(),
            tag: String::new(),
            limit: 16,
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(catalog.assets.len(), 1);
    assert_eq!(catalog.next_cursor.as_deref(), Some("cursor-2"));
    assert_eq!(catalog.assets[0].namespace, "opensdl");
    assert_eq!(catalog.assets[0].name, "clean-room");
    assert_eq!(catalog.assets[0].display_name, "Clean Room");
    assert_eq!(catalog.assets[0].reference, room_ref);
    assert_eq!(catalog.assets[0].manifest_digest, room_manifest);
    assert_eq!(catalog.assets[0].preview_digest, room_preview);
    assert_eq!(
        catalog.assets[0].preview_url,
        format!("{custom_origin}/previews/room.glb")
    );
    assert_eq!(
        catalog.assets[0].thumbnail_url,
        format!("{custom_origin}/thumbnails/room.png")
    );
    assert_eq!(catalog.assets[0].tags, vec!["laboratory", "clean"]);
    mock_server.await.unwrap();

    let builtin = service
        .resolve_scene_room(Request::new(pb::ResolveSceneRoomRequest {
            room: DEFAULT_BUILTIN_ROOM_REF.into(),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(builtin.room_ref, DEFAULT_BUILTIN_ROOM_REF);
    assert!(builtin.layout_json.contains("front"));

    let resolved_oci = service
        .resolve_scene_room(Request::new(pb::ResolveSceneRoomRequest {
            room: room_ref.clone(),
        }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(resolved_oci.manifest_digest, room_manifest);
    assert_eq!(resolved_oci.preview_digest, room_preview);
    assert_eq!(
        serde_json::from_str::<opensdl_assets::RoomLayout>(&resolved_oci.layout_json).unwrap(),
        expected_layout
    );

    let active = service
        .get_scene(Request::new(pb::GetSceneRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    service
        .update_scene(Request::new(pb::UpdateSceneRequest {
            scene_id: Some(active.id),
            expected_revision: active.revision,
            change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                room: Some(room_ref),
                ..Default::default()
            })),
        }))
        .await
        .unwrap();

    assert_eq!(
        service
            .read_asset_preview(Request::new(pb::ReadAssetPreviewRequest {
                manifest_digest: unreferenced_manifest,
                preview_digest: unreferenced_preview,
                offset: 0,
                max_bytes: 1024,
            }))
            .await
            .unwrap_err()
            .code(),
        Code::PermissionDenied
    );

    let mut assembled = Vec::new();
    let mut offset = 0_u64;
    loop {
        let chunk = service
            .read_asset_preview(Request::new(pb::ReadAssetPreviewRequest {
                manifest_digest: room_manifest.clone(),
                preview_digest: room_preview.clone(),
                offset,
                max_bytes: 500_000,
            }))
            .await
            .unwrap()
            .into_inner();
        assert!(chunk.data.len() <= 262_144);
        assembled.extend_from_slice(&chunk.data);
        offset = chunk.next_offset;
        if chunk.eof {
            assert_eq!(chunk.total_size, room_glb.len() as u64);
            break;
        }
    }
    assert_eq!(assembled, room_glb);

    plane.shutdown().await;
    drop(osdl_service);
    drop(service);
    drop(plane);
    handle.request_stop();
    task.await.unwrap();

    let (_osdl2, reopened, plane2, handle2, task2) = make_service(temp.path(), "hub-lab", true);
    let persisted_hub = reopened
        .get_hub_config(Request::new(pb::GetHubConfigRequest {}))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(persisted_hub.origin, custom_origin);
    assert!(persisted_hub.customized);

    let reset_hub = reopened
        .update_hub_config(Request::new(pb::UpdateHubConfigRequest { origin: None }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(reset_hub.origin, "https://hub.test.liyanlabs.com");
    assert!(!reset_hub.customized);

    plane2.shutdown().await;
    handle2.request_stop();
    task2.await.unwrap();
}

#[tokio::test]
async fn hub_ssrf_redirects_cross_origin_urls_and_registry_host_enforcement() {
    let temp = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let valid_digest = format!("sha256:{}", "a".repeat(64));
    let mock_digest = valid_digest.clone();
    let mock_server = tokio::spawn(async move {
        let (mut first, _) = listener.accept().await.unwrap();
        let mut buf = [0_u8; 2048];
        let _ = first.read(&mut buf).await;
        let redirect = "HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/latest\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = first.write_all(redirect.as_bytes()).await;

        let (mut second, _) = listener.accept().await.unwrap();
        let _ = second.read(&mut buf).await;
        let body = serde_json::to_vec(&json!({
            "items": [{
                "preview": { "url": "https://evil.example.com/room.glb" },
                "namespace": "opensdl",
                "name": "evil-room",
                "version": "1.0.0",
                "manifest_digest": mock_digest,
                "pull_reference": format!(
                    "127.0.0.1:{}/opensdl/evil-room:1.0.0@{}",
                    addr.port(),
                    mock_digest
                )
            }]
        }))
        .unwrap();
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = second.write_all(header.as_bytes()).await;
        let _ = second.write_all(&body).await;
    });

    let (_osdl, service, plane, handle, task) = make_service(temp.path(), "ssrf-lab", true);
    let custom_origin = format!("http://127.0.0.1:{}", addr.port());
    service
        .update_hub_config(Request::new(pb::UpdateHubConfigRequest {
            origin: Some(custom_origin),
        }))
        .await
        .unwrap();

    let redirect_err = service
        .search_hub_assets(Request::new(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            ..Default::default()
        }))
        .await
        .unwrap_err();
    assert_eq!(redirect_err.code(), Code::Unavailable);

    let cross_origin_err = service
        .search_hub_assets(Request::new(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            ..Default::default()
        }))
        .await
        .unwrap_err();
    assert_eq!(cross_origin_err.code(), Code::Unavailable);
    mock_server.await.unwrap();

    let foreign_room = format!("evil.example.com/opensdl/room:1.0.0@{valid_digest}");
    assert_eq!(
        service
            .resolve_scene_room(Request::new(pb::ResolveSceneRoomRequest {
                room: foreign_room,
            }))
            .await
            .unwrap_err()
            .code(),
        Code::PermissionDenied
    );

    let active = service
        .get_scene(Request::new(pb::GetSceneRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    service
        .update_scene(Request::new(pb::UpdateSceneRequest {
            scene_id: Some(active.id),
            expected_revision: active.revision,
            change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                instruments: Some(pb::SceneInstrumentList {
                    items: vec![pb::SceneInstrument {
                        id: "foreign".into(),
                        asset: format!("evil.example.com/opensdl/balance@{valid_digest}"),
                        version: String::new(),
                        position: Some(pb::Vec3::default()),
                        rotation: Some(pb::Vec3::default()),
                        parent: None,
                    }],
                }),
                ..Default::default()
            })),
        }))
        .await
        .unwrap();
    assert_eq!(
        service
            .start_simulation(Request::new(pb::StartSimulationRequest { scene_id: None }))
            .await
            .unwrap_err()
            .code(),
        Code::PermissionDenied
    );

    plane.shutdown().await;
    handle.request_stop();
    task.await.unwrap();
}

fn make_test_mtls_bundle() -> (Certificate, Identity, Identity) {
    use rcgen::{
        BasicConstraints, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, Issuer, KeyPair,
    };

    let ca_key = KeyPair::generate().unwrap();
    let mut ca_params = CertificateParams::default();
    ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    ca_params
        .distinguished_name
        .push(DnType::CommonName, "test-ca");
    let ca_cert = ca_params.self_signed(&ca_key).unwrap();
    let issuer = Issuer::new(ca_params, ca_key);

    let server_key = KeyPair::generate().unwrap();
    let mut server_params =
        CertificateParams::new(vec!["localhost".into(), "127.0.0.1".into()]).unwrap();
    server_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let server_cert = server_params.signed_by(&server_key, &issuer).unwrap();

    let client_key = KeyPair::generate().unwrap();
    let mut client_params = CertificateParams::default();
    client_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ClientAuth];
    let client_cert = client_params.signed_by(&client_key, &issuer).unwrap();

    (
        Certificate::from_pem(ca_cert.pem()),
        Identity::from_pem(server_cert.pem(), server_key.serialize_pem()),
        Identity::from_pem(client_cert.pem(), client_key.serialize_pem()),
    )
}

#[tokio::test]
async fn simulation_service_served_on_standalone_listener_and_absent_on_cluster_worker() {
    let temp = tempfile::tempdir().unwrap();
    let locks = temp.path().join("locks");
    let mut engine = osdl_core::OsdlEngine::new(
        OsdlConfig {
            mqtt: None,
            data_dir: Some(temp.path().to_path_buf()),
            simulation: None,
            ..Default::default()
        },
        vec![],
    );
    let handle = engine.handle();
    let engine_task = tokio::spawn(async move { engine.run().await });
    let server_task = tokio::spawn(osdl_server::serve(
        handle.clone(),
        ServeConfig {
            instance: "standalone-sim".into(),
            listen: ListenConfig {
                socket_path: None,
                tcp_addr: Some("127.0.0.1:0".parse().unwrap()),
            },
            lock_dir: locks.clone(),
            auth: osdl_server::auth::ListenerAuth::Bearer("sim-token".into()),
            simulation_plane: Some(SimulationPlaneConfig {
                simulation_only: false,
                default_hub_origin: Some("https://hub.test.liyanlabs.com".into()),
                default_channel: None,
                initial_scene: None,
            }),
        },
    ));
    let addr = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if let Some(listen_addr) = osdl_server::lockfile::find(&locks, "standalone-sim")
                .and_then(|record| record.listen_addr)
            {
                break listen_addr;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let channel = Endpoint::from_shared(format!("http://{addr}"))
        .unwrap()
        .connect()
        .await
        .unwrap();
    let mut osdl_client = pb::osdl_client::OsdlClient::with_interceptor(
        channel.clone(),
        |mut request: Request<()>| {
            request
                .metadata_mut()
                .insert("authorization", "Bearer sim-token".parse().unwrap());
            Ok(request)
        },
    );
    let mut sim_client = pb::simulation_client::SimulationClient::with_interceptor(
        channel,
        |mut request: Request<()>| {
            request
                .metadata_mut()
                .insert("authorization", "Bearer sim-token".parse().unwrap());
            Ok(request)
        },
    );
    let status = osdl_client
        .status(pb::StatusRequest {})
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        status.capabilities,
        Some(pb::LabCapabilities {
            has_physical: true,
            has_simulation: true,
        })
    );
    let scenes = sim_client
        .list_scenes(pb::ListScenesRequest {})
        .await
        .unwrap()
        .into_inner();
    assert_eq!(scenes.scenes.len(), 1);
    osdl_client.shutdown(pb::ShutdownRequest {}).await.unwrap();
    server_task.await.unwrap().unwrap();
    engine_task.await.unwrap();

    let (ca, server_identity, client_identity) = make_test_mtls_bundle();
    let worker_listener = osdl_server::cluster::WorkerListener::bind(
        "worker-a".into(),
        "127.0.0.1:0".parse().unwrap(),
        server_identity,
        ca.clone(),
    )
    .await
    .unwrap();
    let worker_addr = worker_listener.local_addr();
    let mut worker_engine = osdl_core::OsdlEngine::new(
        OsdlConfig {
            mqtt: None,
            data_dir: Some(temp.path().to_path_buf()),
            simulation: None,
            ..Default::default()
        },
        vec![],
    );
    let worker_handle = worker_engine.handle();
    let worker_engine_task = tokio::spawn(async move { worker_engine.run().await });
    let worker_server_task = tokio::spawn(worker_listener.serve(worker_handle.clone()));

    let tls = ClientTlsConfig::new()
        .domain_name("localhost")
        .ca_certificate(ca)
        .identity(client_identity);
    let worker_channel = Endpoint::from_shared(format!("https://{worker_addr}"))
        .unwrap()
        .tls_config(tls)
        .unwrap()
        .connect()
        .await
        .unwrap();
    let mut worker_osdl = pb::osdl_client::OsdlClient::new(worker_channel.clone());
    let worker_status = worker_osdl
        .status(pb::StatusRequest {})
        .await
        .unwrap()
        .into_inner();
    assert_eq!(
        worker_status.capabilities,
        Some(pb::LabCapabilities {
            has_physical: true,
            has_simulation: false,
        })
    );
    let mut worker_sim = pb::simulation_client::SimulationClient::new(worker_channel);
    assert_eq!(
        worker_sim
            .list_scenes(pb::ListScenesRequest {})
            .await
            .unwrap_err()
            .code(),
        Code::Unimplemented
    );
    worker_handle.request_stop();
    worker_server_task.await.unwrap().unwrap();
    worker_engine_task.await.unwrap();
}
