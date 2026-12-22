use base64::Engine as _;
use osdl_proto::v1 as pb;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub const MAX_CUSTOM_ICON_BYTES: usize = 24 * 1024;
pub const MAX_CUSTOM_ICON_DATA_URL_BYTES: usize = 32_800;
type IconMagicFormat = (&'static str, fn(&[u8]) -> bool);
const MAX_WORKER_SAMPLED_AT_MS: u64 = 8_640_000_000_000_000;
const MAX_MODEL_REGISTRY_BYTES: usize = 253;

const VALID_PRESET_ICONS: &[&str] = &[
    "",
    "flask",
    "microscope",
    "atom",
    "dna",
    "cpu",
    "bot",
    "beaker",
    "test_tube",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ActionView {
    pub name: String,
    pub description: String,
    pub params_schema: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DeviceStatusView {
    pub device_id: String,
    pub timestamp: i64,
    pub properties: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DeviceView {
    pub device_id: String,
    pub device_type: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub online: bool,
    pub actions: Vec<ActionView>,
    pub last_status: Option<DeviceStatusView>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CameraView {
    pub id: String,
    pub description: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WorkerStatusView {
    pub id: String,
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub control_plane: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sampled_at_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_percent: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory_used_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory_total_bytes: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InventoryView {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<String>,
    pub devices: Vec<DeviceView>,
    pub cameras: Vec<CameraView>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub workers: Vec<WorkerStatusView>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CommandErrorView {
    pub kind: String,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CommandResultView {
    pub command_id: String,
    pub device_id: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub final_status: Option<DeviceStatusView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<CommandErrorView>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LabMemberView {
    pub subject: String,
    pub role: String,
    pub online: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LaboratoryProfileView {
    pub name: String,
    pub description: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub icon: String,
    pub revision: String,
    pub writable: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub members: Vec<LabMemberView>,
}

pub fn is_valid_laboratory_icon(icon: &str) -> bool {
    if VALID_PRESET_ICONS.contains(&icon) {
        return true;
    }
    if icon.len() > MAX_CUSTOM_ICON_DATA_URL_BYTES {
        return false;
    }
    let formats: [IconMagicFormat; 3] = [
        ("data:image/png;base64,", is_png_magic),
        ("data:image/webp;base64,", is_webp_magic),
        ("data:image/jpeg;base64,", is_jpeg_magic),
    ];
    let Some((payload, matcher)) = formats
        .iter()
        .find_map(|&(prefix, checker)| icon.strip_prefix(prefix).map(|body| (body, checker)))
    else {
        return false;
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(payload) else {
        return false;
    };
    !bytes.is_empty() && bytes.len() <= MAX_CUSTOM_ICON_BYTES && matcher(&bytes)
}

fn is_png_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
}

fn is_jpeg_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xFF, 0xD8, 0xFF])
}

fn is_webp_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")
}

pub fn prost_struct_to_value(prost_struct: Option<&prost_types::Struct>) -> Value {
    let Some(struct_value) = prost_struct else {
        return Value::Object(Map::new());
    };
    let mut out = Map::with_capacity(struct_value.fields.len());
    for (field_key, field_val) in &struct_value.fields {
        out.insert(field_key.clone(), prost_value_to_json(field_val));
    }
    Value::Object(out)
}

pub fn prost_value_to_json(prost_value: &prost_types::Value) -> Value {
    use prost_types::value::Kind;
    match prost_value.kind.as_ref() {
        None | Some(Kind::NullValue(_)) => Value::Null,
        Some(Kind::NumberValue(number)) => serde_json::Number::from_f64(*number)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        Some(Kind::StringValue(text)) => Value::String(text.clone()),
        Some(Kind::BoolValue(flag)) => Value::Bool(*flag),
        Some(Kind::StructValue(nested)) => prost_struct_to_value(Some(nested)),
        Some(Kind::ListValue(list)) => {
            Value::Array(list.values.iter().map(prost_value_to_json).collect())
        }
    }
}

pub fn json_to_prost_struct(value: &Value) -> prost_types::Struct {
    let mut fields = std::collections::BTreeMap::new();
    if let Some(object) = value.as_object() {
        for (field_key, field_val) in object {
            fields.insert(field_key.clone(), json_to_prost_value(field_val));
        }
    }
    prost_types::Struct { fields }
}

pub fn json_to_prost_value(value: &Value) -> prost_types::Value {
    use prost_types::value::Kind;
    let kind = match value {
        Value::Null => Kind::NullValue(0),
        Value::Bool(flag) => Kind::BoolValue(*flag),
        Value::Number(number) => Kind::NumberValue(number.as_f64().unwrap_or(0.0)),
        Value::String(text) => Kind::StringValue(text.clone()),
        Value::Array(items) => Kind::ListValue(prost_types::ListValue {
            values: items.iter().map(json_to_prost_value).collect(),
        }),
        Value::Object(_) => Kind::StructValue(json_to_prost_struct(value)),
    };
    prost_types::Value { kind: Some(kind) }
}

pub fn project_device_from_pb(device: pb::Device, scope_prefix: &str) -> DeviceView {
    let public_id = format!("{scope_prefix}{}", device.id);
    let raw_properties = prost_struct_to_value(device.properties.as_ref());
    let projected_properties = project_status_properties(&raw_properties);
    let last_status = if device.properties.is_some() || device.properties_timestamp_ms != 0 {
        Some(DeviceStatusView {
            device_id: public_id.clone(),
            timestamp: device.properties_timestamp_ms,
            properties: projected_properties,
        })
    } else {
        None
    };
    let actions = device
        .actions
        .into_iter()
        .map(|action| ActionView {
            name: action.name,
            description: action.description,
            params_schema: prost_struct_to_value(action.params.as_ref()),
        })
        .collect();
    DeviceView {
        device_id: public_id,
        device_type: device.device_type,
        description: device.description,
        role: device.role.filter(|value| !value.is_empty()),
        online: device.online,
        actions,
        last_status,
    }
}

pub fn project_worker_from_pb(worker: pb::WorkerStatus) -> WorkerStatusView {
    if !worker.available {
        return WorkerStatusView {
            id: worker.id,
            available: false,
            os: None,
            control_plane: worker.control_plane.filter(|flag| *flag),
            sampled_at_ms: None,
            cpu_percent: None,
            memory_used_bytes: None,
            memory_total_bytes: None,
        };
    }
    let os = worker
        .os
        .filter(|value| matches!(value.as_str(), "linux" | "ubuntu" | "windows" | "macos"));
    let sampled_at_ms = worker
        .sampled_at_ms
        .filter(|timestamp| *timestamp >= 1 && *timestamp <= MAX_WORKER_SAMPLED_AT_MS);
    let cpu_percent = worker
        .cpu_percent
        .filter(|percent| percent.is_finite() && (0.0..=100.0).contains(percent));
    let (memory_used_bytes, memory_total_bytes) =
        match (worker.memory_used_bytes, worker.memory_total_bytes) {
            (Some(used), Some(total)) if total > 0 && used <= total => (Some(used), Some(total)),
            _ => (None, None),
        };
    WorkerStatusView {
        id: worker.id,
        available: true,
        os,
        control_plane: worker.control_plane.filter(|flag| *flag),
        sampled_at_ms,
        cpu_percent,
        memory_used_bytes,
        memory_total_bytes,
    }
}

pub fn project_laboratory_profile_from_pb(profile: pb::LabProfile) -> LaboratoryProfileView {
    let members = profile
        .members
        .into_iter()
        .filter_map(|member| {
            let role = match pb::LabMemberRole::try_from(member.role).ok()? {
                pb::LabMemberRole::Viewer => "viewer",
                pb::LabMemberRole::Operator => "operator",
                pb::LabMemberRole::Admin => "admin",
                pb::LabMemberRole::Owner => "owner",
                pb::LabMemberRole::Unspecified => return None,
            };
            Some(LabMemberView {
                subject: member.subject,
                role: role.to_owned(),
                online: member.online,
            })
        })
        .collect();
    let icon = if is_valid_laboratory_icon(&profile.icon) {
        profile.icon
    } else {
        String::new()
    };
    LaboratoryProfileView {
        name: profile.name,
        description: profile.description,
        icon,
        revision: profile.revision,
        writable: profile.writable,
        members,
    }
}

pub fn project_status_properties(raw: &Value) -> Value {
    let Some(source) = raw.as_object() else {
        return Value::Object(Map::new());
    };
    let mut out = Map::new();
    for (prop_key, prop_val) in source {
        if is_public_scalar_telemetry(prop_key, prop_val) {
            out.insert(prop_key.clone(), prop_val.clone());
        }
    }
    if let Some(model_state) = source.get("model_state").filter(|val| val.is_object()) {
        out.insert("model_state".to_owned(), model_state.clone());
    }
    if let Some(asset) = source.get("simulation_asset").and_then(Value::as_object) {
        if let Some((namespace, name, version)) = extract_asset_identity(asset) {
            out.insert(
                "simulation_asset".to_owned(),
                json!({ "namespace": namespace, "name": name, "version": version }),
            );
        }
    }
    if let Some(asset) = source.get("model_asset").and_then(Value::as_object) {
        if let (Some((namespace, name, version)), Some(format)) = (
            extract_asset_identity(asset),
            asset.get("format").and_then(Value::as_str),
        ) {
            if matches!(format, "glb" | "gltf" | "usd") {
                out.insert(
                    "model_asset".to_owned(),
                    json!({
                        "namespace": namespace,
                        "name": name,
                        "version": version,
                        "format": format,
                    }),
                );
            }
        }
    }
    for digest_key in ["model_manifest_digest", "model_preview_digest"] {
        if let Some(digest_text) = source.get(digest_key).and_then(Value::as_str) {
            if is_sha256_prefixed_digest(digest_text) {
                out.insert(digest_key.to_owned(), Value::String(digest_text.to_owned()));
            }
        }
    }
    if let Some(registry) = source.get("model_registry").and_then(Value::as_str) {
        if is_valid_model_registry(registry) {
            out.insert(
                "model_registry".to_owned(),
                Value::String(registry.to_owned()),
            );
        }
    }
    for vec_key in ["position", "rotation"] {
        if let Some(coords) = source.get(vec_key).and_then(Value::as_array) {
            if coords.len() == 3 && coords.iter().all(|item| item.as_f64().is_some()) {
                out.insert(vec_key.to_owned(), Value::Array(coords.clone()));
            }
        }
    }
    if let Some(parent_id) = source.get("parent").and_then(Value::as_str) {
        if parent_id.starts_with("sim:") && !parent_id.contains('/') && parent_id.len() <= 512 {
            out.insert("parent".to_owned(), Value::String(parent_id.to_owned()));
        }
    }
    Value::Object(out)
}

fn is_public_scalar_telemetry(prop_key: &str, prop_val: &Value) -> bool {
    if matches!(
        prop_key,
        "snapshot_path"
            | "token"
            | "auth_token"
            | "endpoint"
            | "endpoints"
            | "rtsp_url"
            | "password"
    ) {
        return false;
    }
    if prop_key.is_empty()
        || prop_key.len() > 128
        || prop_key.contains("secret")
        || prop_key.contains("credential")
        || prop_key.contains("path")
    {
        return false;
    }
    match prop_val {
        Value::Bool(_) | Value::Number(_) => true,
        Value::String(text) => {
            text.len() <= 512
                && !text.contains("://")
                && !text.chars().any(|character| character == '\0')
        }
        _ => false,
    }
}

fn extract_asset_identity(asset: &Map<String, Value>) -> Option<(&str, &str, &str)> {
    let namespace = asset.get("namespace")?.as_str()?;
    let name = asset.get("name")?.as_str()?;
    let version = asset.get("version")?.as_str()?;
    if valid_asset_part(namespace) && valid_asset_part(name) && valid_asset_part(version) {
        Some((namespace, name, version))
    } else {
        None
    }
}

fn valid_asset_part(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value != "."
        && !value.contains("..")
        && !value.chars().any(|character| {
            character.is_control()
                || character.is_whitespace()
                || matches!(character, '/' | '\\' | '?' | '#' | '%')
        })
}

fn is_sha256_prefixed_digest(value: &str) -> bool {
    value.strip_prefix("sha256:").is_some_and(|hex_part| {
        hex_part.len() == 64
            && hex_part
                .bytes()
                .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet))
    })
}

fn is_valid_model_registry(value: &str) -> bool {
    if value.is_empty() || value.len() > MAX_MODEL_REGISTRY_BYTES {
        return false;
    }
    let (host, port_opt) = match value.split_once(':') {
        Some((host_part, port_part)) => (host_part, Some(port_part)),
        None => (value, None),
    };
    if host.is_empty() {
        return false;
    }
    let host_ok = host.split('.').all(|label| {
        let bytes = label.as_bytes();
        !bytes.is_empty()
            && bytes[0].is_ascii_alphanumeric()
            && bytes[bytes.len() - 1].is_ascii_alphanumeric()
            && bytes
                .iter()
                .all(|octet| octet.is_ascii_alphanumeric() || *octet == b'-')
    });
    if !host_ok {
        return false;
    }
    match port_opt {
        None => true,
        Some(port_text) => {
            !port_text.is_empty()
                && !port_text.starts_with('0')
                && port_text.parse::<u16>().is_ok_and(|port| port >= 1)
        }
    }
}
