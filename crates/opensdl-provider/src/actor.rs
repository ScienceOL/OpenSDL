use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::catalog::DeclaredTool;

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct InvocationActor {
    pub user_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_owner: Option<bool>,
}

impl InvocationActor {
    pub fn validate(&self) -> Result<(), String> {
        if !is_valid_actor_field(&self.user_id, 256) {
            return Err("invalid invocation actor user_id".to_owned());
        }
        if self
            .team_id
            .as_deref()
            .is_some_and(|value| !is_valid_actor_field(value, 128))
        {
            return Err("invalid invocation actor team_id".to_owned());
        }
        if self
            .share_id
            .as_deref()
            .is_some_and(|value| !is_valid_actor_field(value, 128))
        {
            return Err("invalid invocation actor share_id".to_owned());
        }
        if self
            .role
            .as_deref()
            .is_some_and(|value| !is_valid_actor_field(value, 128))
        {
            return Err("invalid invocation actor role".to_owned());
        }
        Ok(())
    }
}

fn is_valid_actor_field(value: &str, max_bytes: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max_bytes && !value.chars().any(char::is_control)
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InvocationWorkspace {
    pub source_id: String,
    pub device_id: String,
    pub workdir: String,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InvocationMeta {
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub workspace: Option<InvocationWorkspace>,
    #[serde(default)]
    pub launch_authorization: Option<Value>,
    #[serde(default)]
    pub actor: Option<InvocationActor>,
    #[serde(default)]
    pub expires_at: Option<i64>,
}

impl InvocationMeta {
    pub fn validate(&self) -> Result<(), String> {
        if let Some(actor) = self.actor.as_ref() {
            actor.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum TeamRole {
    None,
    Viewer,
    Operator,
    Manager,
    OwnerOnly,
}

impl TeamRole {
    pub fn parse_declared(raw: Option<&str>, read_only: bool) -> Self {
        match raw {
            Some("viewer") => Self::Viewer,
            Some("operator") => Self::Operator,
            Some("manager") => Self::Manager,
            Some("owner_only") => Self::OwnerOnly,
            _ if read_only => Self::Viewer,
            _ => Self::OwnerOnly,
        }
    }

    pub fn parse_actor_role(raw: Option<&str>) -> Self {
        match raw {
            Some("viewer") => Self::Viewer,
            Some("operator") => Self::Operator,
            Some("manager") | Some("admin") => Self::Manager,
            Some("owner") => Self::OwnerOnly,
            _ => Self::None,
        }
    }
}

pub fn is_shared_actor(actor: Option<&InvocationActor>, owner_user_id: Option<&str>) -> bool {
    let Some(current_actor) = actor else {
        return false;
    };
    if current_actor.is_owner == Some(false) {
        return true;
    }
    if current_actor
        .share_id
        .as_deref()
        .is_some_and(|share| !share.trim().is_empty())
    {
        return true;
    }
    if current_actor
        .team_id
        .as_deref()
        .is_some_and(|team| !team.trim().is_empty())
        && current_actor.is_owner != Some(true)
    {
        if let Some(owner) = owner_user_id {
            if !owner.is_empty() && current_actor.user_id != owner {
                return true;
            }
        } else if current_actor.role.as_deref() != Some("owner") {
            return true;
        }
    }
    if let Some(owner) = owner_user_id {
        if !owner.is_empty() && !current_actor.user_id.is_empty() && current_actor.user_id != owner
        {
            return true;
        }
    }
    false
}

pub fn actor_role(actor: Option<&InvocationActor>, owner_user_id: Option<&str>) -> TeamRole {
    if !is_shared_actor(actor, owner_user_id) {
        return TeamRole::OwnerOnly;
    }
    let Some(current_actor) = actor else {
        return TeamRole::OwnerOnly;
    };
    TeamRole::parse_actor_role(current_actor.role.as_deref())
}

pub fn authorize_tool(
    tool: &DeclaredTool,
    actor: Option<&InvocationActor>,
    owner_user_id: Option<&str>,
) -> Result<(), String> {
    if !is_shared_actor(actor, owner_user_id) {
        return Ok(());
    }
    let required = TeamRole::parse_declared(tool.team_role.as_deref(), tool.read_only);
    let granted = actor_role(actor, owner_user_id);
    if required == TeamRole::OwnerOnly {
        return Err(format!(
            "tool '{}' is restricted to the laboratory owner",
            tool.name
        ));
    }
    if granted >= required {
        Ok(())
    } else {
        Err(format!(
            "shared actor role does not permit tool '{}'",
            tool.name
        ))
    }
}

pub fn profile_writes_allowed(
    actor: Option<&InvocationActor>,
    owner_user_id: Option<&str>,
) -> bool {
    actor_role(actor, owner_user_id) >= TeamRole::Manager
}

pub fn actor_subject(
    actor: Option<&InvocationActor>,
    owner_user_id: Option<&str>,
) -> Option<String> {
    actor
        .map(|entry| entry.user_id.trim())
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            owner_user_id
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
        })
}

pub fn project_shared_runtime_inspect(value: Value, allow_profile_write: bool) -> Value {
    let Some(source) = value.as_object() else {
        return Value::Object(Map::new());
    };
    let mut projected = Map::new();
    if let Some(selected_profile_id) = source.get("selected_profile_id") {
        projected.insert(
            "selected_profile_id".to_owned(),
            selected_profile_id.clone(),
        );
    }
    if let Some(status_value) = source.get("status") {
        projected.insert(
            "status".to_owned(),
            project_shared_runtime_status(status_value.clone(), allow_profile_write),
        );
    }
    if let Some(hub_value) = source.get("hub") {
        let projected_hub = if hub_value.is_null() {
            Value::Null
        } else {
            project_shared_hub_config(hub_value.clone())
        };
        projected.insert("hub".to_owned(), projected_hub);
    }
    Value::Object(projected)
}

pub fn project_shared_runtime_status(value: Value, allow_profile_write: bool) -> Value {
    let Some(source) = value.as_object() else {
        return Value::Object(Map::new());
    };
    let mut projected = Map::new();
    for field_name in [
        "state",
        "instance",
        "last_error",
        "profile_id",
        "capabilities",
        "simulation",
    ] {
        if let Some(field_value) = source.get(field_name) {
            projected.insert(field_name.to_owned(), field_value.clone());
        }
    }
    if let Some(profile_value) = source.get("laboratory") {
        let projected_profile = if profile_value.is_null() {
            Value::Null
        } else {
            project_laboratory_profile_writability(profile_value.clone(), allow_profile_write)
        };
        projected.insert("laboratory".to_owned(), projected_profile);
    }
    Value::Object(projected)
}

pub fn project_shared_hub_config(value: Value) -> Value {
    let Some(source) = value.as_object() else {
        return Value::Object(Map::new());
    };
    let mut projected = Map::new();
    for field_name in ["origin", "default_origin", "customized"] {
        if let Some(field_value) = source.get(field_name) {
            projected.insert(field_name.to_owned(), field_value.clone());
        }
    }
    projected.insert("writable".to_owned(), Value::Bool(false));
    Value::Object(projected)
}

pub fn project_laboratory_profile_writability(
    mut value: Value,
    allow_profile_write: bool,
) -> Value {
    if let Some(object) = value.as_object_mut() {
        let existing_writable = object
            .get("writable")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        object.insert(
            "writable".to_owned(),
            Value::Bool(existing_writable && allow_profile_write),
        );
    }
    value
}
