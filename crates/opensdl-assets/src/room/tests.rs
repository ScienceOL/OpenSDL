use serde_json::json;

use super::*;
use crate::glb::{BIN_CHUNK, GLB_MAGIC, JSON_CHUNK};

fn build_glb(document: Value, binary: &[u8]) -> Vec<u8> {
    let mut json_bytes = serde_json::to_vec(&document).expect("serialize JSON");
    while !json_bytes.len().is_multiple_of(4) {
        json_bytes.push(b' ');
    }
    let mut bin_bytes = binary.to_vec();
    while !bin_bytes.len().is_multiple_of(4) {
        bin_bytes.push(0);
    }
    let total_len = 12
        + 8
        + json_bytes.len()
        + if bin_bytes.is_empty() {
            0
        } else {
            8 + bin_bytes.len()
        };
    let mut bytes = Vec::with_capacity(total_len);
    bytes.extend_from_slice(&GLB_MAGIC.to_le_bytes());
    bytes.extend_from_slice(&2_u32.to_le_bytes());
    bytes.extend_from_slice(&(total_len as u32).to_le_bytes());
    bytes.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&JSON_CHUNK.to_le_bytes());
    bytes.extend_from_slice(&json_bytes);
    if !bin_bytes.is_empty() {
        bytes.extend_from_slice(&(bin_bytes.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&BIN_CHUNK.to_le_bytes());
        bytes.extend_from_slice(&bin_bytes);
    }
    bytes
}

#[test]
fn parses_v1_style_layout_with_v2_defaults() {
    let bytes = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [{
                            "id": "main",
                            "center": [0.0, 0.86, 0.0],
                            "size": [2.4, 0.8],
                            "surfaceY": 0.86
                        }],
                        "floorY": 0.0,
                        "bounds": { "min": [-3.0, 0.0, -2.0], "max": [3.0, 2.8, 2.0] }
                    }
                }
            }]
        }),
        &[],
    );

    let layout = parse_room_layout_from_glb_bytes(&bytes).expect("valid v1-style layout");
    assert_eq!(layout.benches.len(), 1);
    assert_eq!(layout.exposure_stops, 0.0);
    assert_eq!(layout.environment_buffer_view, -1);
    assert_eq!(layout.topology, RoomTopology::Cutaway);
    assert_eq!(layout.lighting_mode, RoomLightingMode::Studio);
    assert!(layout.cutaway_groups.is_empty());
    assert!(layout.camera_presets.is_empty());
}

#[test]
fn parses_full_v2_layout_with_exr_cutaway_and_camera_presets() {
    let mut exr_payload = vec![0_u8; 16];
    exr_payload[..4].copy_from_slice(&OPENEXR_MAGIC);
    let bytes = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "nodes": [0, 1],
                "extras": {
                    "laboratory": {
                        "benches": [
                            {
                                "id": "front",
                                "center": [0.0, 0.9, -0.5],
                                "size": [3.0, 0.75],
                                "surfaceY": 0.9
                            },
                            {
                                "id": "island",
                                "center": [0.0, 0.9, 1.2],
                                "size": [2.0, 0.9],
                                "surfaceY": 0.9
                            }
                        ],
                        "floorY": 0.0,
                        "bounds": { "min": [-4.0, 0.0, -3.0], "max": [4.0, 3.2, 3.0] },
                        "exposureStops": -1.5,
                        "environmentBufferView": 0,
                        "topology": "enclosed",
                        "lightingMode": "baked-ibl",
                        "cutawayGroups": [
                            { "node": "wall_south", "normal": [0.0, 0.0, -1.0] },
                            { "node": "wall_east", "normal": [-1.0, 0.0, 0.0] }
                        ],
                        "cameraPresets": {
                            "overview": {
                                "position": [3.5, 2.4, 3.8],
                                "target": [0.0, 0.9, 0.0],
                                "fov": 42.0
                            },
                            "bench": {
                                "position": [0.0, 1.6, 1.2],
                                "target": [0.0, 0.9, -0.5]
                            }
                        }
                    }
                }
            }],
            "nodes": [
                { "name": "wall_south" },
                { "name": "wall_east" }
            ],
            "buffers": [{ "byteLength": 16 }],
            "bufferViews": [{ "buffer": 0, "byteOffset": 0, "byteLength": 16 }]
        }),
        &exr_payload,
    );

    let layout = parse_room_layout_from_glb_bytes(&bytes).expect("valid v2 layout");
    assert_eq!(layout.topology, RoomTopology::Enclosed);
    assert_eq!(layout.lighting_mode, RoomLightingMode::BakedIbl);
    assert_eq!(layout.environment_buffer_view, 0);
    assert_eq!(layout.cutaway_groups.len(), 2);
    assert_eq!(layout.camera_presets["overview"].fov, Some(42.0));
    assert_eq!(layout.camera_presets["bench"].fov, None);

    let round_tripped: Value = serde_json::to_value(&layout).expect("serialize layout");
    assert_eq!(round_tripped["lightingMode"], "baked-ibl");
    assert_eq!(round_tripped["topology"], "enclosed");
    assert!(round_tripped["cameraPresets"]["bench"].get("fov").is_none());
}

#[test]
fn rejects_invalid_exr_magic_in_environment_buffer_view() {
    let bytes = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [{
                            "id": "main",
                            "center": [0.0, 0.86, 0.0],
                            "size": [2.0, 0.8],
                            "surfaceY": 0.86
                        }],
                        "floorY": 0.0,
                        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] },
                        "environmentBufferView": 0
                    }
                }
            }],
            "buffers": [{ "byteLength": 16 }],
            "bufferViews": [{ "buffer": 0, "byteOffset": 0, "byteLength": 16 }]
        }),
        b"not-an-openexr!!",
    );

    let error = parse_room_layout_from_glb_bytes(&bytes)
        .expect_err("bad EXR magic must fail")
        .to_string();
    assert!(error.contains("OpenEXR magic"), "{error}");
}

#[test]
fn rejects_unknown_cutaway_node_and_degenerate_normal() {
    let missing_node = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [{
                            "id": "main",
                            "center": [0.0, 0.86, 0.0],
                            "size": [2.0, 0.8],
                            "surfaceY": 0.86
                        }],
                        "floorY": 0.0,
                        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] },
                        "cutawayGroups": [{ "node": "missing_wall", "normal": [0.0, 0.0, 1.0] }]
                    }
                }
            }],
            "nodes": [{ "name": "wall_north" }]
        }),
        &[],
    );
    let error = parse_room_layout_from_glb_bytes(&missing_node)
        .expect_err("missing node must fail")
        .to_string();
    assert!(error.contains("missing_wall"), "{error}");

    let zero_normal = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [{
                            "id": "main",
                            "center": [0.0, 0.86, 0.0],
                            "size": [2.0, 0.8],
                            "surfaceY": 0.86
                        }],
                        "floorY": 0.0,
                        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] },
                        "cutawayGroups": [{ "node": "wall_north", "normal": [0.0, 0.0, 0.0] }]
                    }
                }
            }],
            "nodes": [{ "name": "wall_north" }]
        }),
        &[],
    );
    let error = parse_room_layout_from_glb_bytes(&zero_normal)
        .expect_err("zero normal must fail")
        .to_string();
    assert!(error.contains("squared length"), "{error}");
}

#[test]
fn rejects_invalid_camera_presets_benches_bounds_and_oversized_file() {
    let bad_fov = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [{
                            "id": "main",
                            "center": [0.0, 0.86, 0.0],
                            "size": [2.0, 0.8],
                            "surfaceY": 0.86
                        }],
                        "floorY": 0.0,
                        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] },
                        "cameraPresets": {
                            "wide": {
                                "position": [1.0, 2.0, 3.0],
                                "target": [0.0, 0.0, 0.0],
                                "fov": 120.0
                            }
                        }
                    }
                }
            }]
        }),
        &[],
    );
    assert!(parse_room_layout_from_glb_bytes(&bad_fov)
        .expect_err("fov == 120 must fail")
        .to_string()
        .contains("fov"));

    let same_target = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [{
                            "id": "main",
                            "center": [0.0, 0.86, 0.0],
                            "size": [2.0, 0.8],
                            "surfaceY": 0.86
                        }],
                        "floorY": 0.0,
                        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] },
                        "cameraPresets": {
                            "degenerate": {
                                "position": [1.0, 1.0, 1.0],
                                "target": [1.0, 1.0, 1.0]
                            }
                        }
                    }
                }
            }]
        }),
        &[],
    );
    assert!(parse_room_layout_from_glb_bytes(&same_target)
        .expect_err("zero distance preset must fail")
        .to_string()
        .contains("separated"));

    let duplicate_bench = build_glb(
        json!({
            "asset": { "version": "2.0" },
            "scene": 0,
            "scenes": [{
                "extras": {
                    "laboratory": {
                        "benches": [
                            { "id": "dup", "center": [0.0, 0.86, 0.0], "size": [2.0, 0.8], "surfaceY": 0.86 },
                            { "id": "dup", "center": [0.0, 0.86, 1.0], "size": [2.0, 0.8], "surfaceY": 0.86 }
                        ],
                        "floorY": 0.0,
                        "bounds": { "min": [-2.0, 0.0, -2.0], "max": [2.0, 2.5, 2.0] }
                    }
                }
            }]
        }),
        &[],
    );
    assert!(parse_room_layout_from_glb_bytes(&duplicate_bench)
        .expect_err("duplicate bench id must fail")
        .to_string()
        .contains("duplicate bench"));

    let dir = tempfile::tempdir().unwrap();
    let huge = dir.path().join("huge.glb");
    let file = File::create(&huge).unwrap();
    file.set_len(MAX_ROOM_PREVIEW_BYTES + 1).unwrap();
    let error = read_room_layout(&huge)
        .expect_err("> 32 MiB must fail")
        .to_string();
    assert!(error.contains("32 MiB"), "{error}");
}
