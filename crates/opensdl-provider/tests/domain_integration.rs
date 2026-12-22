use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Value};
use tempfile::tempdir;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use opensdl_provider::actor::{
    project_laboratory_profile_writability, project_shared_hub_config,
    project_shared_runtime_inspect, project_shared_runtime_status,
};
use opensdl_provider::config::{
    clear_active_cli, publish_active_cli, ActiveCliPublication, Connections, OpenSdlConfig,
    OpenSdlConnection, RemoteAuth, ACTIVE_CLI_FILE_NAME, ACTIVE_CLI_SCHEMA,
};
use opensdl_provider::grpc::{
    strip_scope_prefix, DeviceStatusEvent, OsdlClientManager, SceneCursor, SceneUpdate,
    SimSceneState,
};
use opensdl_provider::handlers::OpenSdlDispatcher;
use opensdl_provider::media::{validate_publish_url, MediaManager};
use opensdl_provider::public_projection::{
    ActionView, CommandResultView, DeviceStatusView, DeviceView,
};
use opensdl_provider::rpc::{encode_line_frame, serve_duplex};
use opensdl_provider::workflow::{
    Completion, Definition, Operator, ReviewedManualStep, RunStatus, StartRequest, Step, StepKind,
    Target, WorkflowCommandRequest, WorkflowDeviceDriver, WorkflowEngine, WorkflowError,
    WorkflowResult,
};
use opensdl_provider::ProviderContext;

async fn send_frame(writer: &mut DuplexStream, value: &Value) {
    let encoded = encode_line_frame(value).expect("encode jsonrpc frame");
    writer.write_all(&encoded).await.expect("write frame");
    writer.flush().await.expect("flush frame");
}

async fn read_frame(reader: &mut BufReader<DuplexStream>) -> Value {
    let mut line = String::new();
    let count = tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut line))
        .await
        .expect("read frame timeout")
        .expect("read frame io");
    assert!(count > 0, "unexpected EOF while reading frame");
    serde_json::from_str(line.trim_end()).expect("parse jsonrpc frame")
}

#[tokio::test]
async fn config_persistence_active_cli_and_shared_actor_stripping() {
    let temp = tempdir().expect("tempdir");
    let data_dir = temp.path();

    let mut saved = Connections::load(data_dir).expect("load empty connections");
    let local_profile = saved
        .create_local_profile(
            "Bench Alpha".to_owned(),
            Some("Local automated bench".to_owned()),
            Some("flask".to_owned()),
            false,
        )
        .expect("create local profile")
        .clone();
    let remote_cfg = OpenSdlConfig {
        connection: OpenSdlConnection::Remote {
            auth: RemoteAuth::PublicKey,
            endpoint: "https://100.64.1.25:50051".to_owned(),
        },
        instance: "remote-lab".to_owned(),
        ..OpenSdlConfig::default()
    };
    let remote_profile = saved
        .upsert(remote_cfg)
        .expect("upsert remote profile")
        .clone();
    saved.save(data_dir).expect("save opensdl-config.json");

    let reloaded = Connections::load(data_dir).expect("reload opensdl-config.json");
    assert_eq!(reloaded.profiles.len(), 2);
    assert_eq!(reloaded.selected, Some(remote_profile.id));
    assert_eq!(
        reloaded
            .profile(local_profile.id)
            .and_then(|entry| entry.cached_name.as_deref()),
        Some("Bench Alpha")
    );

    let publication = ActiveCliPublication::tcp_bearer(
        "http://127.0.0.1:50051".to_owned(),
        Some("secret-session-token".to_owned()),
        Some("liyanlabs-desktop".to_owned()),
        Some(local_profile.id),
    );
    publish_active_cli(data_dir, &publication).expect("publish active-cli.json");
    let active_cli_path = data_dir.join(ACTIVE_CLI_FILE_NAME);
    let active_cli_json: Value = serde_json::from_str(
        &std::fs::read_to_string(&active_cli_path).expect("read active-cli.json"),
    )
    .expect("parse active-cli.json");
    assert_eq!(active_cli_json["schema"], ACTIVE_CLI_SCHEMA);
    assert_eq!(active_cli_json["endpoint"], "http://127.0.0.1:50051");
    assert_eq!(active_cli_json["auth"], "bearer");
    assert_eq!(active_cli_json["auth_token"], "secret-session-token");
    assert_eq!(active_cli_json["profile_id"], local_profile.id.to_string());
    clear_active_cli(data_dir);
    assert!(!active_cli_path.exists());

    let synthetic_inspect = json!({
        "config": { "connection": { "mode": "local" }, "registry_path": "/private/local/path" },
        "selected_profile_id": local_profile.id,
        "connections": [{ "id": local_profile.id }, { "id": remote_profile.id }],
        "status": {
            "state": "running",
            "instance": "liyanlabs-desktop",
            "last_error": null,
            "authorization": { "lab_id": "secret-lab", "auth": "account", "expires_at": 999 },
            "profile_id": local_profile.id,
            "capabilities": { "has_physical": true, "has_simulation": true },
            "laboratory": { "name": "Bench Alpha", "writable": true },
            "simulation": null
        },
        "hub": {
            "origin": "https://hub.liyanlabs.com",
            "default_origin": "https://hub.liyanlabs.com",
            "customized": false,
            "writable": true
        }
    });
    let viewer_view = project_shared_runtime_inspect(synthetic_inspect.clone(), false);
    assert!(viewer_view.get("config").is_none());
    assert!(viewer_view.get("connections").is_none());
    assert!(viewer_view["status"].get("authorization").is_none());
    assert_eq!(viewer_view["status"]["laboratory"]["writable"], false);
    assert_eq!(viewer_view["hub"]["writable"], false);
    let manager_status = project_shared_runtime_status(synthetic_inspect["status"].clone(), true);
    assert_eq!(manager_status["laboratory"]["writable"], true);
    assert_eq!(
        project_shared_hub_config(synthetic_inspect["hub"].clone())["writable"],
        false
    );
    assert_eq!(
        project_laboratory_profile_writability(json!({ "name": "Lab", "writable": true }), false)
            ["writable"],
        false
    );

    let context = ProviderContext::new(
        data_dir.to_path_buf(),
        None,
        Some("owner-user-1".to_owned()),
        Some("stable".to_owned()),
    )
    .await
    .expect("create context");
    let dispatcher = Arc::new(OpenSdlDispatcher::new(context.clone()));
    let (mut host_write, server_read) = tokio::io::duplex(64 * 1024);
    let (server_write, host_read) = tokio::io::duplex(64 * 1024);
    let mut host_reader = BufReader::new(host_read);
    let shutdown = CancellationToken::new();
    let server_shutdown = shutdown.clone();
    let server_task = tokio::spawn(async move {
        serve_duplex(
            BufReader::new(server_read),
            server_write,
            dispatcher,
            server_shutdown,
        )
        .await
    });

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "owner-inspect",
            "method": "tools/call",
            "params": {
                "name": "runtime.inspect",
                "arguments": {},
                "_meta": {
                    "liyanlabs": {
                        "actor": { "user_id": "owner-user-1", "is_owner": true, "role": "owner" }
                    }
                }
            }
        }),
    )
    .await;
    let owner_reply = read_frame(&mut host_reader).await;
    assert_eq!(owner_reply["result"]["isError"], false);
    assert!(owner_reply["result"]["structuredContent"]["connections"].is_array());
    assert!(owner_reply["result"]["structuredContent"]["config"].is_object());

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "viewer-inspect",
            "method": "tools/call",
            "params": {
                "name": "runtime.inspect",
                "arguments": {},
                "_meta": {
                    "liyanlabs": {
                        "actor": {
                            "user_id": "teammate-2",
                            "team_id": "team-9",
                            "is_owner": false,
                            "role": "viewer"
                        }
                    }
                }
            }
        }),
    )
    .await;
    let viewer_reply = read_frame(&mut host_reader).await;
    assert_eq!(viewer_reply["result"]["isError"], false);
    assert!(viewer_reply["result"]["structuredContent"]
        .get("connections")
        .is_none());
    assert!(viewer_reply["result"]["structuredContent"]
        .get("config")
        .is_none());

    send_frame(
        &mut host_write,
        &json!({
            "jsonrpc": "2.0",
            "id": "viewer-owner-only",
            "method": "tools/call",
            "params": {
                "name": "runtime.config.read",
                "arguments": {},
                "_meta": {
                    "liyanlabs": {
                        "actor": {
                            "user_id": "teammate-2",
                            "team_id": "team-9",
                            "is_owner": false,
                            "role": "manager"
                        }
                    }
                }
            }
        }),
    )
    .await;
    let forbidden_reply = read_frame(&mut host_reader).await;
    assert_eq!(forbidden_reply["result"]["isError"], true);
    assert_eq!(
        forbidden_reply["result"]["structuredContent"]["error"]["code"],
        "forbidden"
    );

    shutdown.cancel();
    drop(host_write);
    server_task.await.expect("server join").expect("server ok");
    context.shutdown().await;
}

struct DispatchedCommand {
    command_id: Option<Uuid>,
    device_id: String,
    action: String,
    params: Value,
}

struct MockWorkflowDriver {
    epoch: u64,
    devices: Mutex<BTreeMap<String, DeviceView>>,
    dispatched: Mutex<Vec<DispatchedCommand>>,
    status_tx: broadcast::Sender<DeviceStatusEvent>,
}

impl MockWorkflowDriver {
    fn new(epoch: u64, device: DeviceView) -> Self {
        let mut map = BTreeMap::new();
        map.insert(device.device_id.clone(), device);
        let (status_tx, _rx) = broadcast::channel(32);
        Self {
            epoch,
            devices: Mutex::new(map),
            dispatched: Mutex::new(Vec::new()),
            status_tx,
        }
    }
}

#[async_trait]
impl WorkflowDeviceDriver for MockWorkflowDriver {
    async fn runtime_epoch(&self, _target: Target) -> WorkflowResult<u64> {
        Ok(self.epoch)
    }

    async fn list_devices(&self, _target: Target) -> WorkflowResult<BTreeMap<String, DeviceView>> {
        Ok(self.devices.lock().expect("mock devices lock").clone())
    }

    async fn send_command(
        &self,
        request: WorkflowCommandRequest,
        _cancel: &CancellationToken,
    ) -> WorkflowResult<CommandResultView> {
        self.dispatched
            .lock()
            .expect("mock dispatched lock")
            .push(DispatchedCommand {
                command_id: request.command_id,
                device_id: request.device_id.clone(),
                action: request.action.clone(),
                params: request.params,
            });
        let status_view = DeviceStatusView {
            device_id: request.device_id.clone(),
            timestamp: 2_000,
            properties: json!({ "temperature": 65.0 }),
        };
        let _ = self.status_tx.send(DeviceStatusEvent {
            simulation_plane: request.target == Target::Simulation,
            status: status_view.clone(),
        });
        Ok(CommandResultView {
            command_id: request.command_id.unwrap_or_else(Uuid::new_v4).to_string(),
            device_id: request.device_id,
            status: "succeeded".to_owned(),
            final_status: Some(status_view),
            error: None,
        })
    }

    fn subscribe_status(&self) -> broadcast::Receiver<DeviceStatusEvent> {
        self.status_tx.subscribe()
    }
}

#[tokio::test]
async fn sqlite_workflow_full_lifecycle_check_start_confirm_stop_and_recovery() {
    let temp = tempdir().expect("tempdir");
    let db_path = temp.path().join("workflows.db");
    let engine = WorkflowEngine::open(db_path.clone())
        .await
        .expect("open workflow engine");

    let heater_device = DeviceView {
        device_id: "lab:heater-1".to_owned(),
        device_type: "heater".to_owned(),
        description: "Thermal block".to_owned(),
        role: Some("actuator".to_owned()),
        online: true,
        actions: vec![ActionView {
            name: "set_temp".to_owned(),
            description: "Set target temperature".to_owned(),
            params_schema: json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["celsius"],
                "properties": {
                    "celsius": { "type": "number", "minimum": 20.0, "maximum": 120.0 }
                }
            }),
        }],
        last_status: Some(DeviceStatusView {
            device_id: "lab:heater-1".to_owned(),
            timestamp: 1_000,
            properties: json!({ "temperature": 25.0 }),
        }),
    };
    let driver = Arc::new(MockWorkflowDriver::new(7, heater_device));

    let step_action_id = Uuid::new_v4();
    let step_wait_id = Uuid::new_v4();
    let step_confirm_id = Uuid::new_v4();
    let initial_definition = Definition {
        title: "Thermal Ramp Protocol".to_owned(),
        steps: vec![
            Step {
                id: step_action_id,
                label: "Heat block".to_owned(),
                kind: StepKind::DeviceAction {
                    device_id: "lab:heater-1".to_owned(),
                    action: "set_temp".to_owned(),
                    params: json!({ "celsius": 65.0 }),
                    completion: Completion::CommandResult,
                    timeout_s: 15.0,
                },
            },
            Step {
                id: step_wait_id,
                label: "Wait thermal equilibrium".to_owned(),
                kind: StepKind::WaitState {
                    device_id: "lab:heater-1".to_owned(),
                    property_pointer: "/temperature".to_owned(),
                    operator: Operator::Gte,
                    expected: json!(60.0),
                    timeout_s: 10.0,
                },
            },
            Step {
                id: step_confirm_id,
                label: "Inspect sample".to_owned(),
                kind: StepKind::ManualConfirm {
                    prompt: "Confirm vial is sealed".to_owned(),
                },
            },
        ],
    };

    let draft_v1 = engine
        .save(None, None, initial_definition.clone())
        .await
        .expect("save draft v1");
    assert_eq!(draft_v1.revision, 1);

    let mut updated_definition = initial_definition.clone();
    updated_definition.title = "Thermal Ramp Protocol v2".to_owned();
    let draft_v2 = engine
        .save(Some(draft_v1.id), Some(1), updated_definition.clone())
        .await
        .expect("save draft v2");
    assert_eq!(draft_v2.revision, 2);

    let conflict = engine
        .save(Some(draft_v1.id), Some(1), updated_definition.clone())
        .await
        .expect_err("stale revision must fail");
    assert!(matches!(conflict, WorkflowError::Conflict(_)));

    let page = engine.list(10, None).await.expect("list drafts");
    assert_eq!(page.drafts.len(), 1);
    assert_eq!(page.drafts[0].title, "Thermal Ramp Protocol v2");

    let check_result = engine
        .check(driver.as_ref(), Target::Laboratory, draft_v2.id, 2)
        .await
        .expect("check workflow");
    assert!(check_result.issues.is_empty());
    assert_eq!(check_result.runtime_epoch, 7);

    let run_id = Uuid::new_v4();
    let start_req = StartRequest {
        target: Target::Laboratory,
        workflow_id: draft_v2.id,
        revision: draft_v2.revision,
        definition_digest: check_result.definition_digest.clone(),
        execution_digest: check_result.execution_digest.clone(),
        definition: check_result.definition.clone(),
        runtime_epoch: check_result.runtime_epoch,
        run_id,
        expires_at: check_result.expires_at,
    };
    let started = engine
        .start(
            Arc::clone(&driver) as Arc<dyn WorkflowDeviceDriver>,
            start_req.clone(),
            Some("user-operator-42".to_owned()),
        )
        .await
        .expect("start workflow run");
    assert_eq!(started.id, run_id);
    assert_eq!(
        started.started_by_subject.as_deref(),
        Some("user-operator-42")
    );

    let idempotent = engine
        .start(
            Arc::clone(&driver) as Arc<dyn WorkflowDeviceDriver>,
            start_req,
            Some("user-operator-42".to_owned()),
        )
        .await
        .expect("idempotent start replay");
    assert_eq!(idempotent.id, run_id);

    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let snapshot = engine.run_read(run_id).await.expect("read snapshot");
            if snapshot.run.current_step_id == Some(step_wait_id) {
                let _ = driver.status_tx.send(DeviceStatusEvent {
                    simulation_plane: false,
                    status: DeviceStatusView {
                        device_id: "lab:heater-1".to_owned(),
                        timestamp: 3_000,
                        properties: json!({ "temperature": 65.0 }),
                    },
                });
            }
            if snapshot.run.status == RunStatus::AwaitingConfirmation {
                break;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .expect("run reached awaiting_confirmation");

    let paused_snapshot = engine.run_read(run_id).await.expect("read paused snapshot");
    assert_eq!(paused_snapshot.run.current_step_id, Some(step_confirm_id));

    let bad_confirm = engine
        .confirm(
            run_id,
            step_confirm_id,
            paused_snapshot.run.revision,
            Target::Laboratory,
            ReviewedManualStep {
                label: "Wrong label".to_owned(),
                prompt: "Confirm vial is sealed".to_owned(),
            },
        )
        .await
        .expect_err("mismatched reviewed step must fail");
    assert!(matches!(bad_confirm, WorkflowError::Conflict(_)));

    engine
        .confirm(
            run_id,
            step_confirm_id,
            paused_snapshot.run.revision,
            Target::Laboratory,
            ReviewedManualStep {
                label: "Inspect sample".to_owned(),
                prompt: "Confirm vial is sealed".to_owned(),
            },
        )
        .await
        .expect("confirm manual step");

    let settled = engine
        .await_run(
            draft_v2.id,
            draft_v2.revision,
            Some(run_id),
            None,
            Some(Duration::from_secs(3)),
            &CancellationToken::new(),
        )
        .await
        .expect("await settled run")
        .expect("run settled before timeout");
    assert_eq!(settled.run.status, RunStatus::Succeeded);
    assert_eq!(
        settled.run.started_by_subject.as_deref(),
        Some("user-operator-42")
    );
    let dispatched_command_id = {
        let dispatched_commands = driver.dispatched.lock().expect("dispatched lock");
        assert_eq!(dispatched_commands.len(), 1);
        assert_eq!(dispatched_commands[0].device_id, "lab:heater-1");
        assert_eq!(dispatched_commands[0].action, "set_temp");
        assert_eq!(dispatched_commands[0].params, json!({ "celsius": 65.0 }));
        dispatched_commands[0]
            .command_id
            .expect("workflow step must propagate command_id")
    };
    let action_step_state = settled
        .steps
        .iter()
        .find(|step| step.step_id == step_action_id)
        .expect("action step state");
    assert_eq!(action_step_state.command_id, Some(dispatched_command_id));

    let events_page = engine
        .run_events(run_id, 0, 50, 0)
        .await
        .expect("read run events");
    assert!(!events_page.events.is_empty());
    assert_eq!(
        events_page.events.last().map(|ev| ev.run_status),
        Some(RunStatus::Succeeded)
    );

    let long_step_id = Uuid::new_v4();
    let long_draft = engine
        .save(
            None,
            None,
            Definition {
                title: "Long Sleep Protocol".to_owned(),
                steps: vec![Step {
                    id: long_step_id,
                    label: "Sleep".to_owned(),
                    kind: StepKind::WaitDuration { duration_s: 300.0 },
                }],
            },
        )
        .await
        .expect("save long draft");
    let long_check = engine
        .check(driver.as_ref(), Target::Laboratory, long_draft.id, 1)
        .await
        .expect("check long draft");
    let stop_run_id = Uuid::new_v4();
    engine
        .start(
            Arc::clone(&driver) as Arc<dyn WorkflowDeviceDriver>,
            StartRequest {
                target: Target::Laboratory,
                workflow_id: long_draft.id,
                revision: 1,
                definition_digest: long_check.definition_digest,
                execution_digest: long_check.execution_digest,
                definition: long_check.definition,
                runtime_epoch: long_check.runtime_epoch,
                run_id: stop_run_id,
                expires_at: long_check.expires_at,
            },
            Some("owner-user-1".to_owned()),
        )
        .await
        .expect("start long run");
    let stopped = engine.stop(stop_run_id).await.expect("stop active run");
    assert_eq!(stopped.status, RunStatus::Stopped);

    let draft_read = engine
        .read(draft_v2.id)
        .await
        .expect("read draft with runs");
    assert_eq!(draft_read.recent_runs.len(), 1);
    assert_eq!(draft_read.recent_runs[0].id, run_id);

    engine.close().await.expect("close workflow engine");

    let reopened = WorkflowEngine::open(db_path)
        .await
        .expect("reopen workflow engine");
    let persisted_snapshot = reopened.run_read(run_id).await.expect("read persisted run");
    assert_eq!(persisted_snapshot.run.status, RunStatus::Succeeded);
    assert_eq!(
        persisted_snapshot.run.started_by_subject.as_deref(),
        Some("user-operator-42")
    );
    reopened.close().await.expect("close reopened engine");
}

#[tokio::test]
async fn sim_scene_state_wait_observe_wakes_via_notify_and_handles_lag_cancel_timeout() {
    let scene_state = Arc::new(SimSceneState::new());
    scene_state.reset_for_epoch("epoch-1".to_owned());
    let base_cursor = SceneCursor {
        source: "epoch-1".to_owned(),
        revision: 0,
    };

    let pusher = Arc::clone(&scene_state);
    let push_task = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(40)).await;
        pusher.push_status(DeviceStatusView {
            device_id: "sim:arm-1".to_owned(),
            timestamp: 1000,
            properties: json!({ "online": true }),
        });
    });
    let started = tokio::time::Instant::now();
    let update = scene_state
        .wait_observe(
            Some(base_cursor),
            Duration::from_secs(5),
            &CancellationToken::new(),
        )
        .await
        .expect("wait_observe ok")
        .expect("expected incremental changes");
    push_task.await.expect("push task");
    assert!(started.elapsed() >= Duration::from_millis(25));
    assert!(started.elapsed() < Duration::from_secs(2));
    let next_cursor = match update {
        SceneUpdate::Changes(cursor, changes) => {
            assert_eq!(cursor.revision, 1);
            assert_eq!(changes.len(), 1);
            assert_eq!(changes[0].device_id, "sim:arm-1");
            cursor
        }
        SceneUpdate::Snapshot(_, _) => panic!("expected incremental changes"),
    };

    let lagger = Arc::clone(&scene_state);
    let lag_cursor = next_cursor.clone();
    let lag_task = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(30)).await;
        lagger.mark_lagged();
    });
    let lag_outcome = scene_state
        .wait_observe(
            Some(lag_cursor),
            Duration::from_secs(5),
            &CancellationToken::new(),
        )
        .await
        .expect("wait_observe lag ok");
    lag_task.await.expect("lag task");
    assert!(lag_outcome.is_none());

    scene_state.reset_for_epoch("epoch-2".to_owned());
    let epoch_two_cursor = SceneCursor {
        source: "epoch-2".to_owned(),
        revision: 0,
    };
    let cancel = CancellationToken::new();
    let cancel_trigger = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(25)).await;
        cancel_trigger.cancel();
    });
    let cancel_err = scene_state
        .wait_observe(
            Some(epoch_two_cursor.clone()),
            Duration::from_secs(5),
            &cancel,
        )
        .await
        .expect_err("cancelled observe must error");
    assert_eq!(cancel_err, "cancelled");

    let timeout_update = scene_state
        .wait_observe(
            Some(epoch_two_cursor.clone()),
            Duration::from_millis(40),
            &CancellationToken::new(),
        )
        .await
        .expect("timeout observe ok")
        .expect("expected empty changes on timeout");
    match timeout_update {
        SceneUpdate::Changes(cursor, changes) => {
            assert_eq!(cursor, epoch_two_cursor);
            assert!(changes.is_empty());
        }
        SceneUpdate::Snapshot(_, _) => panic!("expected empty changes on timeout"),
    }
}

#[test]
fn strip_scope_prefix_rejects_foreign_profile_prefix() {
    let current_prefix = format!("{}~", Uuid::new_v4().simple());
    let foreign_prefix = format!("{}~", Uuid::new_v4().simple());

    let matching = format!("{current_prefix}lab:heater-1");
    assert_eq!(
        strip_scope_prefix(&matching, &current_prefix).expect("matching prefix strips cleanly"),
        "lab:heater-1"
    );
    assert_eq!(
        strip_scope_prefix("lab:heater-1", &current_prefix).expect("raw id passes through"),
        "lab:heater-1"
    );

    let foreign = format!("{foreign_prefix}lab:heater-1");
    assert!(strip_scope_prefix(&foreign, &current_prefix).is_err());
    assert!(strip_scope_prefix(&foreign, "").is_err());
    assert!(strip_scope_prefix(&current_prefix, &current_prefix).is_err());
}

#[tokio::test]
async fn media_manager_validates_rtmp_publish_urls() {
    assert!(validate_publish_url("rtmp://live.example.com/app/stream-1").is_ok());
    assert!(validate_publish_url("rtmps://live.example.com:443/app/stream-1").is_ok());
    for invalid_url in [
        "",
        "http://live.example.com/app/stream",
        "https://live.example.com/app/stream",
        "file:///etc/passwd",
        "rtmp://",
        "rtmp:///missing-host",
        "rtmp://live.example.com/app/bad stream",
        "rtmp://live.example.com/app/bad\nstream",
    ] {
        assert!(
            validate_publish_url(invalid_url).is_err(),
            "expected invalid publish_url to be rejected: {invalid_url:?}"
        );
    }

    let media = MediaManager::new();
    let grpc = Arc::new(OsdlClientManager::new());
    let err = media
        .start_publish(
            grpc,
            "cam:front".to_owned(),
            "http://not-rtmp.example.com/live".to_owned(),
            "gen-1".to_owned(),
        )
        .await
        .expect_err("non-RTMP URL must fail before dialing");
    assert!(err.contains("rtmp://"));
    assert_eq!(media.active_count().await, 0);
}
