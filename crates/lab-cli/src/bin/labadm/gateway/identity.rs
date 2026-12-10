use std::collections::HashMap;

use osdl_core::media::{is_valid_media_path_name, onvif_camera::SNAPSHOT_SUBDIR};
use osdl_core::model_asset::{apply_model_properties, default_model_for_device};
use osdl_proto::v1 as pb;
use prost_types::{value::Kind, Struct};
use tonic::Status;

use crate::config::Id;

pub(super) fn split(routed_id: &str) -> Result<(Id, &str), Status> {
    let (worker, id) = routed_id
        .split_once(':')
        .filter(|(_, id)| !id.is_empty())
        .ok_or_else(|| Status::invalid_argument("expected worker:id"))?;
    let worker = worker
        .parse()
        .map_err(|_| Status::invalid_argument("invalid worker ID"))?;
    Ok((worker, id))
}

pub(super) fn qualify(worker: &Id, id: &mut String) {
    if !id.is_empty() {
        *id = format!("{worker}:{id}");
    }
}

pub(super) fn device(worker: &Id, device: &mut pb::Device) {
    properties(worker, &device.id, &mut device.properties);
    let is_simulation = device.adapter == osdl_core::adapter::simulation::PLATFORM
        || device.properties.as_ref().is_some_and(|props| {
            matches!(
                props.fields.get("simulation").and_then(|v| v.kind.as_ref()),
                Some(Kind::BoolValue(true))
            )
        });
    let has_asset = device.properties.as_ref().is_some_and(|props| {
        props.fields.contains_key("model_asset") || props.fields.contains_key("simulation_asset")
    });
    if !is_simulation && !has_asset {
        if let Some(model) = default_model_for_device(
            &device.device_type,
            device.role.as_deref(),
            &device.description,
        ) {
            let mut extra = HashMap::new();
            apply_model_properties(&mut extra, &model);
            let extra_struct = osdl_server::convert::hashmap_to_struct(&extra);
            let props = device.properties.get_or_insert_with(Struct::default);
            for (key, value) in extra_struct.fields {
                props.fields.entry(key).or_insert(value);
            }
        }
    }
    qualify(worker, &mut device.id);
    // This is a worker-local address, not an identifier used by the gateway.
    device.transport_id.clear();
}

pub(super) fn node(worker: &Id, node: &mut pb::Node) {
    qualify(worker, &mut node.node_id);
    if let Some(id) = &mut node.device_id {
        qualify(worker, id);
    }
}

pub(super) fn command_result(worker: &Id, result: &mut pb::CommandResult) {
    properties(worker, &result.device_id, &mut result.data);
    if let Some(fields) = result.data.as_mut().map(|data| &mut data.fields) {
        if let Some(Kind::StructValue(observation)) = fields
            .get_mut("properties")
            .and_then(|value| value.kind.as_mut())
        {
            project_properties(worker, &result.device_id, observation);
        }
        if let Some(Kind::StringValue(id)) = fields
            .get_mut("device_id")
            .and_then(|value| value.kind.as_mut())
        {
            if *id == result.device_id {
                qualify(worker, id);
            }
        }
    }
    qualify(worker, &mut result.device_id);
    // Caller-supplied command_id remains the correlation key.
}

pub(super) fn properties(worker: &Id, id: &str, properties: &mut Option<Struct>) {
    let Some(properties) = properties.as_mut() else {
        return;
    };
    project_properties(worker, id, properties);
}

fn project_properties(worker: &Id, id: &str, properties: &mut Struct) {
    for key in [
        "snapshot_url",
        "snapshot_source_uri",
        "snapshot_error",
        "ptz_move_error",
        "ptz_stop_error",
        "ptz_preset_goto_error",
    ] {
        properties.fields.remove(key);
    }
    if let Some(mut path) = properties.fields.remove("snapshot_path") {
        if let Some(Kind::StringValue(value)) = path.kind.as_mut() {
            if let Some(relative) = snapshot_relative(id, value) {
                *value = format!("{worker}:{relative}");
                properties.fields.insert("snapshot_path".into(), path);
            }
        }
    }
}

fn snapshot_relative(camera: &str, path: &str) -> Option<String> {
    // The worker snapshot layout is snapshots/<camera>/<capture-id>.jpg.
    // Retain only the worker-relative locator even when the worker reports
    // an absolute Unix or Windows path.
    let mut parts = path.rsplit(['/', '\\']);
    let file = parts.next()?;
    let parent = parts.next()?;
    if parent != camera || parts.next().is_some_and(|root| root != SNAPSHOT_SUBDIR) {
        return None;
    }
    let relative = format!("{parent}/{file}");
    snapshot_path(&relative).ok()?;
    Some(relative)
}

pub(super) fn snapshot_path(path: &str) -> Result<&str, Status> {
    let valid = path.split_once('/').is_some_and(|(camera, file)| {
        is_valid_media_path_name(camera)
            && file.strip_suffix(".jpg").is_some_and(|name| {
                (1..=20).contains(&name.len()) && name.bytes().all(|c| c.is_ascii_digit())
            })
    });
    if valid && path.len() <= 4096 {
        Ok(path)
    } else {
        Err(Status::invalid_argument("invalid snapshot locator"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osdl_server::convert::{json_to_struct, struct_to_json};
    use serde_json::json;

    #[test]
    fn colliding_ids_are_routed_by_the_first_colon() {
        for name in ["alpha", "beta"] {
            let worker = name.parse().unwrap();
            let mut id = "sim:lab:heater".into();
            qualify(&worker, &mut id);
            assert_eq!(id, format!("{name}:sim:lab:heater"));
            assert_eq!(split(&id).unwrap(), (worker, "sim:lab:heater"));
        }
        for invalid in ["heater", "alpha:", ":heater", "../alpha:heater"] {
            assert!(split(invalid).is_err());
        }
    }

    #[test]
    fn command_results_keep_the_callers_correlation_id() {
        let worker = "alpha".parse().unwrap();
        let mut result = pb::CommandResult {
            command_id: "client:123".into(),
            device_id: "sim:lab:heater".into(),
            data: Some(json_to_struct(
                &json!({"device_id": "sim:lab:heater", "timestamp": 123}),
            )),
            ..Default::default()
        };
        command_result(&worker, &mut result);
        assert_eq!(result.device_id, "alpha:sim:lab:heater");
        assert_eq!(result.command_id, "client:123");
        assert_eq!(
            struct_to_json(result.data.as_ref().unwrap())["device_id"],
            result.device_id
        );
    }

    #[test]
    fn snapshot_only_exposes_a_valid_worker_relative_locator() {
        for original in [
            "/home/service/snapshots/cam131/1234.jpg",
            r"C:\service\snapshots\cam131\1234.jpg",
            "cam131/1234.jpg",
        ] {
            let mut device = pb::Device {
                id: "cam131".into(),
                transport_id: "192.0.2.1:1234".into(),
                properties: Some(json_to_struct(&json!({
                    "snapshot_path": original,
                    "snapshot_source_uri": "http://camera.example/private",
                    "snapshot_url": "file:///private",
                    "snapshot_ok": true,
                    "ptz_move_error": "http://camera.example/control",
                }))),
                ..Default::default()
            };
            super::device(&"scienceol".parse().unwrap(), &mut device);
            assert!(device.transport_id.is_empty());
            assert_eq!(
                struct_to_json(device.properties.as_ref().unwrap()),
                json!({"snapshot_path": "scienceol:cam131/1234.jpg", "snapshot_ok": true})
            );
        }
    }

    #[test]
    fn snapshot_command_receipt_keeps_only_the_routed_locator() {
        let worker = "scienceol".parse().unwrap();
        let mut result = pb::CommandResult {
            command_id: "capture-1".into(),
            device_id: "cam131".into(),
            data: Some(json_to_struct(&json!({
                "device_id": "cam131",
                "timestamp": 1234,
                "properties": {
                    "snapshot_path": "/var/lib/opensdl/snapshots/cam131/1234.jpg",
                    "snapshot_url": "file:///private",
                    "snapshot_ok": true
                }
            }))),
            ..Default::default()
        };
        command_result(&worker, &mut result);
        assert_eq!(result.command_id, "capture-1");
        assert_eq!(
            struct_to_json(result.data.as_ref().unwrap()),
            json!({
                "device_id": "scienceol:cam131",
                "timestamp": 1234,
                "properties": {"snapshot_path": "scienceol:cam131/1234.jpg", "snapshot_ok": true}
            })
        );
    }

    #[test]
    fn invalid_snapshot_routes_and_noncanonical_upstream_paths_are_rejected() {
        for invalid in [
            "/cam131/1234.jpg",
            "cam.131/1234.jpg",
            "../cam131/1234.jpg",
            "cam131/../1234.jpg",
            r"cam131\1234.jpg",
            "cam131/1234.png",
            "cam131/1.jpg:stream",
        ] {
            assert!(snapshot_path(invalid).is_err(), "{invalid}");
        }
        assert!(snapshot_path("Cam_131-A/1234.jpg").is_ok());
        assert!(snapshot_relative("cam131", "/foo/snapshots/cam53/1234.jpg").is_none());
        assert!(snapshot_relative("cam131", "/foo/other/cam131/1234.jpg").is_none());
    }

    #[test]
    fn gateway_backfills_default_model_asset_for_legacy_workers_without_overwriting() {
        let worker = "lab-ctl".parse().unwrap();
        let mut legacy = pb::Device {
            id: "sc9300".into(),
            device_type: "prcxi.sc9300".into(),
            description: "PRCXI SC9300 workstation".into(),
            properties: None,
            ..Default::default()
        };
        super::device(&worker, &mut legacy);
        assert_eq!(legacy.id, "lab-ctl:sc9300");
        assert_eq!(
            struct_to_json(legacy.properties.as_ref().unwrap())["model_asset"],
            json!({
                "namespace": "opensdl",
                "name": "prcxi-sc9300-workstation",
                "version": "1.0.0",
                "format": "usd",
            })
        );

        let mut explicit = pb::Device {
            id: "arm".into(),
            device_type: "elite.es66".into(),
            properties: Some(json_to_struct(&json!({
                "model_asset": {
                    "namespace": "custom",
                    "name": "arm-override",
                    "version": "2.1.0",
                    "format": "glb",
                }
            }))),
            ..Default::default()
        };
        super::device(&worker, &mut explicit);
        assert_eq!(
            struct_to_json(explicit.properties.as_ref().unwrap())["model_asset"],
            json!({
                "namespace": "custom",
                "name": "arm-override",
                "version": "2.1.0",
                "format": "glb",
            })
        );

        let mut simulated = pb::Device {
            id: "sim-arm".into(),
            device_type: "elite.es66".into(),
            properties: Some(json_to_struct(&json!({
                "simulation_asset": {
                    "namespace": "lab",
                    "name": "custom-sim-arm",
                    "version": "1.0.0",
                }
            }))),
            ..Default::default()
        };
        super::device(&worker, &mut simulated);
        let simulated_props = struct_to_json(simulated.properties.as_ref().unwrap());
        assert!(simulated_props.get("model_asset").is_none());
        assert_eq!(
            simulated_props["simulation_asset"]["name"],
            "custom-sim-arm"
        );

        let mut cleared_sim = pb::Device {
            id: "sim-cleared".into(),
            device_type: "elite.es66".into(),
            adapter: osdl_core::adapter::simulation::PLATFORM.into(),
            properties: Some(json_to_struct(&json!({ "simulation": true }))),
            ..Default::default()
        };
        super::device(&worker, &mut cleared_sim);
        let cleared_props = struct_to_json(cleared_sim.properties.as_ref().unwrap());
        assert!(cleared_props.get("model_asset").is_none());
        assert!(cleared_props.get("simulation_asset").is_none());

        let mut unknown = pb::Device {
            id: "sensor".into(),
            device_type: "vendor.unknown".into(),
            properties: None,
            ..Default::default()
        };
        super::device(&worker, &mut unknown);
        assert!(unknown.properties.is_none());
    }
}
