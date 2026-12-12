use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelFormat {
    Glb,
    Gltf,
    Usd,
}

impl ModelFormat {
    pub const fn default_usd() -> Self {
        Self::Usd
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Glb => "glb",
            Self::Gltf => "gltf",
            Self::Usd => "usd",
        }
    }
}

impl Default for ModelFormat {
    fn default() -> Self {
        Self::default_usd()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceModelAsset {
    pub namespace: String,
    pub name: String,
    pub version: String,
    #[serde(default = "ModelFormat::default_usd")]
    pub format: ModelFormat,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub registry: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manifest_digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_digest: Option<String>,
}

impl DeviceModelAsset {
    pub fn opensdl_usd(name: impl Into<String>, version: impl Into<String>) -> Self {
        Self {
            namespace: "opensdl".into(),
            name: name.into(),
            version: version.into(),
            format: ModelFormat::Usd,
            registry: None,
            manifest_digest: None,
            preview_digest: None,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if !is_valid_asset_part(&self.namespace) {
            return Err(format!("invalid model namespace '{}'", self.namespace));
        }
        if !is_valid_asset_part(&self.name) {
            return Err(format!("invalid model name '{}'", self.name));
        }
        if !is_valid_asset_part(&self.version) {
            return Err(format!("invalid model version '{}'", self.version));
        }
        if let Some(registry) = &self.registry {
            if !is_valid_registry(registry) {
                return Err(format!("invalid model registry '{}'", registry));
            }
        }
        if let Some(digest) = &self.manifest_digest {
            if !is_valid_sha256_digest(digest) {
                return Err(format!("invalid model manifest_digest '{}'", digest));
            }
        }
        if let Some(digest) = &self.preview_digest {
            if !is_valid_sha256_digest(digest) {
                return Err(format!("invalid model preview_digest '{}'", digest));
            }
        }
        Ok(())
    }

    pub fn is_valid(&self) -> bool {
        self.validate().is_ok()
    }

    pub fn to_property_value(&self) -> Value {
        json!({
            "namespace": self.namespace,
            "name": self.name,
            "version": self.version,
            "format": self.format.as_str(),
        })
    }
}

pub fn default_model_for_device(
    device_type: &str,
    role: Option<&str>,
    description: &str,
) -> Option<DeviceModelAsset> {
    let device_type_lower = device_type.trim().to_ascii_lowercase();
    let role_lower = role.map(|value| value.trim().to_ascii_lowercase());
    let role_ref = role_lower.as_deref();
    let description_lower = description.to_ascii_lowercase();

    if device_type_lower == "elite.es66" || matches!(role_ref, Some("robot_arm" | "robot")) {
        return Some(DeviceModelAsset::opensdl_usd("elite-es66-robot", "1.0.0"));
    }
    if device_type_lower == "prcxi.sc9300" {
        return Some(DeviceModelAsset::opensdl_usd(
            "prcxi-sc9300-workstation",
            "1.0.0",
        ));
    }
    if device_type_lower == "jialeme.qpcr" {
        return Some(DeviceModelAsset::opensdl_usd("thermal-cycler", "1.1.0"));
    }
    if matches!(device_type_lower.as_str(), "onvif_camera_ptz" | "onvif_ptz") {
        return Some(DeviceModelAsset::opensdl_usd("onvif-ptz-camera", "1.0.0"));
    }
    if device_type_lower == "v4l2.depth_camera"
        || (device_type_lower == "camera"
            && (description_lower.contains("gemini") || description_lower.contains("orbbec")))
    {
        return Some(DeviceModelAsset::opensdl_usd("orbbec-gemini-335", "1.0.0"));
    }
    if matches!(
        device_type_lower.as_str(),
        "stepper_motor.laiyu_xyz.x" | "stepper_motor.laiyu_xyz.y" | "stepper_motor.laiyu_xyz.z"
    ) {
        return Some(DeviceModelAsset::opensdl_usd("xyz-linear-stage", "1.0.0"));
    }
    if device_type_lower == "pipette.sopa.yyq"
        || device_type_lower.starts_with("pipette.")
        || role_ref == Some("pipette")
    {
        return Some(DeviceModelAsset::opensdl_usd("pipette", "1.1.0"));
    }
    if device_type_lower.starts_with("syringe_pump.")
        || device_type_lower.starts_with("syringe_pump_with_valve.")
        || role_ref == Some("syringe_pump")
    {
        return Some(DeviceModelAsset::opensdl_usd("syringe-pump", "1.1.0"));
    }
    if role_ref == Some("stirrer") || device_type_lower.contains("stir") {
        return Some(DeviceModelAsset::opensdl_usd("heated-stirrer", "1.1.0"));
    }
    if role_ref == Some("drain_valve") || device_type_lower == "stepper_motor.chinwe.emm5" {
        return Some(DeviceModelAsset::opensdl_usd("xyz-linear-stage", "1.0.0"));
    }
    None
}

pub fn apply_model_properties(props: &mut HashMap<String, Value>, model: &DeviceModelAsset) {
    if !model.is_valid() {
        return;
    }
    props
        .entry("model_asset".into())
        .or_insert_with(|| model.to_property_value());
    if let Some(registry) = &model.registry {
        props
            .entry("model_registry".into())
            .or_insert_with(|| Value::String(registry.clone()));
    }
    if let Some(manifest_digest) = &model.manifest_digest {
        props
            .entry("model_manifest_digest".into())
            .or_insert_with(|| Value::String(manifest_digest.clone()));
    }
    if let Some(preview_digest) = &model.preview_digest {
        props
            .entry("model_preview_digest".into())
            .or_insert_with(|| Value::String(preview_digest.clone()));
    }
}

fn is_valid_asset_part(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value != "."
        && !value.contains("..")
        && !value.chars().any(|ch| {
            ch.is_control() || ch.is_whitespace() || matches!(ch, '/' | '\\' | '?' | '#' | '%')
        })
}

fn is_valid_registry(value: &str) -> bool {
    if value.is_empty() || value.len() > 253 {
        return false;
    }
    let (host, port) = match value.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (value, None),
    };
    if host.is_empty()
        || !host.split('.').all(|label| {
            let bytes = label.as_bytes();
            !bytes.is_empty()
                && bytes[0].is_ascii_alphanumeric()
                && bytes[bytes.len() - 1].is_ascii_alphanumeric()
                && bytes
                    .iter()
                    .all(|byte| byte.is_ascii_alphanumeric() || *byte == b'-')
        })
    {
        return false;
    }
    match port {
        None => true,
        Some(raw_port) => {
            let bytes = raw_port.as_bytes();
            (1..=5).contains(&bytes.len())
                && (b'1'..=b'9').contains(&bytes[0])
                && bytes.iter().all(u8::is_ascii_digit)
                && raw_port.parse::<u16>().is_ok_and(|port| port >= 1)
        }
    }
}

fn is_valid_sha256_digest(value: &str) -> bool {
    value.len() == 71
        && value.starts_with("sha256:")
        && value[7..]
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_models_cover_known_hardware_and_return_none_for_unknown() {
        let cases = [
            ("elite.es66", None, "", Some(("elite-es66-robot", "1.0.0"))),
            (
                "custom.arm",
                Some("robot_arm"),
                "",
                Some(("elite-es66-robot", "1.0.0")),
            ),
            (
                "custom.arm",
                Some("robot"),
                "",
                Some(("elite-es66-robot", "1.0.0")),
            ),
            (
                "prcxi.sc9300",
                None,
                "",
                Some(("prcxi-sc9300-workstation", "1.0.0")),
            ),
            ("jialeme.qpcr", None, "", Some(("thermal-cycler", "1.1.0"))),
            (
                "onvif_camera_ptz",
                Some("camera"),
                "",
                Some(("onvif-ptz-camera", "1.0.0")),
            ),
            ("onvif_ptz", None, "", Some(("onvif-ptz-camera", "1.0.0"))),
            (
                "v4l2.depth_camera",
                Some("camera"),
                "",
                Some(("orbbec-gemini-335", "1.0.0")),
            ),
            (
                "camera",
                Some("camera"),
                "Orbbec Gemini 335",
                Some(("orbbec-gemini-335", "1.0.0")),
            ),
            (
                "stepper_motor.laiyu_xyz.X",
                None,
                "",
                Some(("xyz-linear-stage", "1.0.0")),
            ),
            (
                "stepper_motor.laiyu_xyz.Y",
                None,
                "",
                Some(("xyz-linear-stage", "1.0.0")),
            ),
            (
                "stepper_motor.laiyu_xyz.Z",
                None,
                "",
                Some(("xyz-linear-stage", "1.0.0")),
            ),
            ("pipette.sopa.YYQ", None, "", Some(("pipette", "1.1.0"))),
            ("pipette.custom.v2", None, "", Some(("pipette", "1.1.0"))),
            (
                "custom.device",
                Some("pipette"),
                "",
                Some(("pipette", "1.1.0")),
            ),
            (
                "syringe_pump.chinwe.pump1",
                None,
                "",
                Some(("syringe-pump", "1.1.0")),
            ),
            (
                "syringe_pump_with_valve.runze.SY03B-T06",
                None,
                "",
                Some(("syringe-pump", "1.1.0")),
            ),
            (
                "custom.pump",
                Some("syringe_pump"),
                "",
                Some(("syringe-pump", "1.1.0")),
            ),
            (
                "stepper_motor.chinwe.emm4",
                Some("stirrer"),
                "",
                Some(("heated-stirrer", "1.1.0")),
            ),
            (
                "heater_stirrer_dalong",
                None,
                "",
                Some(("heated-stirrer", "1.1.0")),
            ),
            (
                "stepper_motor.chinwe.emm5",
                None,
                "",
                Some(("xyz-linear-stage", "1.0.0")),
            ),
            (
                "custom.valve",
                Some("drain_valve"),
                "",
                Some(("xyz-linear-stage", "1.0.0")),
            ),
            ("sensor.chinwe.xkc", None, "", None),
            ("unknown.instrument", None, "Mystery box", None),
        ];

        for (device_type, role, description, expected) in cases {
            let model = default_model_for_device(device_type, role, description);
            assert_eq!(
                model
                    .as_ref()
                    .map(|item| (item.name.as_str(), item.version.as_str())),
                expected,
                "device_type={device_type} role={role:?} description={description}"
            );
            if let Some(asset) = model {
                assert_eq!(asset.namespace, "opensdl");
                assert_eq!(asset.format, ModelFormat::Usd);
                assert!(asset.is_valid());
            }
        }
    }

    #[test]
    fn model_asset_yaml_defaults_format_to_usd_and_rejects_unknown_fields() {
        let parsed: DeviceModelAsset =
            serde_yaml::from_str("namespace: opensdl\nname: pipette\nversion: 1.0.0\n").unwrap();
        assert_eq!(parsed.format, ModelFormat::Usd);
        assert!(parsed.is_valid());

        let glb: DeviceModelAsset = serde_yaml::from_str(
            "namespace: opensdl\nname: pipette\nversion: 1.0.0\nformat: glb\n",
        )
        .unwrap();
        assert_eq!(glb.format, ModelFormat::Glb);

        let gltf: DeviceModelAsset = serde_yaml::from_str(
            "namespace: opensdl\nname: pipette\nversion: 1.0.0\nformat: gltf\n",
        )
        .unwrap();
        assert_eq!(gltf.format, ModelFormat::Gltf);

        assert!(serde_yaml::from_str::<DeviceModelAsset>(
            "namespace: opensdl\nname: pipette\nversion: 1.0.0\nformat: obj\n"
        )
        .is_err());
        assert!(serde_yaml::from_str::<DeviceModelAsset>(
            "namespace: opensdl\nname: pipette\nversion: 1.0.0\nextra: nope\n"
        )
        .is_err());
    }

    #[test]
    fn validation_rejects_traversal_schemes_and_malformed_digests() {
        let valid_digest = format!("sha256:{}", "a".repeat(64));
        let mut valid = DeviceModelAsset::opensdl_usd("pipette", "1.0.0");
        valid.registry = Some("hub.liyanlabs.com:443".into());
        valid.manifest_digest = Some(valid_digest.clone());
        valid.preview_digest = Some(valid_digest);
        assert!(valid.is_valid());

        for bad_part in [
            "",
            "../escape",
            "..",
            ".",
            "a/b",
            r"a\b",
            "http://x",
            "a\0b",
            "a b",
            "a\nb",
            "a\x07b",
            "a?x=1",
            "a#frag",
            "a%2f",
        ] {
            let mut bad = DeviceModelAsset::opensdl_usd("pipette", "1.0.0");
            bad.name = bad_part.into();
            assert!(!bad.is_valid(), "should reject name {bad_part:?}");
        }

        for bad_reg in [
            "",
            "https://hub.liyanlabs.com",
            ":::",
            "..",
            "-bad-",
            "hub.-bad.com",
            "hub.bad-.com",
            "hub.example:0",
            "hub.example:0443",
            "hub.example:65536",
            "hub.example:99999",
            "hub.example:",
            "hub.example:443:80",
        ] {
            let mut bad_registry = DeviceModelAsset::opensdl_usd("pipette", "1.0.0");
            bad_registry.registry = Some(bad_reg.into());
            assert!(
                !bad_registry.is_valid(),
                "should reject registry {bad_reg:?}"
            );
        }

        let mut bad_digest = DeviceModelAsset::opensdl_usd("pipette", "1.0.0");
        bad_digest.manifest_digest = Some("sha256:short".into());
        assert!(!bad_digest.is_valid());
    }

    #[test]
    fn apply_model_properties_sets_model_asset_without_overwriting_existing_fields() {
        let manifest = format!("sha256:{}", "1".repeat(64));
        let preview = format!("sha256:{}", "2".repeat(64));
        let existing_manifest = format!("sha256:{}", "f".repeat(64));
        let model = DeviceModelAsset {
            namespace: "opensdl".into(),
            name: "pipette".into(),
            version: "1.2.3".into(),
            format: ModelFormat::Glb,
            registry: Some("hub.liyanlabs.com".into()),
            manifest_digest: Some(manifest),
            preview_digest: Some(preview.clone()),
        };
        let mut props = HashMap::from([(
            "model_manifest_digest".into(),
            Value::String(existing_manifest.clone()),
        )]);
        apply_model_properties(&mut props, &model);

        assert_eq!(
            props["model_asset"],
            json!({
                "namespace": "opensdl",
                "name": "pipette",
                "version": "1.2.3",
                "format": "glb",
            })
        );
        assert!(!props.contains_key("simulation_asset"));
        assert_eq!(props["model_registry"], "hub.liyanlabs.com");
        assert_eq!(props["model_manifest_digest"], existing_manifest);
        assert_eq!(props["model_preview_digest"], preview);
    }
}
