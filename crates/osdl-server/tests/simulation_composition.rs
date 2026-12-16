use opensdl_assets::{pack_directory, AssetCache};

#[test]
fn hub_instruments_form_one_valid_world_with_distinct_devices_and_pinned_models() {
    let temp = tempfile::tempdir().unwrap();
    let cache = AssetCache::open(temp.path().join("cache")).unwrap();
    let sources = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/instruments");
    let mut references = Vec::new();
    use osdl_server::simulation_asset::SceneInstrument;
    for entry in std::fs::read_dir(sources).unwrap() {
        let source = entry.unwrap().path().join("package");
        if !source.join("asset.yaml").exists() {
            continue;
        }
        let layout = temp.path().join(format!("layout-{}", references.len()));
        let package = pack_directory(&source, &layout).unwrap();
        cache.import_layout(&layout).unwrap();
        references.push(SceneInstrument {
            id: format!("device-{}", references.len()),
            version: package.asset.metadata.version.clone(),
            position: [references.len() as f64, 0., 0.],
            rotation: [0., 1., 0.],
            parent: None,
            asset: format!(
                "hub.liyanlabs.com/opensdl/{}@{}",
                package.asset.metadata.name, package.manifest_digest
            ),
        });
    }
    assert_eq!(references.len(), 22);
    let world = osdl_server::simulation_asset::compose(
        &cache,
        &references,
        &temp.path().join("world"),
        "my-lab",
    )
    .unwrap();
    world.validate().unwrap();
    assert_eq!(world.world_id, "my-lab");
    assert_eq!(world.devices.len(), references.len());
    for device in &world.devices {
        assert!(device.asset_ref.is_some());
        assert!(device.properties["model_manifest_digest"]
            .as_str()
            .unwrap()
            .starts_with("sha256:"));
        assert!(device.model.is_some());
    }
    // The same immutable instrument may be instantiated twice without id collisions.
    let mut second = references[0].clone();
    second.id = "another".into();
    second.position = [0., 1., 2.];
    second.parent = Some(references[0].id.clone());
    let duplicated = osdl_server::simulation_asset::compose(
        &cache,
        &[references[0].clone(), second],
        &temp.path().join("duplicate"),
        "two",
    )
    .unwrap();
    assert_eq!(duplicated.devices[1].position, [0., 1., 2.]);
    assert_eq!(
        duplicated.devices[1].properties["rotation"],
        serde_json::json!([0., 1., 0.])
    );
    assert_eq!(
        duplicated.devices[1].properties["parent"],
        serde_json::json!(format!("sim:two:{}", references[0].id))
    );
    assert_ne!(duplicated.devices[0].id, duplicated.devices[1].id);
    assert_ne!(
        duplicated.devices[0].position,
        duplicated.devices[1].position
    );
    assert!(osdl_server::simulation_asset::compose(
        &cache,
        &[],
        &temp.path().join("empty"),
        "empty"
    )
    .is_err());
    assert!(osdl_server::simulation_asset::compose(
        &cache,
        &[SceneInstrument {
            asset: "hub.liyanlabs.com/lab/test:latest".into(),
            ..references[0].clone()
        }],
        &temp.path().join("mutable"),
        "mutable"
    )
    .is_err());
}

#[tokio::test]
async fn rejected_composition_transitions_simulation_to_error_and_recovers_after_edit() {
    use osdl_core::config::OsdlConfig;
    use osdl_proto::v1::{
        simulation_server::Simulation, simulation_status, update_scene_request, GetSceneRequest,
        ListDevicesRequest, SceneInstrument as PbSceneInstrument, SceneInstrumentList, ScenePatch,
        StartSimulationRequest, StopSimulationRequest, UpdateSceneRequest, Vec3,
    };
    use osdl_server::authorization::Authorizer;
    use osdl_server::simulation_plane::{SimulationPlane, SimulationService};
    use serde_json::json;
    use std::fs;
    use std::sync::Arc;
    use tokio::sync::watch;
    use tonic::{Code, Request};

    let data = tempfile::tempdir().unwrap();
    let cache = AssetCache::open(data.path().join("assets")).unwrap();
    let package = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/instruments/analytical-balance/package");
    let import = |source: &std::path::Path, layout: &str| {
        let layout = data.path().join(layout);
        let digest = pack_directory(source, &layout).unwrap().manifest_digest;
        cache.import_layout(&layout).unwrap();
        digest
    };
    let digest = import(&package, "layout-1");
    let variant = data.path().join("variant");
    cache
        .lock()
        .unwrap()
        .materialize_package(&digest, &variant)
        .unwrap();
    let config = variant.join("source/world.yaml");
    let mut definition: serde_json::Value =
        serde_json::from_slice(&fs::read(&config).unwrap()).unwrap();
    definition["samples"][0]["mass_kg"] = json!(0.05);
    fs::write(config, serde_json::to_vec(&definition).unwrap()).unwrap();
    let other = import(&variant, "layout-2");
    let instrument = |id: &str, digest: &str| PbSceneInstrument {
        id: id.into(),
        asset: format!("hub.liyanlabs.com/opensdl/analytical-balance@{digest}"),
        version: "1.2.0".into(),
        position: Some(Vec3 {
            x: 0.0,
            y: 0.0,
            z: 0.0,
        }),
        rotation: Some(Vec3 {
            x: 0.0,
            y: 0.0,
            z: 0.0,
        }),
        parent: None,
    };
    let mut engine = osdl_core::OsdlEngine::new(
        OsdlConfig {
            simulation: None,
            mqtt: None,
            data_dir: Some(data.path().to_owned()),
            ..Default::default()
        },
        vec![],
    );
    let handle = engine.handle();
    let task = tokio::spawn(async move { engine.run().await });
    let (shutdown_tx, _shutdown_rx) = watch::channel(false);
    let plane = Arc::new(
        SimulationPlane::open(
            data.path(),
            "lab",
            "https://hub.liyanlabs.com",
            Arc::new(shutdown_tx),
        )
        .unwrap(),
    );
    let service = SimulationService::new(plane.clone(), Authorizer::ProtectedLocal);

    let initial = service
        .get_scene(Request::new(GetSceneRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    let conflicting = service
        .update_scene(Request::new(UpdateSceneRequest {
            scene_id: Some(initial.id.clone()),
            expected_revision: initial.revision,
            change: Some(update_scene_request::Change::Patch(ScenePatch {
                name: None,
                description: None,
                room: None,
                instruments: Some(SceneInstrumentList {
                    items: vec![instrument("balance", &digest), instrument("other", &other)],
                }),
            })),
        }))
        .await
        .unwrap()
        .into_inner()
        .scene
        .unwrap();
    let err = service
        .start_simulation(Request::new(StartSimulationRequest { scene_id: None }))
        .await
        .unwrap_err();
    assert_eq!(err.code(), Code::FailedPrecondition);
    assert!(
        err.message().contains("conflicting sample fixture"),
        "{err}"
    );
    assert_eq!(plane.status().state, simulation_status::State::Error as i32);
    assert!(plane
        .status()
        .error_message
        .contains("conflicting sample fixture"));

    service
        .update_scene(Request::new(UpdateSceneRequest {
            scene_id: Some(conflicting.id),
            expected_revision: conflicting.revision,
            change: Some(update_scene_request::Change::Patch(ScenePatch {
                name: None,
                description: None,
                room: None,
                instruments: Some(SceneInstrumentList {
                    items: vec![instrument("balance", &digest), instrument("other", &digest)],
                }),
            })),
        }))
        .await
        .unwrap();
    let started = service
        .start_simulation(Request::new(StartSimulationRequest { scene_id: None }))
        .await
        .unwrap()
        .into_inner();
    assert_eq!(started.state, simulation_status::State::Running as i32);
    assert_eq!(started.device_count, 2);
    let sim_devices = service
        .list_simulation_devices(Request::new(ListDevicesRequest::default()))
        .await
        .unwrap()
        .into_inner()
        .devices;
    assert_eq!(sim_devices.len(), 2);
    assert!(handle.list_devices().await.is_empty());

    service
        .stop_simulation(Request::new(StopSimulationRequest {}))
        .await
        .unwrap();
    plane.shutdown().await;
    handle.request_stop();
    task.await.unwrap();
}
#[test]
fn scene_definition_rejects_missing_and_cyclic_parents() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("scene.json");
    for parents in [
        vec![("first", "missing")],
        vec![("first", "second"), ("second", "first")],
    ] {
        let instruments = parents
            .into_iter()
            .map(|(id, parent)| {
                serde_json::json!({"id":id, "asset":"asset", "version":"1", "position":[0, 0, 0],
                "rotation":[0, 0, 0], "parent":parent})
            })
            .collect::<Vec<_>>();
        std::fs::write(
            &path,
            serde_json::json!({"name":"Lab", "instruments":instruments}).to_string(),
        )
        .unwrap();
        assert!(osdl_server::simulation_asset::SceneDefinition::read(&path).is_err());
    }
}
