use std::path::Path;
use std::time::Duration;

use osdl_core::config::OsdlConfig;
use osdl_proto::v1 as pb;
use osdl_server::{ListenConfig, ServeConfig, SimulationPlaneConfig};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tonic::transport::Endpoint;
use tonic::{Code, Request};

fn minimal_png_bytes() -> &'static [u8] {
    &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, b'I', b'D', b'A', b'T', 0x08, 0xd7, 0x63, 0xf8,
        0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00,
        0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
    ]
}

fn build_valid_v2_room_glb(extra_padding_bytes: usize) -> Vec<u8> {
    const OPENEXR_MAGIC: [u8; 4] = [0x76, 0x2f, 0x31, 0x01];
    let bin_len = (44 + extra_padding_bytes).div_ceil(4) * 4;
    let mut bin = vec![0_u8; bin_len];
    bin[28..32].copy_from_slice(&OPENEXR_MAGIC);
    let document = json!({
        "asset": { "version": "2.0" },
        "extensionsUsed": ["EXT_meshopt_compression", "EXT_texture_webp"],
        "extensionsRequired": ["EXT_meshopt_compression"],
        "scene": 0,
        "scenes": [{
            "nodes": [0],
            "extras": {
                "laboratory": {
                    "benches": [{
                        "id": "wet-bench",
                        "center": [0.0, 0.86, -0.5],
                        "size": [2.2, 0.8],
                        "surfaceY": 0.86
                    }],
                    "floorY": 0.0,
                    "bounds": { "min": [-3.0, 0.0, -2.5], "max": [3.0, 2.8, 2.5] },
                    "exposureStops": -0.25,
                    "environmentBufferView": 2,
                    "topology": "enclosed",
                    "lightingMode": "baked-ibl",
                    "cutawayGroups": [
                        { "node": "wall_south", "normal": [0.0, 0.0, -1.0] }
                    ],
                    "cameraPresets": {
                        "overview": {
                            "position": [2.6, 2.0, 3.0],
                            "target": [0.0, 0.86, -0.5],
                            "fov": 45.0
                        }
                    }
                }
            }
        }],
        "nodes": [{ "name": "wall_south", "mesh": 0 }],
        "buffers": [
            { "byteLength": bin_len },
            {
                "byteLength": 36,
                "extensions": { "EXT_meshopt_compression": { "fallback": true } }
            }
        ],
        "bufferViews": [
            {
                "buffer": 1,
                "byteOffset": 0,
                "byteLength": 36,
                "byteStride": 12,
                "extensions": {
                    "EXT_meshopt_compression": {
                        "buffer": 0,
                        "byteOffset": 0,
                        "byteLength": 16,
                        "byteStride": 12,
                        "count": 3,
                        "mode": "ATTRIBUTES",
                        "filter": "NONE"
                    }
                }
            },
            { "buffer": 0, "byteOffset": 16, "byteLength": 12 },
            { "buffer": 0, "byteOffset": 28, "byteLength": 16 }
        ],
        "accessors": [
            { "bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3" }
        ],
        "images": [{ "bufferView": 1, "mimeType": "image/webp" }],
        "textures": [{ "extensions": { "EXT_texture_webp": { "source": 0 } } }],
        "materials": [{ "pbrMetallicRoughness": { "baseColorTexture": { "index": 0 } } }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0, "TEXCOORD_0": 0 }, "material": 0 }] }]
    });
    let mut json_bytes = serde_json::to_vec(&document).unwrap();
    while !json_bytes.len().is_multiple_of(4) {
        json_bytes.push(b' ');
    }
    let total_len = 12 + 8 + json_bytes.len() + 8 + bin.len();
    let mut bytes = Vec::with_capacity(total_len);
    bytes.extend_from_slice(b"glTF");
    bytes.extend_from_slice(&2_u32.to_le_bytes());
    bytes.extend_from_slice(&(total_len as u32).to_le_bytes());
    bytes.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    bytes.extend_from_slice(b"JSON");
    bytes.extend_from_slice(&json_bytes);
    bytes.extend_from_slice(&(bin.len() as u32).to_le_bytes());
    bytes.extend_from_slice(b"BIN\0");
    bytes.extend_from_slice(&bin);
    bytes
}

fn build_import_chunks(
    config_json: Vec<u8>,
    preview_bytes: &[u8],
    thumbnail_bytes: &[u8],
    source_bytes: &[u8],
) -> Vec<pb::ImportLocalRoomChunk> {
    const CHUNK_SIZE: usize = 256 * 1024;
    let mut chunks = vec![pb::ImportLocalRoomChunk {
        payload: Some(pb::import_local_room_chunk::Payload::Header(
            pb::ImportLocalRoomHeader {
                config_json,
                thumbnail_media_type: "image/png".to_owned(),
                preview_size: preview_bytes.len() as u64,
                thumbnail_size: thumbnail_bytes.len() as u64,
                source_size: source_bytes.len() as u64,
            },
        )),
    }];
    for slice in preview_bytes.chunks(CHUNK_SIZE) {
        chunks.push(pb::ImportLocalRoomChunk {
            payload: Some(pb::import_local_room_chunk::Payload::PreviewGlb(
                slice.to_vec(),
            )),
        });
    }
    for slice in thumbnail_bytes.chunks(CHUNK_SIZE) {
        chunks.push(pb::ImportLocalRoomChunk {
            payload: Some(pb::import_local_room_chunk::Payload::Thumbnail(
                slice.to_vec(),
            )),
        });
    }
    for slice in source_bytes.chunks(CHUNK_SIZE) {
        chunks.push(pb::ImportLocalRoomChunk {
            payload: Some(pb::import_local_room_chunk::Payload::SourceArchive(
                slice.to_vec(),
            )),
        });
    }
    chunks
}

type BearerAuth = fn(Request<()>) -> Result<Request<()>, tonic::Status>;

fn attach_test_bearer(mut request: Request<()>) -> Result<Request<()>, tonic::Status> {
    request
        .metadata_mut()
        .insert("authorization", "Bearer sim-token".parse().unwrap());
    Ok(request)
}

async fn spawn_standalone_sim_server(
    data_dir: &Path,
    locks_dir: &Path,
    instance: &str,
    hub_origin: String,
) -> (
    pb::osdl_client::OsdlClient<
        tonic::service::interceptor::InterceptedService<tonic::transport::Channel, BearerAuth>,
    >,
    pb::simulation_client::SimulationClient<
        tonic::service::interceptor::InterceptedService<tonic::transport::Channel, BearerAuth>,
    >,
    tokio::task::JoinHandle<Result<(), osdl_server::ServeError>>,
    tokio::task::JoinHandle<()>,
) {
    let mut engine = osdl_core::OsdlEngine::new(
        OsdlConfig {
            mqtt: None,
            data_dir: Some(data_dir.to_path_buf()),
            simulation: None,
            ..Default::default()
        },
        vec![],
    );
    let handle = engine.handle();
    let engine_task = tokio::spawn(async move { engine.run().await });
    let mut server_task = tokio::spawn(osdl_server::serve(
        handle.clone(),
        ServeConfig {
            instance: instance.to_owned(),
            listen: ListenConfig {
                socket_path: None,
                tcp_addr: Some("127.0.0.1:0".parse().unwrap()),
            },
            lock_dir: locks_dir.to_path_buf(),
            auth: osdl_server::auth::ListenerAuth::Bearer("sim-token".into()),
            simulation_plane: Some(SimulationPlaneConfig {
                simulation_only: true,
                default_hub_origin: Some(hub_origin),
                default_channel: None,
                initial_scene: None,
            }),
        },
    ));
    let addr = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if server_task.is_finished() {
                let outcome = (&mut server_task).await;
                panic!("standalone server exited before writing lockfile: {outcome:?}");
            }
            if let Some(listen_addr) = osdl_server::lockfile::find(locks_dir, instance)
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
    (
        pb::osdl_client::OsdlClient::with_interceptor(
            channel.clone(),
            attach_test_bearer as BearerAuth,
        ),
        pb::simulation_client::SimulationClient::with_interceptor(
            channel,
            attach_test_bearer as BearerAuth,
        ),
        server_task,
        engine_task,
    )
}

#[tokio::test]
async fn import_local_room_streams_persists_resolves_previews_and_searches() {
    let temp = tempfile::tempdir().unwrap();
    let data_dir = temp.path().join("data");
    std::fs::create_dir_all(&data_dir).unwrap();
    let locks_dir = temp.path().join("locks");
    let package_dir = temp.path().join("room-package");
    std::fs::create_dir_all(&package_dir).unwrap();

    let preview_bytes = build_valid_v2_room_glb(320_000);
    std::fs::write(package_dir.join("room.glb"), &preview_bytes).unwrap();
    std::fs::write(package_dir.join("thumb.png"), minimal_png_bytes()).unwrap();
    std::fs::write(package_dir.join("LICENSE"), "CC-BY-4.0\n").unwrap();
    std::fs::write(
        package_dir.join("asset.yaml"),
        r#"apiVersion: assets.opensdl.org/v1alpha1
kind: VirtualAsset
metadata:
  name: wet-chem-suite
  displayName: Wet Chem Suite
  version: 2.0.0
  description: Enclosed wet chemistry laboratory room
  tags:
    - laboratory
    - chemistry
  license:
    spdx: CC-BY-4.0
    file: LICENSE
spec:
  type: scene
  source:
    format: gltf
    root: room.glb
  preview:
    model: room.glb
    thumbnail: thumb.png
  capabilities:
    - visual
    - scene
"#,
    )
    .unwrap();
    let validation = opensdl_assets::validate_simulation_room_package(&package_dir).unwrap();
    assert_eq!(validation.name, "wet-chem-suite");
    let validated = opensdl_assets::VirtualAssetManifest::load(&package_dir).unwrap();
    let config_json = serde_json::to_vec(&validated.manifest).unwrap();
    let source_archive = opensdl_assets::build_source_archive(&validated).unwrap();

    let closed_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed_port = closed_listener.local_addr().unwrap().port();
    drop(closed_listener);
    let offline_origin = format!("http://127.0.0.1:{closed_port}");

    let (mut osdl_client, mut sim_client, server_task, engine_task) =
        spawn_standalone_sim_server(&data_dir, &locks_dir, "local-room-sim", offline_origin).await;

    let mut bad_manifest = validated.manifest.clone();
    bad_manifest.metadata.tags = vec!["chemistry".to_owned()];
    let bad_chunks = build_import_chunks(
        serde_json::to_vec(&bad_manifest).unwrap(),
        &preview_bytes,
        minimal_png_bytes(),
        &source_archive,
    );
    assert_eq!(
        sim_client
            .import_local_room(tokio_stream::iter(bad_chunks))
            .await
            .unwrap_err()
            .code(),
        Code::InvalidArgument
    );

    let chunks = build_import_chunks(
        config_json,
        &preview_bytes,
        minimal_png_bytes(),
        &source_archive,
    );
    assert!(chunks.len() >= 4, "expected multi-chunk preview stream");
    let imported = sim_client
        .import_local_room(tokio_stream::iter(chunks))
        .await
        .unwrap()
        .into_inner();
    assert!(
        imported
            .reference
            .starts_with("local/wet-chem-suite:2.0.0@sha256:"),
        "unexpected ref: {}",
        imported.reference
    );
    assert_eq!(imported.display_name, "Wet Chem Suite");
    assert_eq!(imported.tags, vec!["laboratory", "chemistry"]);
    let imported_layout: opensdl_assets::RoomLayout =
        serde_json::from_str(&imported.layout_json).unwrap();
    assert_eq!(
        imported_layout.topology,
        opensdl_assets::RoomTopology::Enclosed
    );
    assert_eq!(
        imported_layout.lighting_mode,
        opensdl_assets::RoomLightingMode::BakedIbl
    );
    assert_eq!(imported_layout.environment_buffer_view, 2);

    let resolved = sim_client
        .resolve_scene_room(pb::ResolveSceneRoomRequest {
            room: imported.reference.clone(),
        })
        .await
        .unwrap()
        .into_inner();
    assert_eq!(resolved.room_ref, imported.reference);
    assert_eq!(resolved.manifest_digest, imported.manifest_digest);
    assert_eq!(resolved.preview_digest, imported.preview_digest);
    assert_eq!(resolved.layout_json, imported.layout_json);

    let mut assembled = Vec::new();
    let mut offset = 0_u64;
    loop {
        let chunk = sim_client
            .read_asset_preview(pb::ReadAssetPreviewRequest {
                manifest_digest: imported.manifest_digest.clone(),
                preview_digest: imported.preview_digest.clone(),
                offset,
                max_bytes: 262_144,
            })
            .await
            .unwrap()
            .into_inner();
        assembled.extend_from_slice(&chunk.data);
        offset = chunk.next_offset;
        if chunk.eof {
            break;
        }
    }
    assert_eq!(assembled, preview_bytes);

    let offline_catalog = sim_client
        .search_hub_assets(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            query: "wet".into(),
            cursor: String::new(),
            tag: "laboratory".into(),
            limit: 16,
        })
        .await
        .unwrap()
        .into_inner();
    assert_eq!(offline_catalog.assets.len(), 1);
    assert_eq!(offline_catalog.assets[0].namespace, "local");
    assert_eq!(offline_catalog.assets[0].reference, imported.reference);
    assert_eq!(
        offline_catalog.assets[0].manifest_digest,
        imported.manifest_digest
    );
    assert_eq!(
        offline_catalog.assets[0].preview_digest,
        imported.preview_digest
    );

    let scene = sim_client
        .create_scene(pb::CreateSceneRequest {
            name: "Local Suite Scene".into(),
            description: "Uses imported local room".into(),
            room: imported.reference.clone(),
            clone_from_scene_id: None,
        })
        .await
        .unwrap()
        .into_inner();
    assert_eq!(scene.room, imported.reference);

    osdl_client.shutdown(pb::ShutdownRequest {}).await.unwrap();
    server_task.await.unwrap().unwrap();
    engine_task.await.unwrap();

    let hub_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let hub_addr = hub_listener.local_addr().unwrap();
    let remote_digest = format!("sha256:{}", "b".repeat(64));
    let remote_preview = format!("sha256:{}", "c".repeat(64));
    let hub_server = tokio::spawn(async move {
        for _ in 0..2 {
            let (mut socket, _) = hub_listener.accept().await.unwrap();
            let mut buf = [0_u8; 2048];
            let _ = socket.read(&mut buf).await.unwrap();
            let body = serde_json::to_vec(&json!({
                "items": [{
                    "preview": { "url": "/previews/remote.glb", "digest": remote_preview },
                    "namespace": "opensdl",
                    "name": "remote-room",
                    "display_name": "Remote Room",
                    "description": "Remote hub scene",
                    "type": "scene",
                    "category": "laboratory",
                    "version": "1.0.0",
                    "manifest_digest": remote_digest,
                    "pull_reference": format!(
                        "127.0.0.1:{}/opensdl/remote-room:1.0.0@{}",
                        hub_addr.port(),
                        remote_digest
                    ),
                    "tags": ["laboratory"]
                }],
                "next_cursor": "page-2"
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

    let (mut osdl_client2, mut sim_client2, server_task2, engine_task2) =
        spawn_standalone_sim_server(
            &data_dir,
            &locks_dir,
            "local-room-sim",
            format!("http://127.0.0.1:{}", hub_addr.port()),
        )
        .await;

    let persisted = sim_client2
        .resolve_scene_room(pb::ResolveSceneRoomRequest {
            room: imported.reference.clone(),
        })
        .await
        .unwrap()
        .into_inner();
    assert_eq!(persisted.manifest_digest, imported.manifest_digest);
    assert_eq!(persisted.preview_digest, imported.preview_digest);

    let online_page1 = sim_client2
        .search_hub_assets(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            query: String::new(),
            cursor: String::new(),
            tag: String::new(),
            limit: 16,
        })
        .await
        .unwrap()
        .into_inner();
    assert_eq!(online_page1.assets.len(), 2);
    assert_eq!(online_page1.assets[0].namespace, "local");
    assert_eq!(online_page1.assets[0].reference, imported.reference);
    assert_eq!(online_page1.assets[1].namespace, "opensdl");

    let online_page2 = sim_client2
        .search_hub_assets(pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            query: String::new(),
            cursor: "page-2".into(),
            tag: String::new(),
            limit: 16,
        })
        .await
        .unwrap()
        .into_inner();
    assert_eq!(online_page2.assets.len(), 1);
    assert_eq!(online_page2.assets[0].namespace, "opensdl");
    hub_server.await.unwrap();

    osdl_client2.shutdown(pb::ShutdownRequest {}).await.unwrap();
    server_task2.await.unwrap().unwrap();
    engine_task2.await.unwrap();
}
