use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use thiserror::Error;
use uuid::Uuid;

use crate::public_projection::DeviceView;

const MAX_DEFINITION_BYTES: usize = 32 * 1024;
const MAX_TITLE_CHARS: usize = 160;
const MAX_STEPS: usize = 64;
const MAX_LABEL_CHARS: usize = 160;
const MAX_PROMPT_CHARS: usize = 1000;
const MAX_DEVICE_ID_CHARS: usize = 545;
const MAX_ACTION_CHARS: usize = 256;
const MAX_ISSUES: usize = 128;
const MAX_SCHEMA_DEPTH: usize = 16;
const MAX_SCHEMA_NODES: usize = 512;

pub type Contracts = BTreeMap<Uuid, String>;
pub type WorkflowResult<Output> = Result<Output, WorkflowError>;

#[derive(Debug, Error)]
pub enum WorkflowError {
    #[error("workflow_invalid: {0}")]
    Invalid(String),
    #[error("workflow_not_found")]
    NotFound,
    #[error("workflow_conflict: {0}")]
    Conflict(String),
    #[error("workflow_check_stale")]
    CheckStale,
    #[error("workflow_check_failed")]
    CheckFailed,
    #[error("workflow_stopped")]
    Stopped,
    #[error("workflow_state_timeout")]
    StateTimeout,
    #[error("workflow_state_timestamp_invalid")]
    StateTimestampInvalid,
    #[error("workflow_action_contract_changed")]
    ActionContractChanged,
    #[error("workflow_command_failed")]
    CommandFailed,
    #[error("workflow_command_unknown")]
    CommandUnknown,
    #[error("workflow_unavailable: {0}")]
    Unavailable(String),
    #[error("workflow_persistence: {0}")]
    Persistence(String),
}

impl WorkflowError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Invalid(_) => "workflow_invalid",
            Self::NotFound => "workflow_not_found",
            Self::Conflict(_) => "workflow_conflict",
            Self::CheckStale => "workflow_check_stale",
            Self::CheckFailed => "workflow_check_failed",
            Self::Stopped => "workflow_stopped",
            Self::StateTimeout => "workflow_state_timeout",
            Self::StateTimestampInvalid => "workflow_state_timestamp_invalid",
            Self::ActionContractChanged => "workflow_action_contract_changed",
            Self::CommandFailed => "workflow_command_failed",
            Self::CommandUnknown => "workflow_command_unknown",
            Self::Unavailable(_) => "workflow_unavailable",
            Self::Persistence(_) => "workflow_persistence",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Definition {
    pub title: String,
    pub steps: Vec<Step>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Step {
    pub id: Uuid,
    pub label: String,
    #[serde(flatten)]
    pub kind: StepKind,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum StepKind {
    DeviceAction {
        device_id: String,
        action: String,
        params: Value,
        completion: Completion,
        timeout_s: f64,
    },
    WaitDuration {
        duration_s: f64,
    },
    WaitState {
        device_id: String,
        property_pointer: String,
        operator: Operator,
        expected: Value,
        timeout_s: f64,
    },
    ManualConfirm {
        prompt: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ReviewedManualStep {
    pub label: String,
    pub prompt: String,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Completion {
    CommandResult,
    Dispatch,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Operator {
    Eq,
    Ne,
    Gt,
    Gte,
    Lt,
    Lte,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Target {
    #[default]
    Laboratory,
    Simulation,
}

impl Target {
    pub fn is_laboratory(&self) -> bool {
        *self == Self::Laboratory
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub id: Uuid,
    pub revision: u64,
    pub definition_digest: String,
    pub definition: Definition,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartRequest {
    #[serde(default, skip_serializing_if = "Target::is_laboratory")]
    pub target: Target,
    pub workflow_id: Uuid,
    pub revision: u64,
    pub definition_digest: String,
    pub execution_digest: String,
    pub definition: Definition,
    pub runtime_epoch: u64,
    pub run_id: Uuid,
    pub expires_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CheckResult {
    #[serde(skip_serializing_if = "Target::is_laboratory")]
    pub target: Target,
    pub workflow_id: Uuid,
    pub revision: u64,
    pub definition_digest: String,
    pub execution_digest: String,
    pub definition: Definition,
    pub issues: Vec<Issue>,
    pub runtime_epoch: u64,
    pub expires_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Issue {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_id: Option<Uuid>,
    pub path: String,
    pub code: String,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Running,
    AwaitingConfirmation,
    Succeeded,
    Failed,
    Stopped,
    Interrupted,
}

impl RunStatus {
    pub fn active(self) -> bool {
        matches!(self, Self::Running | Self::AwaitingConfirmation)
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StepStatus {
    Pending,
    Dispatching,
    Running,
    AwaitingConfirmation,
    Succeeded,
    Failed,
    Stopped,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Run {
    #[serde(default, skip_serializing_if = "Target::is_laboratory")]
    pub target: Target,
    pub id: Uuid,
    pub workflow_id: Uuid,
    pub workflow_revision: u64,
    pub revision: u64,
    pub definition_digest: String,
    pub runtime_epoch: u64,
    pub status: RunStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_step_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_by_subject: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct StepState {
    pub step_id: Uuid,
    pub position: usize,
    pub status: StepStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
}

pub struct StepUpdate {
    pub step_id: Uuid,
    pub status: StepStatus,
    pub command_id: Option<Uuid>,
    pub result: Option<Value>,
    pub error_code: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct RunEvent {
    pub sequence: u64,
    pub at: i64,
    pub run_revision: u64,
    pub run_status: RunStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<StepState>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct RunEventsPage {
    pub events: Vec<RunEvent>,
    pub next_sequence: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct RunSnapshot {
    pub run: Run,
    pub definition: Definition,
    pub steps: Vec<StepState>,
    pub last_sequence: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DraftCursor {
    pub updated_at: i64,
    pub id: Uuid,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct DraftSummary {
    pub id: Uuid,
    pub revision: u64,
    pub title: String,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct DraftPage {
    pub drafts: Vec<DraftSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before: Option<DraftCursor>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct DraftRead {
    pub draft: Draft,
    pub recent_runs: Vec<Run>,
}

pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest_bytes = Sha256::digest(bytes);
    let mut output = String::with_capacity(64);
    for octet in digest_bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut output, "{octet:02x}");
    }
    output
}

pub fn canonical_json_bytes(value: Value) -> WorkflowResult<Vec<u8>> {
    let normalized = sort_json_keys(value);
    serde_json::to_vec(&normalized)
        .map_err(|err| WorkflowError::Invalid(format!("canonical encoding failed: {err}")))
}

fn sort_json_keys(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let ordered: BTreeMap<String, Value> = map
                .into_iter()
                .map(|(entry_key, entry_val)| (entry_key, sort_json_keys(entry_val)))
                .collect();
            let mut sorted_map = serde_json::Map::with_capacity(ordered.len());
            for (entry_key, entry_val) in ordered {
                sorted_map.insert(entry_key, entry_val);
            }
            Value::Object(sorted_map)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(sort_json_keys).collect()),
        other => other,
    }
}

pub fn canonical_definition_bytes(definition: &Definition) -> WorkflowResult<Vec<u8>> {
    let encoded = serde_json::to_value(definition)
        .map_err(|err| WorkflowError::Invalid(format!("invalid definition: {err}")))?;
    let bytes = canonical_json_bytes(encoded)?;
    if bytes.len() > MAX_DEFINITION_BYTES
        || definition.title.trim().is_empty()
        || definition.title.chars().count() > MAX_TITLE_CHARS
        || definition.steps.is_empty()
        || definition.steps.len() > MAX_STEPS
    {
        return Err(WorkflowError::Invalid(
            "definition exceeds bounds or is empty".to_owned(),
        ));
    }
    let mut seen_ids = HashSet::new();
    for step in &definition.steps {
        if step.id.is_nil()
            || !seen_ids.insert(step.id)
            || step.label.chars().count() > MAX_LABEL_CHARS
        {
            return Err(WorkflowError::Invalid(
                "step identifier or label is invalid".to_owned(),
            ));
        }
        match &step.kind {
            StepKind::DeviceAction {
                device_id,
                action,
                params,
                ..
            } if device_id.chars().count() > MAX_DEVICE_ID_CHARS
                || action.chars().count() > MAX_ACTION_CHARS
                || !params.is_object() =>
            {
                return Err(WorkflowError::Invalid(
                    "device_action step fields are invalid".to_owned(),
                ));
            }
            StepKind::WaitState {
                device_id,
                expected,
                ..
            } if device_id.chars().count() > MAX_DEVICE_ID_CHARS
                || expected.is_object()
                || expected.is_array() =>
            {
                return Err(WorkflowError::Invalid(
                    "wait_state step fields are invalid".to_owned(),
                ));
            }
            StepKind::ManualConfirm { prompt } if prompt.chars().count() > MAX_PROMPT_CHARS => {
                return Err(WorkflowError::Invalid(
                    "manual_confirm prompt exceeds length limit".to_owned(),
                ));
            }
            _ => {}
        }
    }
    Ok(bytes)
}

pub fn validate_definition(
    definition: &Definition,
    devices: &BTreeMap<String, DeviceView>,
) -> Vec<Issue> {
    let mut issues = Vec::new();
    if definition.title.trim().is_empty() {
        issues.push(Issue {
            step_id: None,
            path: "/title".to_owned(),
            code: "required".to_owned(),
        });
    }
    if definition.steps.is_empty() {
        issues.push(Issue {
            step_id: None,
            path: "/steps".to_owned(),
            code: "required".to_owned(),
        });
    }
    for (step_index, step) in definition.steps.iter().enumerate() {
        let mut push_issue = |field: &str, code: &str| {
            if issues.len() < MAX_ISSUES {
                issues.push(Issue {
                    step_id: Some(step.id),
                    path: format!("/steps/{step_index}/{field}"),
                    code: code.to_owned(),
                });
            }
        };
        match &step.kind {
            StepKind::WaitDuration { duration_s } => {
                if !valid_duration(*duration_s, 86_400.0) {
                    push_issue("duration_s", "duration_invalid");
                }
            }
            StepKind::ManualConfirm { prompt } => {
                if prompt.trim().is_empty() {
                    push_issue("prompt", "required");
                }
            }
            StepKind::WaitState {
                device_id,
                property_pointer,
                operator,
                expected,
                timeout_s,
            } => {
                if !devices.get(device_id).is_some_and(|dev| dev.online) {
                    push_issue("device_id", "device_unavailable");
                }
                if !public_pointer(property_pointer) {
                    push_issue("property_pointer", "property_unavailable");
                }
                if expected.is_null()
                    || (!matches!(operator, Operator::Eq | Operator::Ne) && !expected.is_number())
                {
                    push_issue("expected", "expectation_invalid");
                }
                if !valid_duration(*timeout_s, 86_400.0) {
                    push_issue("timeout_s", "duration_invalid");
                }
            }
            StepKind::DeviceAction {
                device_id,
                action,
                params,
                completion,
                timeout_s,
            } => {
                if *timeout_s < 1.0 || !valid_duration(*timeout_s, 300.0) {
                    push_issue("timeout_s", "duration_invalid");
                }
                match devices.get(device_id).filter(|dev| dev.online) {
                    None => push_issue("device_id", "device_unavailable"),
                    Some(device) => match device.actions.iter().find(|entry| entry.name == *action)
                    {
                        None => push_issue("action", "action_unavailable"),
                        Some(action_view) => {
                            match validate_params(&action_view.params_schema, params) {
                                Ok(paths) => {
                                    for path in paths {
                                        push_issue(&format!("params{path}"), "parameters_invalid");
                                    }
                                }
                                Err(_) => push_issue("action", "schema_invalid"),
                            }
                        }
                    },
                }
                if *completion == Completion::Dispatch
                    && !definition
                        .steps
                        .get(step_index + 1)
                        .is_some_and(|next_step| {
                            !matches!(next_step.kind, StepKind::DeviceAction { .. })
                        })
                {
                    push_issue("completion", "following_wait_required");
                }
            }
        }
    }
    issues
}

pub fn contract_fingerprints(
    definition: &Definition,
    devices: &BTreeMap<String, DeviceView>,
) -> WorkflowResult<Contracts> {
    let mut contracts = Contracts::new();
    for step in &definition.steps {
        if let StepKind::DeviceAction {
            device_id, action, ..
        } = &step.kind
        {
            if let Some(device) = devices.get(device_id) {
                if let Some(action_view) = device.actions.iter().find(|entry| entry.name == *action)
                {
                    let payload = json!({
                        "device_id": device.device_id,
                        "device_type": device.device_type,
                        "description": device.description,
                        "role": device.role,
                        "action": action_view,
                    });
                    contracts.insert(step.id, sha256_hex(&canonical_json_bytes(payload)?));
                }
            }
        }
    }
    Ok(contracts)
}

pub fn execution_digest(
    target: Target,
    runtime_epoch: u64,
    draft: &Draft,
    expires_at: i64,
    contracts: &Contracts,
) -> WorkflowResult<String> {
    let payload = json!({
        "schema": "workflow-check/1",
        "target": target,
        "runtime_epoch": runtime_epoch,
        "workflow_id": draft.id,
        "revision": draft.revision,
        "definition_digest": draft.definition_digest,
        "expires_at": expires_at,
        "contracts": contracts,
    });
    Ok(sha256_hex(&canonical_json_bytes(payload)?))
}

pub fn start_fingerprint(start: &StartRequest) -> WorkflowResult<String> {
    let encoded = serde_json::to_value(start)
        .map_err(|err| WorkflowError::Invalid(format!("invalid start request: {err}")))?;
    Ok(sha256_hex(&canonical_json_bytes(encoded)?))
}

pub fn valid_duration(value: f64, max_seconds: f64) -> bool {
    value.is_finite() && value > 0.0 && value <= max_seconds
}

pub fn evaluate_predicate(actual: &Value, operator: Operator, expected: &Value) -> bool {
    if let (Some(left_num), Some(right_num)) = (actual.as_f64(), expected.as_f64()) {
        return match operator {
            Operator::Eq => left_num == right_num,
            Operator::Ne => left_num != right_num,
            Operator::Gt => left_num > right_num,
            Operator::Gte => left_num >= right_num,
            Operator::Lt => left_num < right_num,
            Operator::Lte => left_num <= right_num,
        };
    }
    let same_scalar = (actual.is_string() && expected.is_string())
        || (actual.is_boolean() && expected.is_boolean());
    same_scalar
        && match operator {
            Operator::Eq => actual == expected,
            Operator::Ne => actual != expected,
            _ => false,
        }
}

pub fn public_pointer(pointer: &str) -> bool {
    if !pointer.starts_with('/') || pointer.len() > 512 {
        return false;
    }
    for segment in pointer.split('/').skip(1) {
        let mut chars = segment.chars();
        while let Some(character) = chars.next() {
            if character == '~' && !matches!(chars.next(), Some('0' | '1')) {
                return false;
            }
        }
    }
    let rest = &pointer[1..];
    if let Some(model_key) = pointer.strip_prefix("/model_state/values/") {
        return !model_key.is_empty() && !model_key.contains('/');
    }
    !rest.contains('/') && is_public_scalar_field(rest)
}

fn is_public_scalar_field(field_name: &str) -> bool {
    if field_name.is_empty()
        || field_name.len() > 128
        || field_name.chars().any(|character| character.is_control())
    {
        return false;
    }
    if matches!(
        field_name,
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
    !field_name.contains("secret")
        && !field_name.contains("credential")
        && !field_name.contains("path")
}

fn validate_params(schema: &Value, params: &Value) -> WorkflowResult<Vec<String>> {
    let mut visited_nodes = 0usize;
    if !bounded_schema(schema, 0, &mut visited_nodes) {
        return Err(WorkflowError::Invalid("schema exceeds bounds".to_owned()));
    }
    let mut paths = Vec::new();
    collect_schema_issues(schema, params, "", &mut paths);
    Ok(paths)
}

fn bounded_schema(schema: &Value, depth: usize, visited_nodes: &mut usize) -> bool {
    if depth > MAX_SCHEMA_DEPTH || *visited_nodes >= MAX_SCHEMA_NODES {
        return false;
    }
    *visited_nodes += 1;
    match schema {
        Value::Object(map) => map
            .values()
            .all(|child| bounded_schema(child, depth + 1, visited_nodes)),
        Value::Array(items) => items
            .iter()
            .all(|child| bounded_schema(child, depth + 1, visited_nodes)),
        _ => true,
    }
}

fn collect_schema_issues(schema: &Value, value: &Value, path: &str, issues: &mut Vec<String>) {
    let Some(schema_obj) = schema.as_object() else {
        return;
    };
    if let Some(expected_type) = schema_obj.get("type").and_then(Value::as_str) {
        let type_matches = match expected_type {
            "object" => value.is_object(),
            "array" => value.is_array(),
            "string" => value.is_string(),
            "number" => value.is_number(),
            "integer" => {
                value.as_i64().is_some()
                    || value.as_u64().is_some()
                    || value
                        .as_f64()
                        .is_some_and(|num| num.is_finite() && num.fract() == 0.0)
            }
            "boolean" => value.is_boolean(),
            "null" => value.is_null(),
            _ => true,
        };
        if !type_matches {
            issues.push(path.to_owned());
            return;
        }
    }
    if let Some(enum_values) = schema_obj.get("enum").and_then(Value::as_array) {
        if !enum_values.contains(value) {
            issues.push(path.to_owned());
        }
    }
    if let Some(number_val) = value.as_f64() {
        if let Some(min_val) = schema_obj.get("minimum").and_then(Value::as_f64) {
            if number_val < min_val {
                issues.push(path.to_owned());
            }
        }
        if let Some(max_val) = schema_obj.get("maximum").and_then(Value::as_f64) {
            if number_val > max_val {
                issues.push(path.to_owned());
            }
        }
    }
    if let Some(text_val) = value.as_str() {
        let char_count = text_val.chars().count();
        if let Some(min_len) = schema_obj.get("minLength").and_then(Value::as_u64) {
            if (char_count as u64) < min_len {
                issues.push(path.to_owned());
            }
        }
        if let Some(max_len) = schema_obj.get("maxLength").and_then(Value::as_u64) {
            if (char_count as u64) > max_len {
                issues.push(path.to_owned());
            }
        }
    }
    if let Some(object_val) = value.as_object() {
        if let Some(required_fields) = schema_obj.get("required").and_then(Value::as_array) {
            for req in required_fields {
                if let Some(field_name) = req.as_str() {
                    if !object_val.contains_key(field_name) {
                        issues.push(format!("{path}/{field_name}"));
                    }
                }
            }
        }
        let properties = schema_obj.get("properties").and_then(Value::as_object);
        let reject_additional = schema_obj
            .get("additionalProperties")
            .and_then(Value::as_bool)
            == Some(false);
        for (prop_key, prop_val) in object_val {
            if let Some(prop_schema) = properties.and_then(|props| props.get(prop_key)) {
                collect_schema_issues(prop_schema, prop_val, &format!("{path}/{prop_key}"), issues);
            } else if reject_additional {
                issues.push(format!("{path}/{prop_key}"));
            }
        }
    }
}
