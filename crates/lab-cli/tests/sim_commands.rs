use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use osdl_core::config::OsdlConfig;
use osdl_proto::v1 as pb;
use osdl_server::{ListenConfig, ServeConfig, SimulationPlaneConfig};
use serde_json::json;
use tonic::transport::Endpoint;
use tonic::Request;

fn minimal_png() -> &'static [u8] {
    &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, b'I', b'D', b'A', b'T', 0x08, 0xd7, 0x63, 0xf8,
        0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00,
        0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
    ]
}

fn build_room_glb(extra_padding: usize) -> Vec<u8> {
    let bin_len = (44 + extra_padding).div_ceil(4) * 4;
    let mut bin = vec![0_u8; bin_len];
    bin[28..32].copy_from_slice(&[0x76, 0x2f, 0x31, 0x01]);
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
                        "id": "main-bench",
                        "center": [0.0, 0.86, -0.4],
                        "size": [2.4, 0.8],
                        "surfaceY": 0.86
                    }],
                    "floorY": 0.0,
                    "bounds": { "min": [-3.0, 0.0, -2.5], "max": [3.0, 2.8, 2.5] },
                    "exposureStops": 0.0,
                    "environmentBufferView": 2,
                    "topology": "enclosed",
                    "lightingMode": "baked-ibl",
                    "cutawayGroups": [
                        { "node": "wall_south", "normal": [0.0, 0.0, -1.0] }
                    ],
                    "cameraPresets": {
                        "overview": {
                            "position": [2.5, 2.0, 3.0],
                            "target": [0.0, 0.86, -0.4],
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

fn write_room_package(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join("LICENSE"), "CC-BY-4.0\n").unwrap();
    fs::write(dir.join("room.glb"), build_room_glb(300_000)).unwrap();
    fs::write(dir.join("thumb.png"), minimal_png()).unwrap();
    fs::write(
        dir.join("asset.yaml"),
        r#"apiVersion: assets.opensdl.org/v1alpha1
kind: VirtualAsset
metadata:
  name: synth-lab
  displayName: Synthesis Lab
  version: 1.2.0
  description: Local synthesis room package
  tags:
    - laboratory
    - synthesis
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
}

fn run_lab(args: &[&str]) -> std::process::Output {
    let mut command = Command::new(env!("CARGO_BIN_EXE_lab"));
    for key in ["OSDL_INSTANCE", "OSDL_ENDPOINT", "OSDL_AUTH_TOKEN"] {
        command.env_remove(key);
    }
    command.args(args).output().expect("run lab binary")
}

#[test]
fn sim_cli_help_and_argument_guards() {
    let help = run_lab(&["sim", "--help"]);
    assert!(help.status.success());
    let stdout = String::from_utf8(help.stdout).unwrap();
    for expected in [
        "status", "scenes", "room", "catalog", "start", "stop", "reset",
    ] {
        assert!(stdout.contains(expected), "missing {expected} in {stdout}");
    }

    let conflict = run_lab(&[
        "sim",
        "room",
        "import",
        ".",
        "--scene",
        "s1",
        "--create-scene",
        "New Scene",
    ]);
    assert!(!conflict.status.success());

    let select_without_scene = run_lab(&["sim", "room", "import", ".", "--select"]);
    assert!(!select_without_scene.status.success());
    assert!(String::from_utf8_lossy(&select_without_scene.stderr)
        .contains("--select requires either --scene"));
}

#[tokio::test]
async fn sim_cli_end_to_end_room_import_scenes_catalog_and_lifecycle() {
    let temp = tempfile::tempdir().unwrap();
    let data_dir = temp.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();
    let locks_dir = temp.path().join("locks");
    let package_dir = temp.path().join("synth-room");
    write_room_package(&package_dir);

    let closed_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed_port = closed_listener.local_addr().unwrap().port();
    drop(closed_listener);

    let mut engine = osdl_core::OsdlEngine::new(
        OsdlConfig {
            mqtt: None,
            data_dir: Some(data_dir.clone()),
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
            instance: "cli-sim-e2e".into(),
            listen: ListenConfig {
                socket_path: None,
                tcp_addr: Some("127.0.0.1:0".parse().unwrap()),
            },
            lock_dir: locks_dir.clone(),
            auth: osdl_server::auth::ListenerAuth::Bearer("cli-sim-token".into()),
            simulation_plane: Some(SimulationPlaneConfig {
                simulation_only: true,
                default_hub_origin: Some(format!("http://127.0.0.1:{closed_port}")),
                default_channel: None,
                initial_scene: None,
            }),
        },
    ));
    let addr = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if server_task.is_finished() {
                let outcome = (&mut server_task).await;
                panic!("server exited early: {outcome:?}");
            }
            if let Some(listen_addr) = osdl_server::lockfile::find(&locks_dir, "cli-sim-e2e")
                .and_then(|record| record.listen_addr)
            {
                break listen_addr;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let endpoint = format!("http://{addr}");
    let package_str = package_dir.to_string_lossy().into_owned();

    let endpoint_for_cli = endpoint.clone();
    let run_sim_json = move |sub_args: Vec<String>| -> serde_json::Value {
        let endpoint_ref = endpoint_for_cli.clone();
        let mut command = Command::new(env!("CARGO_BIN_EXE_lab"));
        for key in ["OSDL_INSTANCE", "OSDL_ENDPOINT", "OSDL_AUTH_TOKEN"] {
            command.env_remove(key);
        }
        command
            .arg("sim")
            .args([
                "--endpoint",
                &endpoint_ref,
                "--token",
                "cli-sim-token",
                "--json",
            ])
            .args(&sub_args);
        let output = command.output().expect("execute lab sim");
        assert!(
            output.status.success(),
            "lab sim {:?} failed:\nstdout: {}\nstderr: {}",
            sub_args,
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).expect("parse lab sim JSON output")
    };

    let status = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        move || run(vec!["status".into()])
    })
    .await
    .unwrap();
    assert_eq!(status["state"], "STOPPED");

    let imported = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let dir = package_str.clone();
        move || {
            run(vec![
                "room".into(),
                "import".into(),
                dir,
                "--create-scene".into(),
                "Synth Suite".into(),
                "--select".into(),
            ])
        }
    })
    .await
    .unwrap();
    let local_ref = imported["reference"].as_str().unwrap().to_owned();
    assert!(local_ref.starts_with("local/synth-lab:1.2.0@sha256:"));
    assert_eq!(imported["layout"]["topology"], "enclosed");
    let scene_id = imported["scene"]["id"].as_str().unwrap().to_owned();
    assert_eq!(imported["scene"]["name"], "Synth Suite");
    assert_eq!(imported["simulation"]["activeSceneId"], scene_id);

    let resolved = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let reference = local_ref.clone();
        move || run(vec!["room".into(), "resolve".into(), reference])
    })
    .await
    .unwrap();
    assert_eq!(resolved["roomRef"], local_ref);
    assert_eq!(resolved["layout"]["lightingMode"], "baked-ibl");

    let catalog = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        move || {
            run(vec![
                "catalog".into(),
                "--type".into(),
                "scene".into(),
                "--query".into(),
                "synth".into(),
                "--tag".into(),
                "laboratory".into(),
                "--limit".into(),
                "10".into(),
            ])
        }
    })
    .await
    .unwrap();
    assert_eq!(catalog["assets"].as_array().unwrap().len(), 1);
    assert_eq!(catalog["assets"][0]["namespace"], "local");
    assert_eq!(catalog["assets"][0]["reference"], local_ref);

    let updated = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let id = scene_id.clone();
        move || {
            run(vec![
                "scenes".into(),
                "update".into(),
                id,
                "--name".into(),
                "Synth Suite v2".into(),
                "--description".into(),
                "Updated via CLI".into(),
            ])
        }
    })
    .await
    .unwrap();
    assert_eq!(updated["scene"]["name"], "Synth Suite v2");
    assert_eq!(updated["scene"]["description"], "Updated via CLI");

    let fetched = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let id = scene_id.clone();
        move || run(vec!["scenes".into(), "get".into(), id])
    })
    .await
    .unwrap();
    assert_eq!(fetched["scene"]["name"], "Synth Suite v2");
    assert_eq!(fetched["roomLayout"]["topology"], "enclosed");

    let started = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let id = scene_id.clone();
        move || run(vec!["start".into(), "--scene".into(), id])
    })
    .await
    .unwrap();
    assert_eq!(started["state"], "RUNNING");

    let reset = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        move || run(vec!["reset".into()])
    })
    .await
    .unwrap();
    assert_eq!(reset["state"], "RUNNING");

    let stopped = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        move || run(vec!["stop".into()])
    })
    .await
    .unwrap();
    assert_eq!(stopped["state"], "STOPPED");

    let extra = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let reference = local_ref.clone();
        move || {
            run(vec![
                "scenes".into(),
                "create".into(),
                "--name".into(),
                "Temporary".into(),
                "--room".into(),
                reference,
            ])
        }
    })
    .await
    .unwrap();
    let extra_id = extra["scene"]["id"].as_str().unwrap().to_owned();

    let listed = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        move || run(vec!["scenes".into(), "list".into()])
    })
    .await
    .unwrap();
    assert!(listed["scenes"].as_array().unwrap().len() >= 3);

    let selected = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let id = extra_id.clone();
        move || run(vec!["scenes".into(), "select".into(), id])
    })
    .await
    .unwrap();
    assert_eq!(selected["activeSceneId"], extra_id);

    let _reselected = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let id = scene_id.clone();
        move || run(vec!["scenes".into(), "select".into(), id])
    })
    .await
    .unwrap();

    let deleted = tokio::task::spawn_blocking({
        let run = run_sim_json.clone();
        let id = extra_id.clone();
        move || run(vec!["scenes".into(), "delete".into(), id])
    })
    .await
    .unwrap();
    assert_eq!(deleted["deleted"], true);
    assert_eq!(deleted["sceneId"], extra_id);

    let channel = Endpoint::from_shared(endpoint)
        .unwrap()
        .connect()
        .await
        .unwrap();
    let mut osdl_client =
        pb::osdl_client::OsdlClient::with_interceptor(channel, |mut request: Request<()>| {
            request
                .metadata_mut()
                .insert("authorization", "Bearer cli-sim-token".parse().unwrap());
            Ok(request)
        });
    osdl_client.shutdown(pb::ShutdownRequest {}).await.unwrap();
    server_task.await.unwrap().unwrap();
    engine_task.await.unwrap();
}
