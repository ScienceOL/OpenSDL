use serde::Serialize;
use serde_json::{Map, Value};

use super::telemetry::{is_sopa_pipette_type, laiyu_axis_from_type};

const STUDIO_516_BREADBOARD_HEIGHT_M: f64 = 0.014;
const MAX_DECLARED_ASSET_FIELD_CHARS: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum HardwareModelId {
    JlmQpcr,
    EliteEs66Robot,
    LaiyuXyzPipette,
    PrcxiSc9300Workstation,
    OrbbecGemini335,
    OnvifPtzCamera,
    GenericInstrument,
}

impl HardwareModelId {
    pub const ALL: &'static [Self] = &[
        Self::JlmQpcr,
        Self::EliteEs66Robot,
        Self::LaiyuXyzPipette,
        Self::PrcxiSc9300Workstation,
        Self::OrbbecGemini335,
        Self::OnvifPtzCamera,
        Self::GenericInstrument,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::JlmQpcr => "jlm-qpcr",
            Self::EliteEs66Robot => "elite-es66-robot",
            Self::LaiyuXyzPipette => "laiyu-xyz-pipette",
            Self::PrcxiSc9300Workstation => "prcxi-sc9300-workstation",
            Self::OrbbecGemini335 => "orbbec-gemini-335",
            Self::OnvifPtzCamera => "onvif-ptz-camera",
            Self::GenericInstrument => "generic-instrument",
        }
    }

    pub fn priority(self) -> usize {
        match self {
            Self::JlmQpcr => 0,
            Self::EliteEs66Robot => 1,
            Self::LaiyuXyzPipette => 2,
            Self::PrcxiSc9300Workstation => 3,
            Self::OrbbecGemini335 => 4,
            Self::OnvifPtzCamera => 5,
            Self::GenericInstrument => 6,
        }
    }

    pub fn slots(self) -> &'static [SlotSpec] {
        match self {
            Self::JlmQpcr => JLM_QPCR_SLOTS,
            Self::EliteEs66Robot => ELITE_ES66_SLOTS,
            Self::LaiyuXyzPipette => LAIYU_SLOTS,
            Self::PrcxiSc9300Workstation => SC9300_SLOTS,
            Self::OrbbecGemini335 => GEMINI_SLOTS,
            Self::OnvifPtzCamera => PTZ_CAMERA_SLOTS,
            Self::GenericInstrument => &[],
        }
    }

    pub fn prefer_rear_overflow(self) -> bool {
        matches!(self, Self::OrbbecGemini335 | Self::OnvifPtzCamera)
    }

    pub fn default_hub_hint(self) -> Option<HubModelHint> {
        let name = match self {
            Self::JlmQpcr => "thermal-cycler",
            Self::EliteEs66Robot => "elite-es66-robot",
            Self::LaiyuXyzPipette => "xyz-linear-stage",
            Self::PrcxiSc9300Workstation => "prcxi-sc9300-workstation",
            Self::OrbbecGemini335 => "orbbec-gemini-335",
            Self::OnvifPtzCamera => "onvif-ptz-camera",
            Self::GenericInstrument => return None,
        };
        Some(HubModelHint {
            namespace: "opensdl".into(),
            name: name.into(),
            version: Some("1.0.0".into()),
        })
    }
}

#[derive(Clone, Copy)]
pub struct SlotSpec {
    pub position: [f64; 2],
    pub rotation_y: f64,
    pub elevation_offset: f64,
}

const JLM_QPCR_SLOTS: &[SlotSpec] = &[SlotSpec {
    position: [2.46, -0.34],
    rotation_y: 0.0,
    elevation_offset: 0.0,
}];
const ELITE_ES66_SLOTS: &[SlotSpec] = &[SlotSpec {
    position: [1.675, -0.33],
    rotation_y: 0.0,
    elevation_offset: STUDIO_516_BREADBOARD_HEIGHT_M,
}];
const LAIYU_SLOTS: &[SlotSpec] = &[SlotSpec {
    position: [0.86, -0.32],
    rotation_y: 0.0,
    elevation_offset: 0.0,
}];
const SC9300_SLOTS: &[SlotSpec] = &[SlotSpec {
    position: [0.06, -0.36],
    rotation_y: 0.0,
    elevation_offset: 0.0,
}];
const GEMINI_SLOTS: &[SlotSpec] = &[SlotSpec {
    position: [1.04, -1.06],
    rotation_y: 0.0,
    elevation_offset: 0.0,
}];
const PTZ_CAMERA_SLOTS: &[SlotSpec] = &[
    SlotSpec {
        position: [-1.65, -1.16],
        rotation_y: 0.0,
        elevation_offset: 0.0,
    },
    SlotSpec {
        position: [-0.35, -1.16],
        rotation_y: 0.0,
        elevation_offset: 0.0,
    },
    SlotSpec {
        position: [2.05, -1.16],
        rotation_y: 0.0,
        elevation_offset: 0.0,
    },
    SlotSpec {
        position: [-2.35, -1.16],
        rotation_y: 0.0,
        elevation_offset: 0.0,
    },
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct HubModelHint {
    pub namespace: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

pub struct DeviceModelInput<'item> {
    pub device_type: &'item str,
    pub description: &'item str,
    pub role: Option<&'item str>,
    pub properties: Option<&'item Map<String, Value>>,
}

fn parse_declared_asset_hint(
    candidate: Option<&Value>,
    require_format: bool,
) -> Option<HubModelHint> {
    let object = candidate?.as_object()?;
    let namespace = object
        .get("namespace")
        .and_then(Value::as_str)
        .filter(|value| {
            !value.is_empty() && value.chars().count() <= MAX_DECLARED_ASSET_FIELD_CHARS
        })?;
    let name = object.get("name").and_then(Value::as_str).filter(|value| {
        !value.is_empty() && value.chars().count() <= MAX_DECLARED_ASSET_FIELD_CHARS
    })?;
    let version = object
        .get("version")
        .and_then(Value::as_str)
        .filter(|value| {
            !value.is_empty() && value.chars().count() <= MAX_DECLARED_ASSET_FIELD_CHARS
        })?;
    if let Some(format_value) = object.get("format") {
        let valid = format_value
            .as_str()
            .is_some_and(|fmt| matches!(fmt, "glb" | "gltf" | "usd"));
        if !valid {
            return None;
        }
    } else if require_format {
        return None;
    }
    Some(HubModelHint {
        namespace: namespace.to_owned(),
        name: name.to_owned(),
        version: Some(version.to_owned()),
    })
}

fn declared_device_model(properties: Option<&Map<String, Value>>) -> Option<HubModelHint> {
    let props = properties?;
    parse_declared_asset_hint(props.get("model_asset"), true)
        .or_else(|| parse_declared_asset_hint(props.get("simulation_asset"), false))
}

fn contains_word_token(haystack: &str, needle: &str) -> bool {
    let mut offset = 0usize;
    while let Some(relative) = haystack[offset..].find(needle) {
        let start = offset + relative;
        let end = start + needle.len();
        let before_is_word = start > 0
            && (haystack.as_bytes()[start - 1].is_ascii_alphanumeric()
                || haystack.as_bytes()[start - 1] == b'_');
        let after_is_word = end < haystack.len()
            && (haystack.as_bytes()[end].is_ascii_alphanumeric()
                || haystack.as_bytes()[end] == b'_');
        if !before_is_word && !after_is_word {
            return true;
        }
        offset = start + 1;
    }
    false
}

fn match_hardware_model_by_asset(normalized_asset: &str) -> Option<HardwareModelId> {
    if ["jlm-qpcr", "qx96", "thermal-cycler", "qpcr"]
        .iter()
        .any(|token| normalized_asset.contains(token))
    {
        return Some(HardwareModelId::JlmQpcr);
    }
    if normalized_asset.contains("ec66") || normalized_asset.contains("es66") {
        return Some(HardwareModelId::EliteEs66Robot);
    }
    if ["laiyu", "xyz-linear-stage", "sopa"]
        .iter()
        .any(|token| normalized_asset.contains(token))
        || normalized_asset == "pipette"
    {
        return Some(HardwareModelId::LaiyuXyzPipette);
    }
    if normalized_asset.contains("prcxi-sc9300") || normalized_asset.contains("sc9300") {
        return Some(HardwareModelId::PrcxiSc9300Workstation);
    }
    if ["orbbec-gemini", "gemini-335", "depth-camera"]
        .iter()
        .any(|token| normalized_asset.contains(token))
    {
        return Some(HardwareModelId::OrbbecGemini335);
    }
    if ["onvif-ptz", "ptz-camera", "onvif_camera"]
        .iter()
        .any(|token| normalized_asset.contains(token))
    {
        return Some(HardwareModelId::OnvifPtzCamera);
    }
    None
}

fn match_hardware_model_by_type(normalized_type: &str) -> Option<HardwareModelId> {
    if normalized_type == "jialeme"
        || normalized_type.starts_with("jialeme.")
        || normalized_type.contains("qpcr")
        || normalized_type.contains("thermal_cycler")
        || normalized_type.contains("thermal-cycler")
    {
        return Some(HardwareModelId::JlmQpcr);
    }
    if normalized_type == "elite.es66"
        || normalized_type.starts_with("elite.es66.")
        || normalized_type == "elite.ec66"
        || normalized_type.starts_with("elite.ec66.")
        || normalized_type.contains("elite_es66")
        || normalized_type.contains("elite-es66")
        || normalized_type.contains("elite_ec66")
        || normalized_type.contains("elite-ec66")
        || contains_word_token(normalized_type, "es66")
        || contains_word_token(normalized_type, "ec66")
    {
        return Some(HardwareModelId::EliteEs66Robot);
    }
    if laiyu_axis_from_type(normalized_type).is_some()
        || is_sopa_pipette_type(normalized_type)
        || normalized_type.contains("laiyu_xyz")
        || normalized_type.contains("laiyu-xyz")
    {
        return Some(HardwareModelId::LaiyuXyzPipette);
    }
    if normalized_type == "prcxi"
        || normalized_type.starts_with("prcxi.")
        || normalized_type.contains("sc9300")
    {
        return Some(HardwareModelId::PrcxiSc9300Workstation);
    }
    if normalized_type == "v4l2.depth_camera"
        || normalized_type.contains("depth_camera")
        || normalized_type.contains("depth-camera")
        || normalized_type.contains("orbbec")
        || normalized_type.contains("gemini_335")
        || normalized_type.contains("gemini-335")
    {
        return Some(HardwareModelId::OrbbecGemini335);
    }
    if normalized_type == "onvif_ptz"
        || normalized_type == "onvif_camera_ptz"
        || normalized_type.contains("onvif")
        || normalized_type.contains("ptz_camera")
        || normalized_type.contains("ptz-camera")
    {
        return Some(HardwareModelId::OnvifPtzCamera);
    }
    None
}

fn resolve_hardware_model_id(device_type: &str, model_asset_name: Option<&str>) -> HardwareModelId {
    if let Some(asset_name) = model_asset_name {
        let normalized_asset = asset_name.trim().to_ascii_lowercase();
        if !normalized_asset.is_empty() {
            if let Some(matched) = match_hardware_model_by_asset(&normalized_asset) {
                return matched;
            }
        }
    }
    let normalized_type = device_type.trim().to_ascii_lowercase();
    if normalized_type.is_empty() {
        return HardwareModelId::GenericInstrument;
    }
    match_hardware_model_by_type(&normalized_type).unwrap_or(HardwareModelId::GenericInstrument)
}

pub fn resolve_model_id_for_device(device: &DeviceModelInput<'_>) -> HardwareModelId {
    let declared_asset = declared_device_model(device.properties);
    let direct = resolve_hardware_model_id(
        device.device_type,
        declared_asset.as_ref().map(|asset| asset.name.as_str()),
    );
    if direct != HardwareModelId::GenericInstrument {
        return direct;
    }
    let lower_description = device.description.trim().to_ascii_lowercase();
    if lower_description.contains("orbbec") || lower_description.contains("gemini 335") {
        return HardwareModelId::OrbbecGemini335;
    }
    if device.device_type.trim().eq_ignore_ascii_case("camera")
        || device
            .role
            .is_some_and(|role| role.eq_ignore_ascii_case("camera"))
    {
        return HardwareModelId::OnvifPtzCamera;
    }
    HardwareModelId::GenericInstrument
}

pub fn resolve_hub_model_hint<'item>(
    properties_list: impl IntoIterator<Item = Option<&'item Map<String, Value>>>,
    hardware_model_id: HardwareModelId,
) -> Option<HubModelHint> {
    for properties in properties_list {
        if let Some(declared) = declared_device_model(properties) {
            return Some(declared);
        }
    }
    hardware_model_id.default_hub_hint()
}
