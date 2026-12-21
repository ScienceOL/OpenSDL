use std::fs;
use std::path::Path;

use opensdl_assets::{
    build_source_archive, materialize, pack_directory, thumbnail_media_type,
    validate_simulation_room_package, AssetCache, RoomLightingMode, RoomTopology,
    VirtualAssetManifest,
};
use serde_json::json;

const OPENEXR_MAGIC: [u8; 4] = [0x76, 0x2f, 0x31, 0x01];

fn minimal_png() -> &'static [u8] {
    &[
        0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, b'I', b'D', b'A', b'T', 0x08, 0xd7, 0x63, 0xf8,
        0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0x00, 0x00,
        0x00, 0x00, b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
    ]
}

fn build_room_glb() -> Vec<u8> {
    let mut bin = vec![0_u8; 44];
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
                        "id": "main-bench",
                        "center": [0.0, 0.86, -0.4],
                        "size": [2.4, 0.8],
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
                            "position": [2.8, 2.1, 3.2],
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

fn write_single_glb_room_package(dir: &Path, asset_type: &str, tags_yaml: &str) {
    fs::create_dir_all(dir).unwrap();
    fs::write(
        dir.join("asset.yaml"),
        format!(
            r#"apiVersion: assets.opensdl.org/v1alpha1
kind: VirtualAsset
metadata:
  name: wet-lab-v2
  displayName: Wet Lab v2
  version: 1.0.0
  description: Single-GLB laboratory room fixture.
  tags:
{tags_yaml}
  license:
    spdx: CC-BY-4.0
    file: LICENSE
spec:
  type: {asset_type}
  source:
    format: gltf
    root: preview.glb
  preview:
    model: preview.glb
    thumbnail: thumbnail.png
  capabilities:
    - visual
    - scene
"#
        ),
    )
    .unwrap();
    fs::write(dir.join("LICENSE"), "CC-BY-4.0\n").unwrap();
    fs::write(dir.join("preview.glb"), build_room_glb()).unwrap();
    fs::write(dir.join("thumbnail.png"), minimal_png()).unwrap();
}

#[test]
fn single_glb_scene_room_validates_packs_stores_and_materializes_identically() {
    let temp = tempfile::tempdir().unwrap();
    let package_dir = temp.path().join("room");
    write_single_glb_room_package(&package_dir, "scene", "    - laboratory\n    - wet-lab");

    let report = validate_simulation_room_package(&package_dir).expect("valid room package");
    assert_eq!(report.name, "wet-lab-v2");
    assert_eq!(report.layout.topology, RoomTopology::Enclosed);
    assert_eq!(report.layout.lighting_mode, RoomLightingMode::BakedIbl);
    assert_eq!(report.layout.benches[0].id, "main-bench");

    let packed_dir = temp.path().join("packed");
    let packed = pack_directory(&package_dir, &packed_dir).expect("pack single-GLB scene");

    let validated = VirtualAssetManifest::load(&package_dir).unwrap();
    let source_archive_bytes = build_source_archive(&validated).unwrap();
    let source_archive_path = temp.path().join("source.tar.zst");
    fs::write(&source_archive_path, source_archive_bytes).unwrap();
    let cache = AssetCache::open(temp.path().join("cache")).unwrap();
    let stored = cache
        .store_package_from_files(
            &validated.manifest,
            &source_archive_path,
            &validated.paths.preview_model,
            &validated.paths.thumbnail,
            thumbnail_media_type(&validated.paths.thumbnail).unwrap(),
            Some("local-room:"),
        )
        .expect("store package blobs directly");

    assert_eq!(stored.manifest_digest, packed.manifest_digest);
    assert_eq!(stored.layers, packed.layers);

    let materialized_dir = temp.path().join("materialized");
    let round_tripped = materialize(&cache, &stored.manifest_digest, &materialized_dir)
        .expect("materialize single-GLB scene");
    assert_eq!(round_tripped.manifest, validated.manifest);
}

#[test]
fn simulation_room_validator_rejects_wrong_type_and_wrong_case_tag() {
    let temp = tempfile::tempdir().unwrap();
    let wrong_tag_dir = temp.path().join("wrong-tag");
    write_single_glb_room_package(&wrong_tag_dir, "scene", "    - Laboratory");
    let issues = validate_simulation_room_package(&wrong_tag_dir)
        .expect_err("case-mismatched laboratory tag must fail");
    assert!(issues
        .iter()
        .any(|issue| issue.code == "missing_laboratory_tag"));

    let wrong_type_dir = temp.path().join("wrong-type");
    fs::create_dir_all(&wrong_type_dir).unwrap();
    write_single_glb_room_package(&wrong_type_dir, "prop", "    - laboratory");
    // Distinct source file so prop passes generic GLB check before room type check.
    fs::write(wrong_type_dir.join("source.usda"), b"#usda 1.0\n").unwrap();
    let manifest = fs::read_to_string(wrong_type_dir.join("asset.yaml"))
        .unwrap()
        .replace("format: gltf", "format: openusd")
        .replace("root: preview.glb", "root: source.usda");
    fs::write(wrong_type_dir.join("asset.yaml"), manifest).unwrap();

    let issues = validate_simulation_room_package(&wrong_type_dir)
        .expect_err("non-scene asset type must fail");
    assert!(issues
        .iter()
        .any(|issue| issue.code == "invalid_asset_type"));
}
