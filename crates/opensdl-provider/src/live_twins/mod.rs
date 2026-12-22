mod models;
mod telemetry;

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use models::{
    resolve_hub_model_hint, resolve_model_id_for_device, DeviceModelInput, HardwareModelId,
    HubModelHint,
};
use telemetry::{
    clamp_value, extract_device_telemetry, is_sopa_pipette_type, laiyu_axis_from_type,
    merge_telemetry, truncate_chars, DeviceTelemetryInput, LiveTwinTelemetry,
};

pub const LIVE_TWINS_INVENTORY_TIMEOUT: Duration = Duration::from_secs(5);
pub const MAX_INSPECTION_PAYLOAD_BYTES: usize = 480 * 1024;
const MAX_LIVE_TWINS: usize = 64;
const MAX_LIVE_DEVICE_IDS: usize = 64;
const MAX_DEVICE_ID_CHARS: usize = 512;
const MAX_LABEL_CHARS: usize = 256;
const MAX_DEVICE_TYPE_CHARS: usize = 256;
const STUDIO_516_MIN_WIDTH_M: f64 = 4.8;
const STUDIO_516_MIN_DEPTH_M: f64 = 1.35;
const STUDIO_516_MIN_CLEARANCE_M: f64 = 0.55;
const BENCH_EDGE_MARGIN_M: f64 = 0.14;
const COPLANAR_SURFACE_TOLERANCE_M: f64 = 0.02;

const STUDIO_516_WORKBENCH: BenchDescriptor = BenchDescriptor {
    center: [0.0, 0.86, -0.73],
    size: [5.35, 1.46],
    surface_y: 0.86,
};

const TRANSPORT_PREFIXES: &[&str] = &[
    "espnow", "dongle", "mqtt", "serial", "usb", "can", "modbus", "tcp", "rtsp", "onvif", "v4l2",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LiveTwinsStatus {
    Available,
    Disconnected,
    Unavailable,
    NotApplicable,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BenchDescriptor {
    pub center: [f64; 3],
    pub size: [f64; 2],
    pub surface_y: f64,
}

struct JsonByteCounter {
    bytes: usize,
}

impl Write for JsonByteCounter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.bytes = self.bytes.saturating_add(buf.len());
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn json_byte_len(value: &Value) -> usize {
    let mut counter = JsonByteCounter { bytes: 0 };
    if serde_json::to_writer(&mut counter, value).is_ok() {
        counter.bytes
    } else {
        usize::MAX
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LiveTwinEntry {
    id: String,
    label: String,
    source: &'static str,
    read_only: bool,
    hardware_model_id: &'static str,
    device_type: String,
    live_device_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    worker_id: Option<String>,
    position: [f64; 3],
    rotation: [f64; 3],
    online: bool,
    running: bool,
    telemetry: LiveTwinTelemetry,
    #[serde(skip_serializing_if = "Option::is_none")]
    hub_model_hint: Option<HubModelHint>,
}

#[derive(Deserialize)]
struct InventoryDevice {
    device_id: String,
    device_type: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    online: bool,
    #[serde(default)]
    last_status: Option<InventoryDeviceStatus>,
}

#[derive(Deserialize)]
struct InventoryDeviceStatus {
    #[serde(default)]
    properties: Value,
}

impl InventoryDevice {
    fn properties(&self) -> Option<&Map<String, Value>> {
        self.last_status
            .as_ref()
            .and_then(|status| status.properties.as_object())
    }

    fn telemetry_input(&self) -> DeviceTelemetryInput<'_> {
        DeviceTelemetryInput {
            device_type: &self.device_type,
            online: self.online,
            properties: self.properties(),
        }
    }

    fn model_input(&self) -> DeviceModelInput<'_> {
        DeviceModelInput {
            device_type: &self.device_type,
            description: &self.description,
            role: self.role.as_deref(),
            properties: self.properties(),
        }
    }
}

struct PlacedCandidate {
    id: String,
    label: String,
    hardware_model_id: HardwareModelId,
    device_type: String,
    live_device_ids: Vec<String>,
    worker_id: Option<String>,
    telemetry: LiveTwinTelemetry,
    hub_model_hint: Option<HubModelHint>,
    sort_key: String,
}

pub fn parse_benches_value(value: &Value) -> Option<Vec<BenchDescriptor>> {
    let entries = value.as_array()?;
    let mut parsed = Vec::with_capacity(entries.len());
    for entry in entries {
        let Some(object) = entry.as_object() else {
            continue;
        };
        let Some(center_items) = object.get("center").and_then(Value::as_array) else {
            continue;
        };
        let Some(size_items) = object.get("size").and_then(Value::as_array) else {
            continue;
        };
        if center_items.len() != 3 || size_items.len() != 2 {
            continue;
        }
        let (Some(center_x), Some(center_y), Some(center_z)) = (
            center_items[0].as_f64().filter(|num| num.is_finite()),
            center_items[1].as_f64().filter(|num| num.is_finite()),
            center_items[2].as_f64().filter(|num| num.is_finite()),
        ) else {
            continue;
        };
        let (Some(width), Some(depth)) = (
            size_items[0]
                .as_f64()
                .filter(|num| num.is_finite() && *num > 0.0),
            size_items[1]
                .as_f64()
                .filter(|num| num.is_finite() && *num > 0.0),
        ) else {
            continue;
        };
        let Some(surface_y) = object
            .get("surfaceY")
            .and_then(Value::as_f64)
            .filter(|num| num.is_finite())
        else {
            continue;
        };
        parsed.push(BenchDescriptor {
            center: [center_x, center_y, center_z],
            size: [width, depth],
            surface_y,
        });
    }
    (!parsed.is_empty()).then_some(parsed)
}

pub fn build_live_twins_from_inventory(
    inventory: &Value,
    benches: &[BenchDescriptor],
) -> Vec<LiveTwinEntry> {
    let Some(raw_devices) = inventory.get("devices").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut seen_device_ids = HashSet::new();
    let mut devices = Vec::with_capacity(raw_devices.len());
    for raw in raw_devices {
        let Ok(device) = serde_json::from_value::<InventoryDevice>(raw.clone()) else {
            continue;
        };
        if device.device_id.is_empty()
            || device.device_id.chars().count() > MAX_DEVICE_ID_CHARS
            || is_simulation_device_id(&device.device_id)
            || !seen_device_ids.insert(device.device_id.clone())
        {
            continue;
        }
        devices.push(device);
    }
    build_live_twins(&devices, benches)
}

pub fn project_live_twins_outcome(
    inventory_result: Option<Result<Result<Value, String>, tokio::time::error::Elapsed>>,
    room_layout: Option<&Value>,
) -> (LiveTwinsStatus, Vec<LiveTwinEntry>) {
    let Some(outcome) = inventory_result else {
        return (LiveTwinsStatus::NotApplicable, Vec::new());
    };
    let benches = room_layout
        .and_then(|layout| layout.get("benches"))
        .and_then(parse_benches_value)
        .unwrap_or_default();
    match outcome {
        Ok(Ok(inventory)) => (
            LiveTwinsStatus::Available,
            build_live_twins_from_inventory(&inventory, &benches),
        ),
        Ok(Err(message)) if message.contains("not connected") => {
            (LiveTwinsStatus::Disconnected, Vec::new())
        }
        Ok(Err(_)) | Err(_) => (LiveTwinsStatus::Unavailable, Vec::new()),
    }
}

pub fn bound_inspection_live_twins(
    payload: &mut Value,
    live_twins_status: LiveTwinsStatus,
    max_bytes: usize,
) {
    if json_byte_len(payload) <= max_bytes {
        return;
    }
    let Some(mut all_twins) = payload
        .get_mut("live_twins")
        .and_then(Value::as_array_mut)
        .map(std::mem::take)
    else {
        return;
    };
    if all_twins.is_empty() {
        return;
    }
    let base_bytes = json_byte_len(payload);
    let mut used_bytes = base_bytes;
    let mut kept_count = 0usize;
    for twin in &all_twins {
        let entry_bytes = json_byte_len(twin).saturating_add(usize::from(kept_count > 0));
        if used_bytes.saturating_add(entry_bytes) > max_bytes {
            break;
        }
        used_bytes = used_bytes.saturating_add(entry_bytes);
        kept_count += 1;
    }
    all_twins.truncate(kept_count);
    payload["live_twins"] = Value::Array(all_twins);
    if kept_count == 0 {
        payload["live_twins_status"] = json!(LiveTwinsStatus::Unavailable);
    } else {
        payload["live_twins_status"] = json!(live_twins_status);
    }
}

fn extract_scope_prefix(device_id: &str) -> &str {
    let bytes = device_id.as_bytes();
    if bytes.len() >= 33
        && bytes[32] == b'~'
        && bytes[..32]
            .iter()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(byte))
    {
        &device_id[..33]
    } else {
        ""
    }
}

fn strip_scope_prefix(device_id: &str) -> &str {
    &device_id[extract_scope_prefix(device_id).len()..]
}

fn is_simulation_device_id(device_id: &str) -> bool {
    strip_scope_prefix(device_id).starts_with("sim:")
}

fn laboratory_short_id(device_id: &str) -> &str {
    let raw_id = strip_scope_prefix(device_id);
    raw_id
        .rsplit(':')
        .next()
        .filter(|segment| !segment.is_empty())
        .unwrap_or(raw_id)
}

fn extract_worker_id(device_id: &str, all_device_ids: &HashSet<&str>) -> Option<String> {
    let raw_id = strip_scope_prefix(device_id);
    let colon_index = raw_id.find(':')?;
    if colon_index == 0 {
        return None;
    }
    let prefix = &raw_id[..colon_index];
    if all_device_ids.contains(prefix)
        || TRANSPORT_PREFIXES
            .iter()
            .any(|transport| transport.eq_ignore_ascii_case(prefix))
    {
        return None;
    }
    Some(prefix.to_owned())
}

fn compare_natural_strings(left_text: &str, right_text: &str) -> Ordering {
    let left_bytes = left_text.as_bytes();
    let right_bytes = right_text.as_bytes();
    let mut left_index = 0usize;
    let mut right_index = 0usize;

    while left_index < left_bytes.len() && right_index < right_bytes.len() {
        if left_bytes[left_index].is_ascii_digit() && right_bytes[right_index].is_ascii_digit() {
            let left_start = left_index;
            while left_index < left_bytes.len() && left_bytes[left_index].is_ascii_digit() {
                left_index += 1;
            }
            let right_start = right_index;
            while right_index < right_bytes.len() && right_bytes[right_index].is_ascii_digit() {
                right_index += 1;
            }
            let left_trimmed = trim_leading_zeros(&left_bytes[left_start..left_index]);
            let right_trimmed = trim_leading_zeros(&right_bytes[right_start..right_index]);
            let numeric_order = left_trimmed
                .len()
                .cmp(&right_trimmed.len())
                .then_with(|| left_trimmed.cmp(right_trimmed));
            if numeric_order != Ordering::Equal {
                return numeric_order;
            }
        } else {
            let left_lower = left_bytes[left_index].to_ascii_lowercase();
            let right_lower = right_bytes[right_index].to_ascii_lowercase();
            let char_order = left_lower.cmp(&right_lower);
            if char_order != Ordering::Equal {
                return char_order;
            }
            left_index += 1;
            right_index += 1;
        }
    }

    (left_bytes.len() - left_index)
        .cmp(&(right_bytes.len() - right_index))
        .then_with(|| left_bytes.cmp(right_bytes))
}

fn trim_leading_zeros(digits: &[u8]) -> &[u8] {
    let first_nonzero = digits
        .iter()
        .position(|digit| *digit != b'0')
        .unwrap_or(digits.len());
    &digits[first_nonzero..]
}

fn extract_fusion_group_key(device: &InventoryDevice) -> Option<(String, String)> {
    if laiyu_axis_from_type(&device.device_type).is_none()
        && !is_sopa_pipette_type(&device.device_type)
    {
        return None;
    }
    let scope_prefix = extract_scope_prefix(&device.device_id);
    let raw_id = strip_scope_prefix(&device.device_id);
    let bus_prefix = raw_id
        .rsplit_once(':')
        .map(|(prefix, _)| prefix)
        .unwrap_or("");
    Some((scope_prefix.to_owned(), bus_prefix.to_owned()))
}

fn device_display_label(device: &InventoryDevice) -> String {
    let raw_label = device
        .description
        .lines()
        .next()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| laboratory_short_id(&device.device_id));
    truncate_chars(raw_label, MAX_LABEL_CHARS)
}

fn build_fused_laiyu_candidate(
    scope_prefix: &str,
    bus_prefix: &str,
    mut members: Vec<&InventoryDevice>,
    all_device_ids: &HashSet<&str>,
) -> PlacedCandidate {
    members.sort_by(|left_device, right_device| {
        compare_natural_strings(&left_device.device_id, &right_device.device_id)
    });
    let live_device_ids: Vec<String> = members
        .iter()
        .take(MAX_LIVE_DEVICE_IDS)
        .map(|member| member.device_id.clone())
        .collect();
    let first_member = members[0];
    let fused_id = if members.len() == 1 {
        first_member.device_id.clone()
    } else if !bus_prefix.is_empty() {
        truncate_chars(
            &format!("{scope_prefix}{bus_prefix}:laiyu-xyz-pipette"),
            MAX_DEVICE_ID_CHARS,
        )
    } else {
        format!("{scope_prefix}laiyu-xyz-pipette")
    };
    let label = if members.len() > 1 {
        "LaiYu XYZ Pipette Station".into()
    } else {
        device_display_label(first_member)
    };
    let device_type = if members.len() > 1 {
        "laiyu_xyz.pipette_workstation".into()
    } else {
        truncate_chars(&first_member.device_type, MAX_DEVICE_TYPE_CHARS)
    };
    let telemetry_inputs: Vec<DeviceTelemetryInput<'_>> = members
        .iter()
        .map(|member| member.telemetry_input())
        .collect();
    PlacedCandidate {
        id: fused_id.clone(),
        label,
        hardware_model_id: HardwareModelId::LaiyuXyzPipette,
        device_type,
        live_device_ids,
        worker_id: extract_worker_id(&first_member.device_id, all_device_ids)
            .map(|worker| truncate_chars(&worker, MAX_DEVICE_ID_CHARS)),
        telemetry: merge_telemetry(&telemetry_inputs),
        hub_model_hint: resolve_hub_model_hint(
            members.iter().map(|member| member.properties()),
            HardwareModelId::LaiyuXyzPipette,
        ),
        sort_key: fused_id,
    }
}

fn build_single_device_candidate(
    device: &InventoryDevice,
    all_device_ids: &HashSet<&str>,
) -> PlacedCandidate {
    let hardware_model_id = resolve_model_id_for_device(&device.model_input());
    let telemetry_input = device.telemetry_input();
    PlacedCandidate {
        id: device.device_id.clone(),
        label: device_display_label(device),
        hardware_model_id,
        device_type: truncate_chars(&device.device_type, MAX_DEVICE_TYPE_CHARS),
        live_device_ids: vec![device.device_id.clone()],
        worker_id: extract_worker_id(&device.device_id, all_device_ids)
            .map(|worker| truncate_chars(&worker, MAX_DEVICE_ID_CHARS)),
        telemetry: extract_device_telemetry(&telemetry_input),
        hub_model_hint: resolve_hub_model_hint([device.properties()], hardware_model_id),
        sort_key: device.device_id.clone(),
    }
}

fn merge_coplanar_bench_group(group: &[BenchDescriptor]) -> BenchDescriptor {
    if group.len() == 1 {
        return group[0];
    }
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut min_z = f64::INFINITY;
    let mut max_z = f64::NEG_INFINITY;
    for bench in group {
        min_x = min_x.min(bench.center[0] - bench.size[0] / 2.0);
        max_x = max_x.max(bench.center[0] + bench.size[0] / 2.0);
        min_z = min_z.min(bench.center[2] - bench.size[1] / 2.0);
        max_z = max_z.max(bench.center[2] + bench.size[1] / 2.0);
    }
    let surface_y = group[0].surface_y;
    BenchDescriptor {
        center: [(min_x + max_x) / 2.0, surface_y, (min_z + max_z) / 2.0],
        size: [max_x - min_x, max_z - min_z],
        surface_y,
    }
}

fn select_primary_bench(benches: &[BenchDescriptor]) -> BenchDescriptor {
    if benches.is_empty() {
        return STUDIO_516_WORKBENCH;
    }
    struct SurfaceGroup {
        surface_y: f64,
        benches: Vec<BenchDescriptor>,
        total_area: f64,
    }
    let mut groups: Vec<SurfaceGroup> = Vec::new();
    for bench in benches {
        let area = bench.size[0] * bench.size[1];
        if let Some(existing) = groups
            .iter_mut()
            .find(|group| (group.surface_y - bench.surface_y).abs() <= COPLANAR_SURFACE_TOLERANCE_M)
        {
            existing.benches.push(*bench);
            existing.total_area += area;
        } else {
            groups.push(SurfaceGroup {
                surface_y: bench.surface_y,
                benches: vec![*bench],
                total_area: area,
            });
        }
    }
    let mut primary_index = 0usize;
    for group_index in 1..groups.len() {
        if groups[group_index].total_area > groups[primary_index].total_area {
            primary_index = group_index;
        }
    }
    merge_coplanar_bench_group(&groups[primary_index].benches)
}

fn is_studio_516_sized_bench(bench: &BenchDescriptor) -> bool {
    bench.size[0] >= STUDIO_516_MIN_WIDTH_M && bench.size[1] >= STUDIO_516_MIN_DEPTH_M
}

fn studio_coords_fit_bench(bench: &BenchDescriptor) -> bool {
    let min_x = bench.center[0] - bench.size[0] / 2.0 + BENCH_EDGE_MARGIN_M;
    let max_x = bench.center[0] + bench.size[0] / 2.0 - BENCH_EDGE_MARGIN_M;
    let min_z = bench.center[2] - bench.size[1] / 2.0 + BENCH_EDGE_MARGIN_M;
    let max_z = bench.center[2] + bench.size[1] / 2.0 - BENCH_EDGE_MARGIN_M;
    HardwareModelId::ALL
        .iter()
        .flat_map(|model| model.slots())
        .all(|slot| {
            let [point_x, point_z] = slot.position;
            point_x >= min_x && point_x <= max_x && point_z >= min_z && point_z <= max_z
        })
}

fn project_bench_coordinate(
    canonical_x: f64,
    canonical_z: f64,
    bench: &BenchDescriptor,
) -> [f64; 2] {
    if is_studio_516_sized_bench(bench) {
        if studio_coords_fit_bench(bench) {
            return [canonical_x, canonical_z];
        }
        return [
            canonical_x + (bench.center[0] - STUDIO_516_WORKBENCH.center[0]),
            canonical_z + (bench.center[2] - STUDIO_516_WORKBENCH.center[2]),
        ];
    }
    let normalized_x =
        (canonical_x - STUDIO_516_WORKBENCH.center[0]) / (STUDIO_516_WORKBENCH.size[0] / 2.0);
    let normalized_z =
        (canonical_z - STUDIO_516_WORKBENCH.center[2]) / (STUDIO_516_WORKBENCH.size[1] / 2.0);
    let usable_half_x = (bench.size[0] / 2.0 - 0.12).max(0.08);
    let usable_half_z = (bench.size[1] / 2.0 - 0.12).max(0.08);
    [
        bench.center[0] + clamp_value(normalized_x, -1.0, 1.0) * usable_half_x,
        bench.center[2] + clamp_value(normalized_z, -1.0, 1.0) * usable_half_z,
    ]
}

fn has_horizontal_clearance(
    target_x: f64,
    target_z: f64,
    occupied_points: &[[f64; 2]],
    min_distance: f64,
) -> bool {
    occupied_points.iter().all(|[occupied_x, occupied_z]| {
        (target_x - occupied_x).hypot(target_z - occupied_z) >= min_distance
    })
}

fn round_four_decimals(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

fn allocate_open_bench_slot(
    bench: &BenchDescriptor,
    occupied_points: &[[f64; 2]],
    prefer_rear: bool,
) -> [f64; 2] {
    let studio_sized = is_studio_516_sized_bench(bench);
    let min_clearance = if studio_sized {
        STUDIO_516_MIN_CLEARANCE_M
    } else {
        STUDIO_516_MIN_CLEARANCE_M.min((bench.size[0] * 0.28).max(0.18))
    };
    let margin_x = if studio_sized {
        0.34
    } else {
        0.14_f64.min(bench.size[0] * 0.16)
    };
    let margin_z = if studio_sized {
        0.30
    } else {
        0.14_f64.min(bench.size[1] * 0.16)
    };
    let min_x = bench.center[0] - bench.size[0] / 2.0 + margin_x;
    let max_x = bench.center[0] + bench.size[0] / 2.0 - margin_x;
    let min_z = bench.center[2] - bench.size[1] / 2.0 + margin_z;
    let max_z = bench.center[2] + bench.size[1] / 2.0 - margin_z;

    let fits_studio = studio_sized && studio_coords_fit_bench(bench);
    let front_z = if fits_studio { -0.34 } else { max_z };
    let rear_z = if fits_studio { -1.12 } else { min_z };
    let mid_z = (front_z + rear_z) / 2.0;
    let row_order = if prefer_rear {
        [rear_z, front_z, mid_z]
    } else {
        [front_z, rear_z, mid_z]
    };
    let step_x = (min_clearance + 0.05).max(0.22);

    for row_z in row_order {
        let mut cursor_x = min_x;
        while cursor_x <= max_x + 0.001 {
            let clamped_x = cursor_x.min(max_x);
            if has_horizontal_clearance(clamped_x, row_z, occupied_points, min_clearance) {
                return [round_four_decimals(clamped_x), round_four_decimals(row_z)];
            }
            cursor_x += step_x;
        }
    }

    for spill_index in 0..128usize {
        let column = (spill_index % 8) as f64;
        let row = (spill_index / 8) as f64;
        let spill_x = min_x + column * (min_clearance + 0.08);
        let spill_z = max_z + 0.65 + row * (min_clearance + 0.08);
        if has_horizontal_clearance(spill_x, spill_z, occupied_points, min_clearance) {
            return [round_four_decimals(spill_x), round_four_decimals(spill_z)];
        }
    }
    [bench.center[0], bench.center[2]]
}

fn build_live_twins(
    devices: &[InventoryDevice],
    benches: &[BenchDescriptor],
) -> Vec<LiveTwinEntry> {
    if devices.is_empty() {
        return Vec::new();
    }
    let bench = select_primary_bench(benches);
    let studio_sized = is_studio_516_sized_bench(&bench);
    let all_device_ids: HashSet<&str> = devices
        .iter()
        .map(|device| strip_scope_prefix(&device.device_id))
        .collect();

    let mut fusion_groups: HashMap<(String, String), Vec<&InventoryDevice>> = HashMap::new();
    let mut standalone_devices: Vec<&InventoryDevice> = Vec::new();

    for device in devices {
        if let Some(fusion_key) = extract_fusion_group_key(device) {
            fusion_groups.entry(fusion_key).or_default().push(device);
        } else {
            standalone_devices.push(device);
        }
    }

    let mut candidates: Vec<PlacedCandidate> =
        Vec::with_capacity(fusion_groups.len() + standalone_devices.len());
    for ((scope_prefix, bus_prefix), members) in fusion_groups {
        candidates.push(build_fused_laiyu_candidate(
            &scope_prefix,
            &bus_prefix,
            members,
            &all_device_ids,
        ));
    }
    for device in standalone_devices {
        candidates.push(build_single_device_candidate(device, &all_device_ids));
    }

    candidates.sort_by(|left_candidate, right_candidate| {
        left_candidate
            .hardware_model_id
            .priority()
            .cmp(&right_candidate.hardware_model_id.priority())
            .then_with(|| {
                compare_natural_strings(&left_candidate.sort_key, &right_candidate.sort_key)
            })
    });
    let mut seen_candidate_ids = HashSet::with_capacity(candidates.len().min(MAX_LIVE_TWINS));
    candidates.retain(|candidate| seen_candidate_ids.insert(candidate.id.clone()));
    candidates.truncate(MAX_LIVE_TWINS);

    let mut consumed_slots: HashMap<HardwareModelId, usize> = HashMap::new();
    let mut occupied_points: Vec<[f64; 2]> = Vec::with_capacity(candidates.len());
    let mut results = Vec::with_capacity(candidates.len());

    for candidate in candidates {
        let slots = candidate.hardware_model_id.slots();
        let slot_index = *consumed_slots
            .get(&candidate.hardware_model_id)
            .unwrap_or(&0);
        let (position, rotation) = if let Some(canonical_slot) = slots.get(slot_index) {
            consumed_slots.insert(candidate.hardware_model_id, slot_index + 1);
            let [placed_x, placed_z] = project_bench_coordinate(
                canonical_slot.position[0],
                canonical_slot.position[1],
                &bench,
            );
            let elevation_offset = if studio_sized {
                canonical_slot.elevation_offset
            } else {
                0.0
            };
            (
                [placed_x, bench.surface_y + elevation_offset, placed_z],
                [0.0, canonical_slot.rotation_y, 0.0],
            )
        } else {
            let [slot_x, slot_z] = allocate_open_bench_slot(
                &bench,
                &occupied_points,
                candidate.hardware_model_id.prefer_rear_overflow(),
            );
            ([slot_x, bench.surface_y, slot_z], [0.0, 0.0, 0.0])
        };

        occupied_points.push([position[0], position[2]]);
        let online = candidate.telemetry.online;
        let running = candidate.telemetry.running;
        results.push(LiveTwinEntry {
            id: candidate.id,
            label: candidate.label,
            source: "live_twin",
            read_only: true,
            hardware_model_id: candidate.hardware_model_id.as_str(),
            device_type: candidate.device_type,
            live_device_ids: candidate.live_device_ids,
            worker_id: candidate.worker_id,
            position,
            rotation,
            online,
            running,
            telemetry: candidate.telemetry,
            hub_model_hint: candidate.hub_model_hint,
        });
    }

    results
}
