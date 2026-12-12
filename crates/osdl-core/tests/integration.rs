use osdl_core::adapter::unilabos::UniLabOsAdapter;
use osdl_core::adapter::ProtocolAdapter;
use osdl_core::driver::registry::DriverRegistry;
use osdl_core::protocol::DeviceCommand;

#[test]
fn test_load_registry() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    let result = adapter.load_registry("../../registry/unilabos");
    assert!(result.is_ok(), "Failed to load registry: {:?}", result);

    let matched = adapter.match_hardware("heater_stirrer_dalong");
    assert!(matched.is_some(), "Should match heater_stirrer_dalong");

    let m = matched.unwrap();
    assert_eq!(m.device_type, "heater_stirrer_dalong");
    assert!(!m.actions.is_empty(), "Should have actions");

    let action_names: Vec<&str> = m.actions.iter().map(|a| a.name.as_str()).collect();
    assert!(action_names.contains(&"set_temperature"));
    assert!(action_names.contains(&"set_stir_speed"));
    assert!(action_names.contains(&"stop"));
}

#[test]
fn test_bus_config_round_trips_and_device_types_resolve() {
    use osdl_core::config::{BusConfig, BusDeviceConfig};

    // Simulate a user configuration containing one bus
    // fronted by a Runze pump hardware_id, five real devices behind it.
    let yaml = r#"
match_hardware_id: syringe_pump_with_valve.runze.SY03B-T06
devices:
  - local_id: pump-1
    device_type: syringe_pump.chinwe.pump1
    role: syringe_pump
  - local_id: pump-2
    device_type: syringe_pump.chinwe.pump2
    role: syringe_pump
  - local_id: pump-3
    device_type: syringe_pump.chinwe.pump3
    role: syringe_pump
  - local_id: motor-4
    device_type: stepper_motor.chinwe.emm4
    role: stirrer
    description: Overrides the registry description
  - local_id: motor-5
    device_type: stepper_motor.chinwe.emm5
    role: drain_valve
"#;
    let bus: BusConfig = serde_yaml::from_str(yaml).expect("valid bus yaml");
    assert_eq!(bus.devices.len(), 5);

    // Optional fields survive the round-trip.
    let motor4: &BusDeviceConfig = bus
        .devices
        .iter()
        .find(|d| d.local_id == "motor-4")
        .unwrap();
    assert_eq!(motor4.role.as_deref(), Some("stirrer"));
    assert_eq!(
        motor4.description.as_deref(),
        Some("Overrides the registry description")
    );

    // Every referenced device_type has to resolve against the registry, or
    // the engine's register_bus_devices would log a warn and skip it —
    // which is exactly the config typo we want this test to catch.
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();
    for entry in &bus.devices {
        assert!(
            adapter.match_hardware(&entry.device_type).is_some(),
            "device_type '{}' from bus manifest not found in registry",
            entry.device_type
        );
    }
}

#[test]
fn test_unknown_hardware() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    let matched = adapter.match_hardware("nonexistent_device_xyz");
    assert!(matched.is_none(), "Should not match unknown hardware");
}

#[test]
fn test_engine_creation() {
    use osdl_core::config::{AdapterConfig, MqttConfig, OsdlConfig};
    use osdl_core::{EventStore, OsdlEngine, OsdlStatus};

    let config = OsdlConfig {
        mqtt: Some(MqttConfig::default()),
        adapters: vec![AdapterConfig {
            adapter_type: "unilabos".into(),
            registry_path: Some("../../registry/unilabos".into()),
        }],
        espnow_dongles: vec![],
        buses: vec![],
        ..Default::default()
    };

    let store = EventStore::in_memory().unwrap();
    let adapters: Vec<Box<dyn ProtocolAdapter>> = vec![Box::new(UniLabOsAdapter::new(
        DriverRegistry::with_builtins(),
    ))];
    let engine = OsdlEngine::new(config, adapters).with_store(store);

    assert_eq!(engine.status(), OsdlStatus::Disconnected);
    let _rx = engine.subscribe_events();
}

#[tokio::test]
async fn test_simulation_world_uses_the_device_contract() {
    use osdl_core::adapter::simulation::SimulationAdapter;
    use osdl_core::config::{OsdlConfig, SimulationConfig};
    use osdl_core::event::OsdlEvent;
    use osdl_core::{EventStore, OsdlEngine};

    let config = OsdlConfig {
        mqtt: None,
        simulation: Some(SimulationConfig::default()),
        ..Default::default()
    };
    let adapters: Vec<Box<dyn ProtocolAdapter>> = vec![Box::new(SimulationAdapter::new())];
    let mut engine = OsdlEngine::new(config, adapters).with_store(EventStore::in_memory().unwrap());
    let handle = engine.handle();
    let mut events = handle.subscribe_events();
    let task = tokio::spawn(async move { engine.run().await });

    let device = tokio::time::timeout(std::time::Duration::from_secs(1), async {
        loop {
            if let Some(device) = handle.get_device("sim:lab-sim:heater-1").await {
                break device;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("simulation device registered");
    assert_eq!(device.adapter, "simulation");
    assert_eq!(device.role.as_deref(), Some("heater"));
    assert!(device.actions.iter().any(|action| action.name == "reset"));

    let result = handle
        .send_command(osdl_core::protocol::DeviceCommand {
            command_id: "simulation-command".into(),
            device_id: device.id.clone(),
            action: "set_temperature".into(),
            params: serde_json::json!({"temperature": 80.0}),
        })
        .await
        .expect("simulation command");
    assert_eq!(result.status, osdl_core::protocol::CommandStatus::Succeeded);

    let status = tokio::time::timeout(std::time::Duration::from_secs(1), async {
        loop {
            if let Ok(OsdlEvent::DeviceStatus(status)) = events.recv().await {
                if status.device_id == device.id
                    && status.properties.get("target_temperature") == Some(&serde_json::json!(80.0))
                {
                    break status;
                }
            }
        }
    })
    .await
    .expect("simulation status");
    assert_eq!(status.properties["simulation"], serde_json::json!(true));
    let snapshot = handle.get_device(&device.id).await.unwrap();
    assert!(snapshot.properties_timestamp_ms >= status.timestamp);
    assert!(snapshot.properties_timestamp_ms > 0);
    assert_eq!(
        snapshot.properties["target_temperature"],
        serde_json::json!(80.0)
    );

    // A fresh snapshot must lose a property that the simulator stopped reporting.
    for (action, params) in [
        (
            "set_asset",
            serde_json::json!({"namespace":"lab","name":"heater"}),
        ),
        ("clear_asset", serde_json::json!({})),
    ] {
        handle
            .send_command(DeviceCommand {
                command_id: action.into(),
                device_id: device.id.clone(),
                action: action.into(),
                params,
            })
            .await
            .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(1), async {
            loop {
                if let Ok(OsdlEvent::DeviceStatus(s)) = events.recv().await {
                    if s.device_id == device.id && s.properties["last_action"] == action {
                        break;
                    }
                }
            }
        })
        .await
        .unwrap();
        assert_eq!(
            handle
                .get_device(&device.id)
                .await
                .unwrap()
                .properties
                .contains_key("simulation_asset"),
            action == "set_asset"
        );
    }

    // One cutover changes membership and poses together; a delete-only edit also updates Status.
    let mut next = SimulationConfig::default();
    next.devices.truncate(1);
    let mut still = next.devices[0].clone();
    still.id = "bench".into();
    still.device_type = "simulation.static".into();
    still.actions.clear();
    next.devices.push(still);
    let poses: Vec<_> = next
        .devices
        .iter()
        .enumerate()
        .map(|(i, d)| osdl_core::simulation::world::DevicePose {
            id: d.id.clone(),
            position: [i as f64 + 1., 0., 0.],
            rotation: [0.; 3],
            parent: None,
        })
        .collect();
    handle
        .apply_simulation_scene(2, Some(&next), &poses)
        .await
        .unwrap();
    for pose in &poses {
        let d = handle
            .get_device(&format!("sim:lab-sim:{}", pose.id))
            .await
            .unwrap();
        assert_eq!(d.properties["position"], serde_json::json!(pose.position));
        assert_eq!(d.properties["scene_revision"], 2);
    }
    assert!(handle
        .get_device("sim:lab-sim:bench")
        .await
        .unwrap()
        .actions
        .is_empty());
    let reset = handle
        .send_command(DeviceCommand {
            command_id: "reset-static".into(),
            device_id: "sim:lab-sim:bench".into(),
            action: "reset".into(),
            params: serde_json::json!({}),
        })
        .await
        .unwrap();
    assert_eq!(reset.status, osdl_core::protocol::CommandStatus::Failed);
    next.devices.pop();
    handle
        .apply_simulation_scene(3, Some(&next), &poses[..1])
        .await
        .unwrap();
    assert!(handle.get_device("sim:lab-sim:bench").await.is_none());
    assert!(handle
        .apply_simulation_scene(2, None, &poses[..1])
        .await
        .is_err());
    assert!(matches!(
        handle.status(),
        osdl_core::OsdlStatus::Connected {
            device_count: 1,
            ..
        }
    ));

    handle.request_stop();
    task.await.expect("engine task");
}

#[tokio::test]
async fn test_stop_requested_before_run_is_retained() {
    use osdl_core::config::OsdlConfig;
    use osdl_core::{OsdlEngine, OsdlStatus};

    let mut engine = OsdlEngine::new(OsdlConfig::default(), vec![]);
    let handle = engine.handle();
    // `lab serve` requests a stop when its control service fails to start,
    // which can happen before the spawned engine subscribes.
    handle.request_stop();
    tokio::time::timeout(std::time::Duration::from_secs(2), engine.run())
        .await
        .expect("engine stops for a request made before run()");
    assert_eq!(handle.status(), OsdlStatus::Disconnected);
}

#[test]
fn test_event_store_logging() {
    use osdl_core::event::OsdlEvent;
    use osdl_core::protocol::{DeviceCommand, DeviceStatus};
    use osdl_core::EventStore;
    use std::collections::HashMap;

    let store = EventStore::in_memory().unwrap();

    // Log an event
    let status = DeviceStatus {
        device_id: "node-01:heater".into(),
        timestamp: 1000,
        properties: {
            let mut m = HashMap::new();
            m.insert("temperature".into(), serde_json::json!(25.3));
            m
        },
    };
    store.log_event(&OsdlEvent::DeviceStatus(status));

    // Log a command
    let cmd = DeviceCommand {
        command_id: "cmd-001".into(),
        device_id: "node-01:heater".into(),
        action: "set_temperature".into(),
        params: serde_json::json!({"temperature": 80}),
    };
    store.log_command(&cmd);

    // Log serial bytes
    store.log_serial("node-01", "tx", &[0xFE, 0xB1, 0x01, 0x50]);
    store.log_serial("node-01", "rx", &[0xFE, 0xB2, 0x00, 0x19]);

    // Query events
    let events = store.query_events(Some("device_status"), None, None, 10);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].event_type, "device_status");
    assert!(events[0].payload.contains("temperature"));

    // Query serial log
    let serial = store.query_serial("node-01", None, 10);
    assert_eq!(serial.len(), 2);
    assert_eq!(serial[0].direction, "tx");
    assert_eq!(serial[0].bytes, vec![0xFE, 0xB1, 0x01, 0x50]);
    assert_eq!(serial[1].direction, "rx");
}

#[test]
fn test_event_store_query_filters() {
    use osdl_core::event::OsdlEvent;
    use osdl_core::protocol::Device;
    use osdl_core::EventStore;

    let store = EventStore::in_memory().unwrap();

    // Log multiple event types
    let device = Device {
        id: "node-01:heater".into(),
        transport_id: "node-01".into(),
        device_type: "heater_stirrer_dalong".into(),
        adapter: "unilabos".into(),
        description: "test".into(),
        online: true,
        properties: Default::default(),
        properties_timestamp_ms: 1730000000123,
        actions: vec![],
        role: None,
        model: None,
    };
    store.log_event(&OsdlEvent::DeviceOnline(device));
    store.log_event(&OsdlEvent::DeviceOffline {
        device_id: "node-01:heater".into(),
    });
    store.log_event(&OsdlEvent::UnknownNode {
        node_id: "node-99".into(),
        hardware_id: "mystery".into(),
    });

    // All events
    let all = store.query_events(None, None, None, 100);
    assert_eq!(all.len(), 3);

    // Filter by type
    let online = store.query_events(Some("device_online"), None, None, 100);
    assert_eq!(online.len(), 1);

    let unknown = store.query_events(Some("unknown_node"), None, None, 100);
    assert_eq!(unknown.len(), 1);
    assert!(unknown[0].payload.contains("mystery"));
}

#[test]
fn test_runze_pump_via_adapter() {
    use osdl_core::adapter::unilabos::UniLabOsAdapter;
    use osdl_core::adapter::ProtocolAdapter;
    use osdl_core::protocol::DeviceCommand;

    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // Match the T06 pump
    let matched = adapter.match_hardware("syringe_pump_with_valve.runze.SY03B-T06");
    assert!(matched.is_some(), "Should match Runze SY03B-T06");
    let m = matched.unwrap();
    assert!(m.actions.iter().any(|a| a.name == "initialize"));
    assert!(m.actions.iter().any(|a| a.name == "set_position"));
    assert!(m.actions.iter().any(|a| a.name == "set_valve_position"));

    // Encode initialize command
    let cmd = DeviceCommand {
        command_id: "cmd-001".into(),
        device_id: "pump-01".into(),
        action: "initialize".into(),
        params: serde_json::json!({}),
    };
    let bytes = adapter
        .encode_command("syringe_pump_with_valve.runze.SY03B-T06", &cmd)
        .unwrap();
    assert_eq!(bytes, b"/1ZR\r\n");

    // Encode set_position
    let cmd = DeviceCommand {
        command_id: "cmd-002".into(),
        device_id: "pump-01".into(),
        action: "set_position".into(),
        params: serde_json::json!({"position": 12.5}),
    };
    let bytes = adapter
        .encode_command("syringe_pump_with_valve.runze.SY03B-T06", &cmd)
        .unwrap();
    assert_eq!(bytes, b"/1A3000R\r\n");

    // Decode a response
    let props = adapter
        .decode_response("syringe_pump_with_valve.runze.SY03B-T06", b"`3000\n")
        .unwrap();
    assert_eq!(props["status"], "Idle");
    assert_eq!(props["position"], 12.5);

    // T08 should also work
    let matched = adapter.match_hardware("syringe_pump_with_valve.runze.SY03B-T08");
    assert!(matched.is_some(), "Should match Runze SY03B-T08");
}

// === Laiyu XYZ Pipette Station ===

#[test]
fn test_laiyu_xyz_registry_load() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // All 3 axes + pipette should be loaded
    for dt in [
        "stepper_motor.laiyu_xyz.X",
        "stepper_motor.laiyu_xyz.Y",
        "stepper_motor.laiyu_xyz.Z",
        "pipette.sopa.YYQ",
    ] {
        let m = adapter.match_hardware(dt);
        assert!(m.is_some(), "Should match {}", dt);
    }

    // X axis should have the right actions
    let m = adapter.match_hardware("stepper_motor.laiyu_xyz.X").unwrap();
    let names: Vec<&str> = m.actions.iter().map(|a| a.name.as_str()).collect();
    assert!(names.contains(&"get_status"));
    assert!(names.contains(&"move_to_position"));
    assert!(names.contains(&"start_motion"));
    assert!(names.contains(&"enable"));
    assert!(names.contains(&"home"));
}

#[test]
fn test_laiyu_xyz_encode_via_adapter() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // X axis (slave 1): get_status → Modbus read registers
    let cmd = DeviceCommand {
        command_id: "t1".into(),
        device_id: "xyz-x".into(),
        action: "get_status".into(),
        params: serde_json::json!({}),
    };
    let bytes = adapter
        .encode_command("stepper_motor.laiyu_xyz.X", &cmd)
        .unwrap();
    assert_eq!(bytes[0], 1); // slave 1
    assert_eq!(bytes[1], 0x03); // read registers
    assert_eq!(bytes.len(), 8); // Modbus frame

    // Y axis (slave 2): same command, different slave
    let bytes = adapter
        .encode_command("stepper_motor.laiyu_xyz.Y", &cmd)
        .unwrap();
    assert_eq!(bytes[0], 2); // slave 2

    // Z axis (slave 3)
    let bytes = adapter
        .encode_command("stepper_motor.laiyu_xyz.Z", &cmd)
        .unwrap();
    assert_eq!(bytes[0], 3); // slave 3
}

#[test]
fn test_laiyu_xyz_decode_via_adapter() {
    use osdl_core::driver::util::modbus_rtu;

    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // Simulate X axis status response: standby, pos=2048, speed=0, emergency=0, current=50
    let mut frame = vec![
        0x01, 0x03, 12, 0x00, 0x00, // status = standby
        0x00, 0x00, // pos_high
        0x08, 0x00, // pos_low = 2048
        0x00, 0x00, // speed
        0x00, 0x00, // emergency
        0x00, 0x32, // current = 50
    ];
    let crc = modbus_rtu::crc16(&frame);
    frame.extend_from_slice(&crc);

    let props = adapter
        .decode_response("stepper_motor.laiyu_xyz.X", &frame)
        .unwrap();
    assert_eq!(props["axis"], "X");
    assert_eq!(props["status"], "standby");
    assert_eq!(props["position_steps"], 2048);

    // Same frame should NOT decode for Y axis (slave 2, but frame has slave 1)
    let props = adapter.decode_response("stepper_motor.laiyu_xyz.Y", &frame);
    assert!(
        props.is_none(),
        "Slave 1 frame should not decode for Y (slave 2)"
    );
}

#[test]
fn test_sopa_pipette_via_adapter() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // Aspirate 200 uL
    let cmd = DeviceCommand {
        command_id: "t2".into(),
        device_id: "pip".into(),
        action: "aspirate".into(),
        params: serde_json::json!({"volume": 200.0}),
    };
    let bytes = adapter.encode_command("pipette.sopa.YYQ", &cmd).unwrap();
    assert!(bytes.starts_with(b"/4P200E"));

    // Query tip
    let cmd = DeviceCommand {
        command_id: "t3".into(),
        device_id: "pip".into(),
        action: "query_tip".into(),
        params: serde_json::json!({}),
    };
    let bytes = adapter.encode_command("pipette.sopa.YYQ", &cmd).unwrap();
    assert!(bytes.starts_with(b"/4Q28E"));
}

// === ChinWe Separator Station ===

#[test]
fn test_chinwe_registry_load() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // All 6 devices should be loaded
    for dt in [
        "syringe_pump.chinwe.pump1",
        "syringe_pump.chinwe.pump2",
        "syringe_pump.chinwe.pump3",
        "stepper_motor.chinwe.emm4",
        "stepper_motor.chinwe.emm5",
        "sensor.chinwe.xkc",
    ] {
        let m = adapter.match_hardware(dt);
        assert!(m.is_some(), "Should match {}", dt);
    }
}

#[test]
fn test_chinwe_pump_line_ending() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // ChinWe pump uses \r (not \r\n)
    let cmd = DeviceCommand {
        command_id: "t4".into(),
        device_id: "p1".into(),
        action: "initialize".into(),
        params: serde_json::json!({}),
    };
    let bytes = adapter
        .encode_command("syringe_pump.chinwe.pump1", &cmd)
        .unwrap();
    assert_eq!(bytes, b"/1ZR\r");

    // Pump 2 has address "2"
    let bytes = adapter
        .encode_command("syringe_pump.chinwe.pump2", &cmd)
        .unwrap();
    assert_eq!(bytes, b"/2ZR\r");

    // Pump 3 has address "3"
    let bytes = adapter
        .encode_command("syringe_pump.chinwe.pump3", &cmd)
        .unwrap();
    assert_eq!(bytes, b"/3ZR\r");
}

#[test]
fn test_chinwe_emm_encode_via_adapter() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // Motor 4: enable
    let cmd = DeviceCommand {
        command_id: "t5".into(),
        device_id: "m4".into(),
        action: "enable".into(),
        params: serde_json::json!({"enable": true}),
    };
    let bytes = adapter
        .encode_command("stepper_motor.chinwe.emm4", &cmd)
        .unwrap();
    assert_eq!(bytes, vec![4, 0xF3, 0xAB, 1, 0, 0x6B]);

    // Motor 5: enable → device_id should be 5
    let bytes = adapter
        .encode_command("stepper_motor.chinwe.emm5", &cmd)
        .unwrap();
    assert_eq!(bytes[0], 5);

    // Motor 4: stop
    let cmd = DeviceCommand {
        command_id: "t6".into(),
        device_id: "m4".into(),
        action: "stop".into(),
        params: serde_json::json!({}),
    };
    let bytes = adapter
        .encode_command("stepper_motor.chinwe.emm4", &cmd)
        .unwrap();
    assert_eq!(bytes, vec![4, 0xFE, 0x98, 0, 0x6B]);
}

#[test]
fn test_chinwe_emm_decode_routing() {
    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // Position response from device 4
    let response = vec![4, 0x32, 0, 0x00, 0x00, 0x03, 0xE8, 0x6B];

    // Should decode for motor 4
    let props = adapter
        .decode_response("stepper_motor.chinwe.emm4", &response)
        .unwrap();
    assert_eq!(props["position"], 1000);

    // Should NOT decode for motor 5 (wrong device_id)
    let props = adapter.decode_response("stepper_motor.chinwe.emm5", &response);
    assert!(props.is_none());
}

#[test]
fn test_chinwe_xkc_via_adapter() {
    use osdl_core::driver::util::modbus_rtu;

    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // Encode read_level → Modbus read registers from slave 6
    let cmd = DeviceCommand {
        command_id: "t7".into(),
        device_id: "xkc".into(),
        action: "read_level".into(),
        params: serde_json::json!({}),
    };
    let bytes = adapter.encode_command("sensor.chinwe.xkc", &cmd).unwrap();
    assert_eq!(bytes[0], 6); // slave 6
    assert_eq!(bytes[1], 0x03); // read registers

    // Decode response: RSSI=500 (above threshold 300 → level=true)
    let mut frame = vec![0x06, 0x03, 0x04, 0x00, 0x00, 0x01, 0xF4];
    let crc = modbus_rtu::crc16(&frame);
    frame.extend_from_slice(&crc);

    let props = adapter
        .decode_response("sensor.chinwe.xkc", &frame)
        .unwrap();
    assert_eq!(props["rssi"], 500);
    assert_eq!(props["level"], true);
}

#[test]
fn test_shared_bus_decode_isolation() {
    use osdl_core::driver::util::modbus_rtu;

    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    // A Modbus response from slave 1 (Laiyu X axis)
    let mut frame = vec![
        0x01, 0x03, 12, 0x00, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x32,
    ];
    let crc = modbus_rtu::crc16(&frame);
    frame.extend_from_slice(&crc);

    // Should decode for X (slave 1) but not Y (slave 2), Z (slave 3), or XKC (slave 6)
    assert!(adapter
        .decode_response("stepper_motor.laiyu_xyz.X", &frame)
        .is_some());
    assert!(adapter
        .decode_response("stepper_motor.laiyu_xyz.Y", &frame)
        .is_none());
    assert!(adapter
        .decode_response("stepper_motor.laiyu_xyz.Z", &frame)
        .is_none());
    assert!(adapter
        .decode_response("sensor.chinwe.xkc", &frame)
        .is_none());

    // An Emm frame for device 4 should not decode as Modbus
    let emm_frame = vec![4, 0x32, 0, 0x00, 0x00, 0x03, 0xE8, 0x6B];
    assert!(adapter
        .decode_response("stepper_motor.laiyu_xyz.X", &emm_frame)
        .is_none());
    assert!(adapter
        .decode_response("stepper_motor.chinwe.emm4", &emm_frame)
        .is_some());
    assert!(adapter
        .decode_response("stepper_motor.chinwe.emm5", &emm_frame)
        .is_none());
}

#[test]
fn test_unilabos_registry_declares_standard_model_assets() {
    use osdl_core::model_asset::{default_model_for_device, ModelFormat};
    use std::path::Path;

    let mut adapter = UniLabOsAdapter::new(DriverRegistry::with_builtins());
    adapter.load_registry("../../registry/unilabos").unwrap();

    let canonical_package_version = |slug: &str| -> String {
        for group in ["hardware", "instruments"] {
            let manifest_path = format!("../../assets/{group}/{slug}/package/asset.yaml");
            if Path::new(&manifest_path).exists() {
                let raw = std::fs::read_to_string(&manifest_path)
                    .unwrap_or_else(|err| panic!("failed to read {manifest_path}: {err}"));
                let parsed: serde_json::Value = serde_json::from_str(&raw)
                    .unwrap_or_else(|err| panic!("failed to parse {manifest_path}: {err}"));
                return parsed["metadata"]["version"]
                    .as_str()
                    .unwrap_or_else(|| panic!("missing metadata.version in {manifest_path}"))
                    .to_string();
            }
        }
        panic!("no canonical VirtualAsset manifest found for opensdl/{slug}");
    };

    let expected = [
        (
            "stepper_motor.laiyu_xyz.X",
            Some(("xyz-linear-stage", "1.0.0")),
        ),
        (
            "stepper_motor.laiyu_xyz.Y",
            Some(("xyz-linear-stage", "1.0.0")),
        ),
        (
            "stepper_motor.laiyu_xyz.Z",
            Some(("xyz-linear-stage", "1.0.0")),
        ),
        ("pipette.sopa.YYQ", Some(("pipette", "1.1.0"))),
        ("syringe_pump.chinwe.pump1", Some(("syringe-pump", "1.1.0"))),
        ("syringe_pump.chinwe.pump2", Some(("syringe-pump", "1.1.0"))),
        ("syringe_pump.chinwe.pump3", Some(("syringe-pump", "1.1.0"))),
        (
            "stepper_motor.chinwe.emm4",
            Some(("heated-stirrer", "1.1.0")),
        ),
        (
            "stepper_motor.chinwe.emm5",
            Some(("xyz-linear-stage", "1.0.0")),
        ),
        (
            "syringe_pump_with_valve.runze.SY03B-T06",
            Some(("syringe-pump", "1.1.0")),
        ),
        (
            "syringe_pump_with_valve.runze.SY03B-T08",
            Some(("syringe-pump", "1.1.0")),
        ),
        ("heater_stirrer_dalong", Some(("heated-stirrer", "1.1.0"))),
        ("sensor.chinwe.xkc", None),
    ];

    for (device_type, expected_model) in expected {
        let matched = adapter
            .match_hardware(device_type)
            .unwrap_or_else(|| panic!("expected registry match for {device_type}"));
        assert_eq!(
            matched
                .model
                .as_ref()
                .map(|model| (model.name.as_str(), model.version.as_str())),
            expected_model,
            "device_type={device_type}"
        );
        if let Some(model) = matched.model {
            assert_eq!(model.namespace, "opensdl");
            assert_eq!(model.version, canonical_package_version(&model.name));
            assert_eq!(model.format, ModelFormat::Usd);
            assert!(model.is_valid());
        }
    }

    for (device_type, role, description) in [
        ("elite.es66", None, ""),
        ("prcxi.sc9300", None, ""),
        ("jialeme.qpcr", None, ""),
        ("onvif_camera_ptz", Some("camera"), ""),
        ("v4l2.depth_camera", Some("camera"), ""),
        ("stepper_motor.laiyu_xyz.X", None, ""),
        ("pipette.sopa.YYQ", None, ""),
        ("syringe_pump.chinwe.pump1", None, ""),
        ("heater_stirrer_dalong", None, ""),
    ] {
        let model = default_model_for_device(device_type, role, description)
            .unwrap_or_else(|| panic!("expected default model for {device_type}"));
        assert_eq!(
            model.version,
            canonical_package_version(&model.name),
            "default_model_for_device version drifted from asset.yaml for {}",
            model.name
        );
    }
}

#[tokio::test]
async fn test_device_observations_preserve_model_asset_across_updates_and_offline() {
    use osdl_core::OsdlEngine;
    use std::collections::HashMap;

    let engine = OsdlEngine::new(Default::default(), vec![]);
    let handle = engine.handle();
    let observer = handle
        .register_read_only_device(
            "arm-probe",
            "elite.es66",
            "Elite ES66 robot arm",
            Some("robot_arm"),
        )
        .await
        .unwrap();

    let initial = handle.get_device("arm-probe").await.unwrap();
    assert_eq!(
        initial.model.as_ref().map(|model| model.name.as_str()),
        Some("elite-es66-robot")
    );

    observer
        .observe(Some(HashMap::from([(
            "state".into(),
            serde_json::json!("idle"),
        )])))
        .await;
    let online = handle.get_device("arm-probe").await.unwrap();
    assert!(online.online);
    assert_eq!(online.properties["state"], "idle");
    assert_eq!(
        online.model.as_ref().map(|model| model.name.as_str()),
        Some("elite-es66-robot")
    );

    observer.observe(None).await;
    let offline = handle.get_device("arm-probe").await.unwrap();
    assert!(!offline.online);
    assert!(offline.properties.is_empty());
    assert_eq!(
        offline.model.as_ref().map(|model| model.name.as_str()),
        Some("elite-es66-robot")
    );
}
