use std::{fs, path::Path, process::Command};

use serde_json::json;

fn minimal_png() -> &'static [u8] {
    &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, b'I', b'D', b'A', b'T', 0x08, 0xd7, 0x63, 0xf8,
        0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00,
        0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
    ]
}

fn build_v2_room_glb(valid_exr_magic: bool) -> Vec<u8> {
    let mut bin = vec![0_u8; 44];
    if valid_exr_magic {
        bin[28..32].copy_from_slice(&[0x76, 0x2f, 0x31, 0x01]);
    } else {
        bin[28..32].copy_from_slice(b"NOPE");
    }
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
                        "id": "bench-a",
                        "center": [0.0, 0.86, -0.4],
                        "size": [2.2, 0.8],
                        "surfaceY": 0.86
                    }],
                    "floorY": 0.0,
                    "bounds": { "min": [-3.0, 0.0, -2.5], "max": [3.0, 2.8, 2.5] },
                    "exposureStops": -0.5,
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
            { "byteLength": 44 },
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

fn write_room_package(dir: &Path, tags_yaml: &str, valid_exr_magic: bool) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join("LICENSE"), "CC-BY-4.0\n").unwrap();
    fs::write(dir.join("room.glb"), build_v2_room_glb(valid_exr_magic)).unwrap();
    fs::write(dir.join("thumb.png"), minimal_png()).unwrap();
    fs::write(
        dir.join("asset.yaml"),
        format!(
            r#"apiVersion: assets.opensdl.org/v1alpha1
kind: VirtualAsset
metadata:
  name: bio-room
  displayName: Bio Room
  version: 1.0.0
  description: Valid v2 simulation room fixture
  tags:
{tags_yaml}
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
"#
        ),
    )
    .unwrap();
}

#[test]
fn validate_json_reports_real_dynamic_execution() {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/instruments/analytical-balance/package");
    let output = Command::new(env!("CARGO_BIN_EXE_lab"))
        .args(["validate", "--json"])
        .arg(package)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["name"], "analytical-balance");
    assert_eq!(report["dynamic"]["engine"], "kinematic");
    assert_eq!(report["dynamic"]["actions_executed"], 7);
    assert!(report["dynamic"]["observations_checked"].as_u64().unwrap() >= 7);
}

#[test]
fn validate_simulation_room_target_emits_structured_json_for_pass_and_fail() {
    let temp = tempfile::tempdir().unwrap();
    let valid_dir = temp.path().join("valid-room");
    write_room_package(&valid_dir, "    - laboratory\n    - bio", true);

    let pass = Command::new(env!("CARGO_BIN_EXE_lab"))
        .args(["validate", "--target", "simulation-room", "--json"])
        .arg(&valid_dir)
        .output()
        .unwrap();
    assert!(
        pass.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&pass.stderr)
    );
    let pass_json: serde_json::Value = serde_json::from_slice(&pass.stdout).unwrap();
    assert_eq!(pass_json["valid"], true);
    assert_eq!(pass_json["target"], "simulation-room");
    assert_eq!(pass_json["report"]["name"], "bio-room");
    assert_eq!(pass_json["report"]["layout"]["topology"], "enclosed");
    assert_eq!(pass_json["report"]["layout"]["lightingMode"], "baked-ibl");
    assert_eq!(pass_json["issues"].as_array().unwrap().len(), 0);

    let invalid_dir = temp.path().join("invalid-room");
    write_room_package(&invalid_dir, "    - bio", false);
    let fail = Command::new(env!("CARGO_BIN_EXE_lab"))
        .args(["validate", "--target", "simulation-room", "--json"])
        .arg(&invalid_dir)
        .output()
        .unwrap();
    assert!(!fail.status.success());
    let fail_json: serde_json::Value = serde_json::from_slice(&fail.stdout).unwrap();
    assert_eq!(fail_json["valid"], false);
    assert_eq!(fail_json["target"], "simulation-room");
    assert!(fail_json["report"].is_null());
    let issues = fail_json["issues"].as_array().unwrap();
    assert!(
        issues.len() >= 2,
        "expected tag and room-layout issues, got: {issues:?}"
    );
}
