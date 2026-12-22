use std::f64::consts::PI;

use serde::Serialize;
use serde_json::{Map, Value};

const RUNNING_STATUS_TOKENS: &[&str] = &[
    "running", "moving", "busy", "active", "aspirat", "dispens", "heating", "cooling", "cycling",
    "homing", "working",
];
const STATUS_TEXT_KEYS: &[&str] = &["status", "state"];
const MAX_STATUS_TEXT_CHARS: usize = 128;
const FLAT_JOINT_RAD_KEYS: &[&str] = &[
    "joint_1_rad",
    "joint_2_rad",
    "joint_3_rad",
    "joint_4_rad",
    "joint_5_rad",
    "joint_6_rad",
];
const SC9300_AXIS_KEYS: [(AxisName, &str); 3] = [
    (AxisName::X, "sc9300_left_x_mm"),
    (AxisName::Y, "sc9300_left_y_mm"),
    (AxisName::Z, "sc9300_left_z_mm"),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AxisName {
    X,
    Y,
    Z,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct AxisMm {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub z: Option<f64>,
}

impl AxisMm {
    pub fn is_empty(&self) -> bool {
        self.x.is_none() && self.y.is_none() && self.z.is_none()
    }

    fn get(&self, axis: AxisName) -> Option<f64> {
        match axis {
            AxisName::X => self.x,
            AxisName::Y => self.y,
            AxisName::Z => self.z,
        }
    }

    fn set(&mut self, axis: AxisName, value: f64) {
        match axis {
            AxisName::X => self.x = Some(value),
            AxisName::Y => self.y = Some(value),
            AxisName::Z => self.z = Some(value),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LiveTwinTelemetry {
    pub online: bool,
    pub running: bool,
    pub status_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub joints_rad: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub axis_mm: Option<AxisMm>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature_c: Option<f64>,
}

pub struct DeviceTelemetryInput<'item> {
    pub device_type: &'item str,
    pub online: bool,
    pub properties: Option<&'item Map<String, Value>>,
}

pub fn laiyu_axis_from_type(device_type: &str) -> Option<AxisName> {
    let normalized = device_type.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "stepper_motor.laiyu_xyz.x" => Some(AxisName::X),
        "stepper_motor.laiyu_xyz.y" => Some(AxisName::Y),
        "stepper_motor.laiyu_xyz.z" => Some(AxisName::Z),
        _ => None,
    }
}

pub fn is_sopa_pipette_type(device_type: &str) -> bool {
    let normalized = device_type.trim().to_ascii_lowercase();
    normalized == "pipette.sopa" || normalized.starts_with("pipette.sopa.")
}

pub fn clamp_value(value: f64, min_value: f64, max_value: f64) -> f64 {
    value.max(min_value).min(max_value)
}

pub fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.len() <= max_chars {
        return text.to_owned();
    }
    text.chars().take(max_chars).collect()
}

fn read_finite_number(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64().filter(|numeric| numeric.is_finite()),
        _ => None,
    }
}

fn read_first_str<'item>(
    properties: &'item Map<String, Value>,
    keys: &[&str],
) -> Option<&'item str> {
    keys.iter().find_map(|key| {
        properties
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
    })
}

fn parse_flat_joint_rad(properties: &Map<String, Value>) -> Option<Vec<f64>> {
    let mut parsed = Vec::with_capacity(FLAT_JOINT_RAD_KEYS.len());
    for key in FLAT_JOINT_RAD_KEYS {
        let Some(numeric) = read_finite_number(properties.get(*key)) else {
            break;
        };
        parsed.push(clamp_value(numeric, -PI * 2.0, PI * 2.0));
    }
    (!parsed.is_empty()).then_some(parsed)
}

fn read_single_axis_mm(properties: &Map<String, Value>) -> Option<f64> {
    if let Some(direct_mm) = read_finite_number(properties.get("position_mm")) {
        return Some(clamp_value(direct_mm, -500.0, 500.0));
    }
    let raw_position = read_finite_number(properties.get("position"))?;
    (raw_position.abs() <= 600.0).then_some(raw_position)
}

fn read_axis_mm(
    properties: &Map<String, Value>,
    single_axis_hint: Option<AxisName>,
) -> Option<AxisMm> {
    let mut axis = AxisMm::default();
    for (axis_name, property_key) in SC9300_AXIS_KEYS {
        if let Some(direct) = read_finite_number(properties.get(property_key)) {
            axis.set(axis_name, clamp_value(direct, -500.0, 500.0));
        }
    }
    if let Some(hint) = single_axis_hint {
        if axis.get(hint).is_none() {
            if let Some(single_value) = read_single_axis_mm(properties) {
                axis.set(hint, single_value);
            }
        }
    }
    (!axis.is_empty()).then_some(axis)
}

fn is_device_running(online: bool, properties: &Map<String, Value>) -> bool {
    if !online {
        return false;
    }
    if properties.get("running") == Some(&Value::Bool(true)) {
        return true;
    }
    let Some(status_text) = read_first_str(properties, STATUS_TEXT_KEYS) else {
        return false;
    };
    let normalized = status_text.to_ascii_lowercase();
    RUNNING_STATUS_TOKENS
        .iter()
        .any(|token| normalized.contains(token))
}

fn extract_status_text(online: bool, properties: &Map<String, Value>, running: bool) -> String {
    if let Some(explicit) = read_first_str(properties, STATUS_TEXT_KEYS) {
        return truncate_chars(explicit, MAX_STATUS_TEXT_CHARS);
    }
    if !online {
        "Offline".into()
    } else if running {
        "Running".into()
    } else {
        "Idle".into()
    }
}

pub fn extract_device_telemetry(device: &DeviceTelemetryInput<'_>) -> LiveTwinTelemetry {
    let empty = Map::new();
    let properties = device.properties.unwrap_or(&empty);
    let running = is_device_running(device.online, properties);
    let status_text = extract_status_text(device.online, properties, running);
    let single_axis_hint = laiyu_axis_from_type(device.device_type);

    LiveTwinTelemetry {
        online: device.online,
        running,
        status_text,
        joints_rad: parse_flat_joint_rad(properties),
        axis_mm: read_axis_mm(properties, single_axis_hint),
        temperature_c: read_finite_number(properties.get("current_temperature")),
    }
}

pub fn merge_telemetry(members: &[DeviceTelemetryInput<'_>]) -> LiveTwinTelemetry {
    let mut combined_axis = AxisMm::default();
    let mut online_count = 0usize;
    let mut any_running = false;
    let mut preferred_status: Option<String> = None;

    for member in members {
        let member_telemetry = extract_device_telemetry(member);
        if member_telemetry.online {
            online_count += 1;
        }
        if member_telemetry.running {
            any_running = true;
        }
        if let Some(member_axis) = member_telemetry.axis_mm {
            for axis_name in [AxisName::X, AxisName::Y, AxisName::Z] {
                if let Some(value) = member_axis.get(axis_name) {
                    combined_axis.set(axis_name, value);
                }
            }
        }
        if is_sopa_pipette_type(member.device_type)
            && member_telemetry.status_text != "Idle"
            && member_telemetry.status_text != "Offline"
        {
            preferred_status = Some(member_telemetry.status_text);
        }
    }

    let online = online_count > 0;
    let status_text = if !online {
        "Offline".into()
    } else if any_running {
        preferred_status.unwrap_or_else(|| "Running".into())
    } else if online_count < members.len() {
        format!("{online_count}/{} online", members.len())
    } else {
        preferred_status.unwrap_or_else(|| "Idle".into())
    };

    LiveTwinTelemetry {
        online,
        running: any_running,
        status_text,
        joints_rad: None,
        axis_mm: (!combined_axis.is_empty()).then_some(combined_axis),
        temperature_c: None,
    }
}
