//! Canonical OpenSDL v2 laboratory room layout contract and package validator.

use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[cfg(test)]
mod tests;

use crate::manifest::{AssetError, AssetType, VirtualAssetManifest};

/// Maximum portable preview GLB size for simulation laboratory rooms (32 MiB).
pub const MAX_ROOM_PREVIEW_BYTES: u64 = 32 * 1024 * 1024;
/// Maximum JSON chunk size inside a laboratory room GLB (4 MiB).
pub const MAX_ROOM_GLB_JSON_BYTES: usize = 4 * 1024 * 1024;

const OPENEXR_MAGIC: [u8; 4] = [0x76, 0x2f, 0x31, 0x01];

fn default_env_buffer_view() -> i64 {
    -1
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomLayout {
    pub benches: Vec<BenchDescriptor>,
    pub floor_y: f64,
    pub bounds: RoomBounds,
    #[serde(default)]
    pub exposure_stops: f64,
    #[serde(default = "default_env_buffer_view")]
    pub environment_buffer_view: i64,
    #[serde(default)]
    pub topology: RoomTopology,
    #[serde(default)]
    pub lighting_mode: RoomLightingMode,
    #[serde(default)]
    pub cutaway_groups: Vec<CutawayGroup>,
    #[serde(default)]
    pub camera_presets: BTreeMap<String, CameraPreset>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BenchDescriptor {
    pub id: String,
    pub center: [f64; 3],
    pub size: [f64; 2],
    pub surface_y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomBounds {
    pub min: [f64; 3],
    pub max: [f64; 3],
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RoomTopology {
    #[default]
    Cutaway,
    Enclosed,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RoomLightingMode {
    #[default]
    Studio,
    BakedIbl,
    SceneLights,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CutawayGroup {
    pub node: String,
    pub normal: [f64; 3],
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CameraPreset {
    pub position: [f64; 3],
    pub target: [f64; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fov: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomValidationIssue {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomValidationReport {
    pub name: String,
    pub display_name: String,
    pub version: String,
    pub asset_type: AssetType,
    pub tags: Vec<String>,
    pub preview_model: String,
    pub preview_bytes: u64,
    pub preview_budget_bytes: u64,
    pub layout: RoomLayout,
}

/// Reads and validates the canonical v2 `RoomLayout` from a laboratory room GLB file.
pub fn read_room_layout(glb_path: &Path) -> Result<RoomLayout, AssetError> {
    let file = File::open(glb_path).map_err(|source| AssetError::read(glb_path, source))?;
    let reported_len = file
        .metadata()
        .map_err(|source| AssetError::read(glb_path, source))?
        .len();
    if reported_len > MAX_ROOM_PREVIEW_BYTES {
        return Err(AssetError::invalid(format!(
            "room preview GLB {} is {reported_len} bytes, exceeding the 32 MiB ({MAX_ROOM_PREVIEW_BYTES} bytes) budget",
            glb_path.display()
        )));
    }
    let mut bytes = Vec::with_capacity(reported_len as usize);
    file.take(MAX_ROOM_PREVIEW_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|source| AssetError::read(glb_path, source))?;
    if bytes.len() as u64 > MAX_ROOM_PREVIEW_BYTES {
        return Err(AssetError::invalid(format!(
            "room preview GLB {} exceeds the 32 MiB ({MAX_ROOM_PREVIEW_BYTES} bytes) budget",
            glb_path.display()
        )));
    }
    parse_room_layout_from_glb_bytes(&bytes)
}

/// Parses and validates the canonical v2 `RoomLayout` from in-memory GLB bytes.
pub fn parse_room_layout_from_glb_bytes(bytes: &[u8]) -> Result<RoomLayout, AssetError> {
    if bytes.len() as u64 > MAX_ROOM_PREVIEW_BYTES {
        return Err(AssetError::invalid(format!(
            "room preview GLB exceeds the 32 MiB ({MAX_ROOM_PREVIEW_BYTES} bytes) budget"
        )));
    }
    let (gltf, binary) =
        crate::glb::parse_container_with_json_limit(bytes, MAX_ROOM_GLB_JSON_BYTES)
            .map_err(|error| AssetError::invalid(error.to_string()))?;
    let scene_index = match gltf.get("scene") {
        None => 0_usize,
        Some(value) => value
            .as_u64()
            .and_then(|raw| usize::try_from(raw).ok())
            .ok_or_else(|| {
                AssetError::invalid("glTF default scene index must be a non-negative integer")
            })?,
    };
    let scenes = gltf
        .get("scenes")
        .and_then(Value::as_array)
        .ok_or_else(|| AssetError::invalid("GLB is missing scenes array"))?;
    let scene = scenes
        .get(scene_index)
        .and_then(Value::as_object)
        .ok_or_else(|| {
            AssetError::invalid(format!(
                "GLB default scene index {scene_index} is outside scenes (0..{})",
                scenes.len()
            ))
        })?;
    let laboratory = scene
        .get("extras")
        .and_then(Value::as_object)
        .and_then(|extras| extras.get("laboratory"))
        .ok_or_else(|| {
            AssetError::invalid("GLB scene is missing extras.laboratory layout metadata")
        })?;
    if !laboratory.is_object() {
        return Err(AssetError::invalid(
            "GLB scene extras.laboratory must be a JSON object",
        ));
    }
    let layout: RoomLayout = serde_json::from_value(laboratory.clone()).map_err(|error| {
        AssetError::invalid(format!("invalid extras.laboratory layout: {error}"))
    })?;
    validate_room_layout(&layout, &gltf, binary)?;
    Ok(layout)
}

/// Validates a complete portable OpenSDL package directory against the
/// simulation laboratory room contract.
pub fn validate_simulation_room_package(
    root: &Path,
) -> Result<RoomValidationReport, Vec<RoomValidationIssue>> {
    let asset = match VirtualAssetManifest::load(root) {
        Ok(asset) => asset,
        Err(error) => {
            return Err(vec![RoomValidationIssue {
                code: "invalid_asset".to_owned(),
                message: error.to_string(),
            }]);
        }
    };

    let mut issues = Vec::new();
    if asset.manifest.spec.asset_type != AssetType::Scene {
        issues.push(RoomValidationIssue {
            code: "invalid_asset_type".to_owned(),
            message: format!(
                "simulation room requires spec.type == scene, got {:?}",
                asset.manifest.spec.asset_type
            ),
        });
    }
    if !asset
        .manifest
        .metadata
        .tags
        .iter()
        .any(|tag| tag == "laboratory")
    {
        issues.push(RoomValidationIssue {
            code: "missing_laboratory_tag".to_owned(),
            message: "simulation room requires case-exact \"laboratory\" in metadata.tags"
                .to_owned(),
        });
    }

    let preview_bytes = match fs::metadata(&asset.paths.preview_model) {
        Ok(metadata) => metadata.len(),
        Err(error) => {
            issues.push(RoomValidationIssue {
                code: "preview_unreadable".to_owned(),
                message: format!(
                    "failed to inspect preview model {}: {error}",
                    asset.paths.preview_model.display()
                ),
            });
            return Err(issues);
        }
    };

    let mut layout_opt = None;
    if preview_bytes > MAX_ROOM_PREVIEW_BYTES {
        issues.push(RoomValidationIssue {
            code: "preview_exceeds_budget".to_owned(),
            message: format!(
                "preview model {} is {preview_bytes} bytes, exceeding the 32 MiB ({MAX_ROOM_PREVIEW_BYTES} bytes) budget",
                asset.manifest.spec.preview.model
            ),
        });
    } else {
        match read_room_layout(&asset.paths.preview_model) {
            Ok(layout) => layout_opt = Some(layout),
            Err(error) => issues.push(RoomValidationIssue {
                code: "invalid_room_layout".to_owned(),
                message: error.to_string(),
            }),
        }
    }

    if !issues.is_empty() {
        return Err(issues);
    }

    Ok(RoomValidationReport {
        name: asset.manifest.metadata.name,
        display_name: asset.manifest.metadata.display_name,
        version: asset.manifest.metadata.version,
        asset_type: asset.manifest.spec.asset_type,
        tags: asset.manifest.metadata.tags,
        preview_model: asset.manifest.spec.preview.model,
        preview_bytes,
        preview_budget_bytes: MAX_ROOM_PREVIEW_BYTES,
        layout: layout_opt.expect("layout present when validation succeeds"),
    })
}

fn validate_room_layout(
    layout: &RoomLayout,
    gltf: &Value,
    binary: Option<&[u8]>,
) -> Result<(), AssetError> {
    if layout.benches.is_empty() {
        return Err(AssetError::invalid(
            "laboratory layout must declare at least one bench",
        ));
    }
    let mut bench_ids = HashSet::with_capacity(layout.benches.len());
    for (index, bench) in layout.benches.iter().enumerate() {
        if bench.id.trim().is_empty() {
            return Err(AssetError::invalid(format!(
                "benches[{index}].id must not be empty"
            )));
        }
        if !bench_ids.insert(bench.id.as_str()) {
            return Err(AssetError::invalid(format!(
                "duplicate bench id {:?}",
                bench.id
            )));
        }
        if bench.center.iter().any(|coord| !coord.is_finite()) {
            return Err(AssetError::invalid(format!(
                "benches[{index}].center coordinates must be finite"
            )));
        }
        if bench.size.iter().any(|extent| !extent.is_finite())
            || bench.size[0] <= 0.0
            || bench.size[1] <= 0.0
        {
            return Err(AssetError::invalid(format!(
                "benches[{index}].size extents must be finite and positive"
            )));
        }
        if !bench.surface_y.is_finite() {
            return Err(AssetError::invalid(format!(
                "benches[{index}].surfaceY must be finite"
            )));
        }
    }

    if !layout.floor_y.is_finite() {
        return Err(AssetError::invalid("floorY must be finite"));
    }
    if !layout.exposure_stops.is_finite() {
        return Err(AssetError::invalid("exposureStops must be finite"));
    }
    for axis in 0..3 {
        let min_value = layout.bounds.min[axis];
        let max_value = layout.bounds.max[axis];
        if !min_value.is_finite() || !max_value.is_finite() || min_value >= max_value {
            return Err(AssetError::invalid(format!(
                "bounds.min[{axis}] ({min_value}) must be finite and strictly less than bounds.max[{axis}] ({max_value})"
            )));
        }
    }

    validate_environment_buffer_view(layout.environment_buffer_view, gltf, binary)?;
    validate_cutaway_groups(&layout.cutaway_groups, gltf)?;
    validate_camera_presets(&layout.camera_presets)?;
    Ok(())
}

fn validate_environment_buffer_view(
    environment_buffer_view: i64,
    gltf: &Value,
    binary: Option<&[u8]>,
) -> Result<(), AssetError> {
    if environment_buffer_view == -1 {
        return Ok(());
    }
    if environment_buffer_view < -1 {
        return Err(AssetError::invalid(format!(
            "environmentBufferView must be -1 or a valid bufferView index, got {environment_buffer_view}"
        )));
    }
    let view_index = usize::try_from(environment_buffer_view)
        .map_err(|_| AssetError::invalid("environmentBufferView index overflow"))?;
    let buffer_views = gltf
        .get("bufferViews")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            AssetError::invalid("environmentBufferView requires a glTF bufferViews array")
        })?;
    let view = buffer_views
        .get(view_index)
        .and_then(Value::as_object)
        .ok_or_else(|| {
            AssetError::invalid(format!(
                "environmentBufferView index {view_index} is outside bufferViews (0..{})",
                buffer_views.len()
            ))
        })?;
    let buffer_index = view.get("buffer").and_then(Value::as_u64).ok_or_else(|| {
        AssetError::invalid(format!(
            "environmentBufferView bufferViews[{view_index}].buffer must be a non-negative integer"
        ))
    })?;
    if buffer_index != 0 {
        return Err(AssetError::invalid(format!(
            "environmentBufferView bufferViews[{view_index}] must reference BIN-backed buffer 0"
        )));
    }
    if view
        .get("extensions")
        .and_then(Value::as_object)
        .is_some_and(|extensions| extensions.contains_key("EXT_meshopt_compression"))
    {
        return Err(AssetError::invalid(format!(
            "environmentBufferView bufferViews[{view_index}] must not use EXT_meshopt_compression"
        )));
    }
    let byte_offset = match view.get("byteOffset") {
        None => 0_usize,
        Some(value) => value
            .as_u64()
            .and_then(|raw| usize::try_from(raw).ok())
            .ok_or_else(|| {
                AssetError::invalid(format!(
                    "environmentBufferView bufferViews[{view_index}].byteOffset must be a non-negative integer"
                ))
            })?,
    };
    let byte_length = view
        .get("byteLength")
        .and_then(Value::as_u64)
        .and_then(|raw| usize::try_from(raw).ok())
        .ok_or_else(|| {
            AssetError::invalid(format!(
                "environmentBufferView bufferViews[{view_index}].byteLength must be a non-negative integer"
            ))
        })?;
    if byte_length < OPENEXR_MAGIC.len() {
        return Err(AssetError::invalid(format!(
            "environmentBufferView bufferViews[{view_index}] is shorter than OpenEXR magic"
        )));
    }
    let binary = binary
        .ok_or_else(|| AssetError::invalid("environmentBufferView requires a GLB BIN chunk"))?;
    let byte_end = byte_offset
        .checked_add(byte_length)
        .ok_or_else(|| AssetError::invalid("environmentBufferView byte range overflow"))?;
    if byte_end > binary.len() {
        return Err(AssetError::invalid(format!(
            "environmentBufferView bufferViews[{view_index}] range {byte_offset}..{byte_end} exceeds BIN chunk length {}",
            binary.len()
        )));
    }
    if bytes_prefix(binary, byte_offset) != Some(OPENEXR_MAGIC) {
        return Err(AssetError::invalid(format!(
            "environmentBufferView bufferViews[{view_index}] does not start with OpenEXR magic bytes"
        )));
    }
    Ok(())
}

fn bytes_prefix(slice: &[u8], offset: usize) -> Option<[u8; 4]> {
    slice.get(offset..offset + 4)?.try_into().ok()
}

fn validate_cutaway_groups(groups: &[CutawayGroup], gltf: &Value) -> Result<(), AssetError> {
    if groups.is_empty() {
        return Ok(());
    }
    let node_names: HashSet<&str> = gltf
        .get("nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|node| node.get("name").and_then(Value::as_str))
        .collect();
    for (index, group) in groups.iter().enumerate() {
        if group.node.trim().is_empty() {
            return Err(AssetError::invalid(format!(
                "cutawayGroups[{index}].node must not be empty"
            )));
        }
        if !node_names.contains(group.node.as_str()) {
            return Err(AssetError::invalid(format!(
                "cutawayGroups[{index}].node {:?} does not match any glTF node name",
                group.node
            )));
        }
        if group.normal.iter().any(|component| !component.is_finite()) {
            return Err(AssetError::invalid(format!(
                "cutawayGroups[{index}].normal components must be finite"
            )));
        }
        let squared_length = group.normal[0] * group.normal[0]
            + group.normal[1] * group.normal[1]
            + group.normal[2] * group.normal[2];
        if !squared_length.is_finite() || squared_length <= 1e-8 {
            return Err(AssetError::invalid(format!(
                "cutawayGroups[{index}].normal must have squared length > 1e-8"
            )));
        }
    }
    Ok(())
}

fn validate_camera_presets(presets: &BTreeMap<String, CameraPreset>) -> Result<(), AssetError> {
    for (preset_name, preset) in presets {
        if preset_name.trim().is_empty() {
            return Err(AssetError::invalid("cameraPresets key must not be empty"));
        }
        if preset.position.iter().any(|coord| !coord.is_finite())
            || preset.target.iter().any(|coord| !coord.is_finite())
        {
            return Err(AssetError::invalid(format!(
                "cameraPresets.{preset_name} position and target must be finite"
            )));
        }
        let delta_x = preset.position[0] - preset.target[0];
        let delta_y = preset.position[1] - preset.target[1];
        let delta_z = preset.position[2] - preset.target[2];
        let distance = (delta_x * delta_x + delta_y * delta_y + delta_z * delta_z).sqrt();
        if !distance.is_finite() || distance <= 1e-6 {
            return Err(AssetError::invalid(format!(
                "cameraPresets.{preset_name} position and target must be separated by > 1e-6 meters"
            )));
        }
        if let Some(fov) = preset.fov {
            if !fov.is_finite() || fov <= 5.0 || fov >= 120.0 {
                return Err(AssetError::invalid(format!(
                    "cameraPresets.{preset_name}.fov must be finite and within (5.0, 120.0)"
                )));
            }
        }
    }
    Ok(())
}
