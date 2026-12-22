use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::actor::{
    actor_subject, authorize_tool, is_shared_actor, profile_writes_allowed,
    project_laboratory_profile_writability, project_shared_hub_config,
    project_shared_runtime_inspect, project_shared_runtime_status,
};
use crate::catalog;
use crate::config::{OpenSdlConfig, OpenSdlConnection, RemoteAuth};
use crate::grpc::CommandDispatch;
use crate::process::LocalProfileRequest;
use crate::public_projection::is_valid_laboratory_icon;
use crate::rpc::{CallToolResult, RpcHandler, ToolCallReply, ToolCallRequest};
use crate::simulation;
use crate::workflow::{
    Definition, DraftCursor, ReviewedManualStep, StartRequest, Target, WorkflowDeviceDriver,
    WorkflowError,
};
use crate::ProviderContext;

pub const REGISTERED_TOOL_NAMES: &[&str] = &[
    "devices.list",
    "runtime.status",
    "runtime.inspect",
    "runtime.config.read",
    "hub.config.read",
    "laboratory.profile.read",
    "simulation.devices",
    "simulation.status",
    "simulation.environment",
    "simulation.inspect",
    "simulation.room",
    "simulation.preview",
    "simulation.catalog",
    "simulation.scenes.list",
    "simulation.observe",
    "workflow.list",
    "workflow.read",
    "workflow.check",
    "workflow.run.read",
    "workflow.run.events",
    "workflow.await",
    "camera.snapshot",
    "camera.prepare",
    "camera.publish",
    "runtime.connect",
    "runtime.stop",
    "runtime.pair",
    "runtime.profile.create",
    "runtime.profile.delete",
    "hub.config.update",
    "simulation.save",
    "simulation.start",
    "simulation.stop",
    "simulation.reset",
    "simulation.command",
    "simulation.scenes.select",
    "simulation.scenes.create",
    "simulation.scenes.update",
    "simulation.scenes.delete",
    "workflow.save",
    "workflow.stop",
    "device.command",
    "laboratory.profile.update",
    "camera.nudge",
    "workflow.start",
    "workflow.confirm",
];

const DEFAULT_DEVICE_COMMAND_TIMEOUT_S: u64 = 30;
const MAX_DEVICE_COMMAND_TIMEOUT_S: u64 = 300;
const DEFAULT_WORKFLOW_LIST_LIMIT: u32 = 20;
const DEFAULT_WORKFLOW_EVENT_LIMIT: u32 = 50;

pub struct OpenSdlDispatcher {
    context: ProviderContext,
}

impl OpenSdlDispatcher {
    pub fn new(context: ProviderContext) -> Self {
        Self { context }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyArgs {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceCommandArgs {
    device_id: String,
    action: String,
    #[serde(default)]
    params: Option<Value>,
    #[serde(default)]
    timeout_s: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CameraSnapshotArgs {
    source_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CameraNudgeArgs {
    source_id: String,
    direction: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CameraPublishArgs {
    source_id: String,
    publish_url: String,
    generation: String,
    #[serde(default)]
    runtime_epoch: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConnectSavedArgs {
    profile_id: Uuid,
    #[serde(default)]
    connection: Option<OpenSdlConnection>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RuntimeStopArgs {
    #[serde(default)]
    profile_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateLocalProfileArgs {
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    icon: Option<String>,
    simulation_only: bool,
    #[serde(default)]
    room: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteProfileArgs {
    profile_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LaboratoryProfileUpdateArgs {
    name: String,
    description: String,
    #[serde(default)]
    icon: String,
    revision: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowSaveArgs {
    #[serde(default)]
    workflow_id: Option<Uuid>,
    #[serde(default)]
    expected_revision: Option<u64>,
    definition: Definition,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowReadArgs {
    workflow_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowListArgs {
    #[serde(default = "default_workflow_list_limit")]
    limit: u32,
    #[serde(default)]
    before: Option<DraftCursor>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowCheckArgs {
    #[serde(default)]
    target: Target,
    workflow_id: Uuid,
    revision: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowRunIdArgs {
    run_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowRunEventsArgs {
    run_id: Uuid,
    after: u64,
    #[serde(default = "default_workflow_event_limit")]
    limit: u32,
    #[serde(default)]
    wait_ms: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowAwaitArgs {
    workflow_id: Uuid,
    revision: u64,
    #[serde(default)]
    run_id: Option<Uuid>,
    #[serde(default)]
    after_run_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowConfirmArgs {
    #[serde(default)]
    target: Target,
    run_id: Uuid,
    step_id: Uuid,
    revision: u64,
    reviewed_step: ReviewedManualStep,
}

fn default_workflow_list_limit() -> u32 {
    DEFAULT_WORKFLOW_LIST_LIMIT
}

fn default_workflow_event_limit() -> u32 {
    DEFAULT_WORKFLOW_EVENT_LIMIT
}

fn parse_args<TargetArgs: serde::de::DeserializeOwned>(
    value: Value,
) -> Result<TargetArgs, ToolCallReply> {
    let normalized = if value.is_null() { json!({}) } else { value };
    serde_json::from_value(normalized).map_err(|err| {
        ToolCallReply::tool_error("invalid_arguments", format!("invalid arguments: {err}"))
    })
}

fn serialize_reply(value: impl serde::Serialize) -> ToolCallReply {
    match serde_json::to_value(value) {
        Ok(encoded) => ToolCallReply::ok(encoded),
        Err(err) => ToolCallReply::tool_error("serialization_error", err.to_string()),
    }
}

fn map_string_result(result: Result<Value, String>) -> ToolCallReply {
    match result {
        Ok(value) => ToolCallReply::ok(value),
        Err(message) => ToolCallReply::tool_error("operation_failed", message),
    }
}

fn map_workflow_result(result: Result<impl serde::Serialize, WorkflowError>) -> ToolCallReply {
    match result {
        Ok(payload) => serialize_reply(payload),
        Err(err) => ToolCallReply::tool_error(err.code(), err.to_string()),
    }
}

#[async_trait]
impl RpcHandler for OpenSdlDispatcher {
    async fn call_tool(&self, request: ToolCallRequest) -> ToolCallReply {
        let Some(declared) = catalog::find_tool(&request.tool_name) else {
            return ToolCallReply::rpc_error(
                -32601,
                format!("unknown tool '{}'", request.tool_name),
            );
        };
        let owner_user = self.context.owner_user_id.as_deref();
        let actor = request.meta.actor.as_ref();
        if let Err(reason) = authorize_tool(declared, actor, owner_user) {
            return ToolCallReply::tool_error("forbidden", reason);
        }
        let shared = is_shared_actor(actor, owner_user);
        let allow_profile_write = profile_writes_allowed(actor, owner_user);
        let subject = actor_subject(actor, owner_user);

        match request.tool_name.as_str() {
            "devices.list" => {
                if let Err(reply) = parse_args::<EmptyArgs>(request.arguments) {
                    return reply;
                }
                match self.context.grpc.list_devices().await {
                    Ok(inventory) => serialize_reply(inventory),
                    Err(err) => ToolCallReply::tool_error("runtime_unavailable", err),
                }
            }
            "device.command" => {
                let args: DeviceCommandArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                if args.device_id.trim().is_empty() || args.action.trim().is_empty() {
                    return ToolCallReply::tool_error(
                        "invalid_arguments",
                        "device_id and action are required",
                    );
                }
                let params = args.params.unwrap_or_else(|| json!({}));
                if !params.is_object() {
                    return ToolCallReply::tool_error(
                        "invalid_arguments",
                        "params must be a JSON object",
                    );
                }
                let timeout_s = args.timeout_s.unwrap_or(DEFAULT_DEVICE_COMMAND_TIMEOUT_S);
                if !(1..=MAX_DEVICE_COMMAND_TIMEOUT_S).contains(&timeout_s) {
                    return ToolCallReply::tool_error(
                        "invalid_arguments",
                        "timeout_s must be between 1 and 300",
                    );
                }
                match self
                    .context
                    .grpc
                    .send_command(
                        CommandDispatch {
                            command_id: None,
                            simulation_plane: false,
                            public_device_id: args.device_id,
                            action: args.action,
                            params,
                            timeout: Duration::from_secs(timeout_s),
                            wait_for_result: true,
                        },
                        &request.cancellation,
                    )
                    .await
                {
                    Ok(result) => serialize_reply(result),
                    Err(err) => ToolCallReply::tool_error("command_failed", err),
                }
            }
            "camera.snapshot" => {
                let args: CameraSnapshotArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                match self
                    .context
                    .grpc
                    .camera_snapshot(args.source_id.clone(), &request.cancellation)
                    .await
                {
                    Ok((raw_bytes, mime_type)) => {
                        let metadata = json!({
                            "source_id": args.source_id,
                            "mime_type": mime_type,
                            "byte_length": raw_bytes.len(),
                        });
                        match CallToolResult::image_ok(&raw_bytes, &mime_type, metadata) {
                            Ok(result) => ToolCallReply::Result(result),
                            Err(err) => ToolCallReply::tool_error("snapshot_invalid", err),
                        }
                    }
                    Err(err) => ToolCallReply::tool_error("snapshot_failed", err),
                }
            }
            "camera.nudge" => {
                let args: CameraNudgeArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                match self
                    .context
                    .grpc
                    .camera_nudge(args.source_id, &args.direction, &request.cancellation)
                    .await
                {
                    Ok(result) => serialize_reply(result),
                    Err(err) => ToolCallReply::tool_error("camera_nudge_failed", err),
                }
            }
            "camera.prepare" => {
                if let Err(reply) = parse_args::<EmptyArgs>(request.arguments) {
                    return reply;
                }
                ToolCallReply::ok(json!({
                    "runtime_epoch": self.context.grpc.runtime_epoch(),
                }))
            }
            "camera.publish" => {
                let args: CameraPublishArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                let current_epoch = self.context.grpc.runtime_epoch();
                if let Some(expected_epoch) = args.runtime_epoch {
                    if expected_epoch > 0 && expected_epoch != current_epoch {
                        return ToolCallReply::tool_error(
                            "runtime_epoch_mismatch",
                            "runtime epoch changed since media preparation",
                        );
                    }
                }
                match self
                    .context
                    .media
                    .start_publish(
                        Arc::clone(&self.context.grpc),
                        args.source_id.clone(),
                        args.publish_url,
                        args.generation.clone(),
                    )
                    .await
                {
                    Ok(()) => ToolCallReply::ok(json!({
                        "started": true,
                        "source_id": args.source_id,
                        "generation": args.generation,
                        "runtime_epoch": current_epoch,
                    })),
                    Err(err) => ToolCallReply::tool_error("media_publish_failed", err),
                }
            }
            "runtime.status" => {
                if let Err(reply) = parse_args::<EmptyArgs>(request.arguments) {
                    return reply;
                }
                let status = self.context.supervisor.status().await;
                match serde_json::to_value(status) {
                    Ok(encoded) => {
                        let projected = if shared {
                            project_shared_runtime_status(encoded, allow_profile_write)
                        } else {
                            encoded
                        };
                        ToolCallReply::ok(projected)
                    }
                    Err(err) => ToolCallReply::tool_error("serialization_error", err.to_string()),
                }
            }
            "runtime.inspect" => {
                if let Err(reply) = parse_args::<EmptyArgs>(request.arguments) {
                    return reply;
                }
                match self.context.supervisor.inspect().await {
                    Ok(encoded) => {
                        let projected = if shared {
                            project_shared_runtime_inspect(encoded, allow_profile_write)
                        } else {
                            encoded
                        };
                        ToolCallReply::ok(projected)
                    }
                    Err(err) => ToolCallReply::tool_error("runtime_inspect_failed", err),
                }
            }
            "runtime.config.read" => {
                if let Err(reply) = parse_args::<EmptyArgs>(request.arguments) {
                    return reply;
                }
                match self.context.supervisor.read_config().await {
                    Ok(config) => serialize_reply(config),
                    Err(err) => ToolCallReply::tool_error("config_read_failed", err),
                }
            }
            "runtime.connect" => self.handle_runtime_connect(request, false).await,
            "runtime.pair" => self.handle_runtime_connect(request, true).await,
            "runtime.stop" => {
                let args: RuntimeStopArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                match self.context.supervisor.stop(args.profile_id).await {
                    Ok(status) => serialize_reply(status),
                    Err(err) => ToolCallReply::tool_error("runtime_stop_failed", err),
                }
            }
            "runtime.profile.create" => {
                let args: CreateLocalProfileArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_string_result(
                    self.context
                        .supervisor
                        .create_local_profile(
                            LocalProfileRequest {
                                name: args.name,
                                description: args.description,
                                icon: args.icon,
                                simulation_only: args.simulation_only,
                                room: args.room,
                            },
                            &request.host,
                            &request.cancellation,
                        )
                        .await,
                )
            }
            "runtime.profile.delete" => {
                let args: DeleteProfileArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_string_result(
                    self.context
                        .supervisor
                        .delete_profile(args.profile_id)
                        .await,
                )
            }
            "laboratory.profile.read" => {
                if let Err(reply) = parse_args::<EmptyArgs>(request.arguments) {
                    return reply;
                }
                match self.context.grpc.laboratory_profile_read().await {
                    Ok(profile) => match serde_json::to_value(profile) {
                        Ok(encoded) => {
                            let projected = if shared {
                                project_laboratory_profile_writability(encoded, allow_profile_write)
                            } else {
                                encoded
                            };
                            ToolCallReply::ok(projected)
                        }
                        Err(err) => {
                            ToolCallReply::tool_error("serialization_error", err.to_string())
                        }
                    },
                    Err(err) => ToolCallReply::tool_error("laboratory_profile_failed", err),
                }
            }
            "laboratory.profile.update" => {
                let args: LaboratoryProfileUpdateArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                let trimmed_name = args.name.trim();
                if trimmed_name.is_empty() || trimmed_name.chars().count() > 128 {
                    return ToolCallReply::tool_error(
                        "invalid_arguments",
                        "laboratory name must be 1..=128 characters",
                    );
                }
                if args.description.chars().count() > 500 {
                    return ToolCallReply::tool_error(
                        "invalid_arguments",
                        "laboratory description exceeds 500 characters",
                    );
                }
                if !is_valid_laboratory_icon(&args.icon) {
                    return ToolCallReply::tool_error(
                        "invalid_arguments",
                        "invalid laboratory icon",
                    );
                }
                match self
                    .context
                    .grpc
                    .laboratory_profile_update(
                        trimmed_name.to_owned(),
                        args.description,
                        args.icon,
                        args.revision.to_string(),
                    )
                    .await
                {
                    Ok(updated) => {
                        if let Some(active_id) = self.context.grpc.active_profile_id().await {
                            let updated_name = updated.name.clone();
                            let updated_description = updated.description.clone();
                            let updated_icon = updated.icon.clone();
                            let _ = self
                                .context
                                .supervisor
                                .update_saved_config(move |saved| {
                                    saved.update_cached_metadata(
                                        active_id,
                                        Some(updated_name),
                                        Some(updated_description),
                                        Some(updated_icon),
                                        None,
                                    );
                                })
                                .await;
                        }
                        match serde_json::to_value(updated) {
                            Ok(encoded) => {
                                let projected = if shared {
                                    project_laboratory_profile_writability(
                                        encoded,
                                        allow_profile_write,
                                    )
                                } else {
                                    encoded
                                };
                                ToolCallReply::ok(projected)
                            }
                            Err(err) => {
                                ToolCallReply::tool_error("serialization_error", err.to_string())
                            }
                        }
                    }
                    Err(err) => ToolCallReply::tool_error("laboratory_profile_update_failed", err),
                }
            }
            "hub.config.read" => {
                match simulation::handle_simulation_tool(
                    &self.context.grpc,
                    &self.context.workflows,
                    "hub.config.read",
                    request.arguments,
                    &request.cancellation,
                )
                .await
                {
                    Ok(encoded) => {
                        let projected = if shared {
                            project_shared_hub_config(encoded)
                        } else {
                            encoded
                        };
                        ToolCallReply::ok(projected)
                    }
                    Err(err) => ToolCallReply::tool_error("hub_config_read_failed", err),
                }
            }
            "hub.config.update"
            | "simulation.devices"
            | "simulation.status"
            | "simulation.environment"
            | "simulation.inspect"
            | "simulation.room"
            | "simulation.preview"
            | "simulation.catalog"
            | "simulation.scenes.list"
            | "simulation.observe"
            | "simulation.save"
            | "simulation.start"
            | "simulation.stop"
            | "simulation.reset"
            | "simulation.command"
            | "simulation.scenes.select"
            | "simulation.scenes.create"
            | "simulation.scenes.update"
            | "simulation.scenes.delete" => map_string_result(
                simulation::handle_simulation_tool(
                    &self.context.grpc,
                    &self.context.workflows,
                    &request.tool_name,
                    request.arguments,
                    &request.cancellation,
                )
                .await,
            ),
            "workflow.list" => {
                let args: WorkflowListArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(self.context.workflows.list(args.limit, args.before).await)
            }
            "workflow.read" => {
                let args: WorkflowReadArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(self.context.workflows.read(args.workflow_id).await)
            }
            "workflow.save" => {
                let args: WorkflowSaveArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(
                    self.context
                        .workflows
                        .save(args.workflow_id, args.expected_revision, args.definition)
                        .await,
                )
            }
            "workflow.check" => {
                let args: WorkflowCheckArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(
                    self.context
                        .workflows
                        .check(
                            self.context.grpc.as_ref(),
                            args.target,
                            args.workflow_id,
                            args.revision,
                        )
                        .await,
                )
            }
            "workflow.start" => {
                let start_request: StartRequest = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                let driver: Arc<dyn WorkflowDeviceDriver> =
                    Arc::clone(&self.context.grpc) as Arc<dyn WorkflowDeviceDriver>;
                map_workflow_result(
                    self.context
                        .workflows
                        .start(driver, start_request, subject)
                        .await,
                )
            }
            "workflow.confirm" => {
                let args: WorkflowConfirmArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(
                    self.context
                        .workflows
                        .confirm(
                            args.run_id,
                            args.step_id,
                            args.revision,
                            args.target,
                            args.reviewed_step,
                        )
                        .await,
                )
            }
            "workflow.stop" => {
                let args: WorkflowRunIdArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(self.context.workflows.stop(args.run_id).await)
            }
            "workflow.run.read" => {
                let args: WorkflowRunIdArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(self.context.workflows.run_read(args.run_id).await)
            }
            "workflow.run.events" => {
                let args: WorkflowRunEventsArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                map_workflow_result(
                    self.context
                        .workflows
                        .run_events(args.run_id, args.after, args.limit, args.wait_ms)
                        .await,
                )
            }
            "workflow.await" => {
                let args: WorkflowAwaitArgs = match parse_args(request.arguments) {
                    Ok(parsed) => parsed,
                    Err(reply) => return reply,
                };
                match self
                    .context
                    .workflows
                    .await_run(
                        args.workflow_id,
                        args.revision,
                        args.run_id,
                        args.after_run_id,
                        None,
                        &request.cancellation,
                    )
                    .await
                {
                    Ok(Some(snapshot)) => serialize_reply(snapshot),
                    Ok(None) => ToolCallReply::ok(json!({
                        "settled": false,
                        "run": Value::Null,
                    })),
                    Err(err) => ToolCallReply::tool_error(err.code(), err.to_string()),
                }
            }
            _ => {
                ToolCallReply::rpc_error(-32601, format!("unhandled tool '{}'", request.tool_name))
            }
        }
    }

    async fn handle_media_stop(&self, reason: &str) {
        self.context.media.stop_all(reason).await;
    }
}

impl OpenSdlDispatcher {
    async fn handle_runtime_connect(
        &self,
        request: ToolCallRequest,
        replace_pairing: bool,
    ) -> ToolCallReply {
        let has_profile_id = request
            .arguments
            .as_object()
            .is_some_and(|map| map.contains_key("profile_id"));
        if has_profile_id {
            let args: ConnectSavedArgs = match parse_args(request.arguments) {
                Ok(parsed) => parsed,
                Err(reply) => return reply,
            };
            if replace_pairing {
                if let Some(ref conn) = args.connection {
                    if !matches!(
                        conn,
                        OpenSdlConnection::Remote {
                            auth: RemoteAuth::PublicKey,
                            ..
                        }
                    ) {
                        return ToolCallReply::tool_error(
                            "invalid_arguments",
                            "runtime.pair requires a remote public_key connection",
                        );
                    }
                }
            }
            return map_string_result(
                self.context
                    .supervisor
                    .connect_saved(
                        args.profile_id,
                        args.connection.as_ref(),
                        replace_pairing,
                        &request.host,
                        &request.cancellation,
                    )
                    .await,
            );
        }
        let config: OpenSdlConfig = match parse_args(request.arguments) {
            Ok(parsed) => parsed,
            Err(reply) => return reply,
        };
        if replace_pairing
            && !matches!(
                config.connection,
                OpenSdlConnection::Remote {
                    auth: RemoteAuth::PublicKey,
                    ..
                }
            )
        {
            return ToolCallReply::tool_error(
                "invalid_arguments",
                "runtime.pair requires a remote public_key connection",
            );
        }
        map_string_result(
            self.context
                .supervisor
                .connect_configured(
                    config,
                    replace_pairing,
                    &request.host,
                    &request.cancellation,
                )
                .await,
        )
    }
}
