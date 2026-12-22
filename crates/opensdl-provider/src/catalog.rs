use std::collections::HashSet;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use serde_json::{json, Value};

pub const TOOLS_JSON_RAW: &str = include_str!("../../../liyanlabs-plugin/tools.json");
pub const EXPECTED_TOOL_SCHEMA: &str = "liyanlabs.plugin-tools/1";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolCatalogDocument {
    pub schema: String,
    pub tools: Vec<DeclaredTool>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmationPreviewField {
    pub label_key: String,
    pub arg_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmationPreviewIdentityCard {
    pub title_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge_key: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmationPreview {
    pub title_key: String,
    pub summary_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warning_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub risk_level: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<ConfirmationPreviewField>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity_card: Option<ConfirmationPreviewIdentityCard>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeclaredTool {
    pub name: String,
    pub description: String,
    pub read_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destructive: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idempotent: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team_role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect_class: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coalesce_ttl_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmation_preview: Option<ConfirmationPreview>,
    pub input_schema: Box<RawValue>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolAnnotations {
    pub read_only_hint: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub destructive_hint: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idempotent_hint: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolDescriptor<'tool> {
    pub name: &'tool str,
    pub description: &'tool str,
    pub input_schema: &'tool RawValue,
    pub annotations: McpToolAnnotations,
}

static CATALOG_CACHE: OnceLock<ToolCatalogDocument> = OnceLock::new();

pub fn catalog() -> &'static ToolCatalogDocument {
    CATALOG_CACHE.get_or_init(|| {
        serde_json::from_str::<ToolCatalogDocument>(TOOLS_JSON_RAW)
            .expect("embedded liyanlabs-plugin/tools.json must be valid")
    })
}

pub fn find_tool(name: &str) -> Option<&'static DeclaredTool> {
    catalog().tools.iter().find(|entry| entry.name == name)
}

pub fn tools_list_value() -> Value {
    let entries: Vec<McpToolDescriptor<'_>> = catalog()
        .tools
        .iter()
        .map(|declared| McpToolDescriptor {
            name: &declared.name,
            description: &declared.description,
            input_schema: declared.input_schema.as_ref(),
            annotations: McpToolAnnotations {
                read_only_hint: declared.read_only,
                destructive_hint: declared.destructive,
                idempotent_hint: declared.idempotent,
            },
        })
        .collect();
    json!({ "tools": entries })
}

pub fn validate_catalog(document: &ToolCatalogDocument) -> Result<(), String> {
    if document.schema != EXPECTED_TOOL_SCHEMA {
        return Err(format!("unexpected catalog schema: {}", document.schema));
    }
    if document.tools.is_empty() || document.tools.len() > 512 {
        return Err(format!("invalid tool count: {}", document.tools.len()));
    }
    let mut seen_names = HashSet::with_capacity(document.tools.len());
    for tool in &document.tools {
        validate_single_tool(tool, &mut seen_names)?;
    }
    Ok(())
}

fn validate_single_tool<'item>(
    tool: &'item DeclaredTool,
    seen_names: &mut HashSet<&'item str>,
) -> Result<(), String> {
    if !valid_tool_name(&tool.name) {
        return Err(format!("invalid tool name: {}", tool.name));
    }
    if !seen_names.insert(tool.name.as_str()) {
        return Err(format!("duplicate tool name: {}", tool.name));
    }
    if tool.description.is_empty()
        || tool.description.len() > 4096
        || tool.description.contains('\0')
        || tool.description.contains('\r')
    {
        return Err(format!("invalid description for {}", tool.name));
    }
    let schema_value: Value = serde_json::from_str(tool.input_schema.get())
        .map_err(|err| format!("invalid inputSchema JSON for {}: {err}", tool.name))?;
    if schema_value.get("type").and_then(Value::as_str) != Some("object") {
        return Err(format!("inputSchema must be object for {}", tool.name));
    }
    if let Some(visibility) = tool.visibility.as_deref() {
        if !matches!(visibility, "model" | "client_module" | "both" | "internal") {
            return Err(format!("invalid visibility for {}", tool.name));
        }
    }
    if let Some(team_role) = tool.team_role.as_deref() {
        if !matches!(team_role, "viewer" | "operator" | "manager" | "owner_only") {
            return Err(format!("invalid teamRole for {}", tool.name));
        }
    }
    let effective_effect = match tool.effect_class.as_deref() {
        Some("read") => {
            if !tool.read_only {
                return Err(format!(
                    "read effectClass requires readOnly for {}",
                    tool.name
                ));
            }
            "read"
        }
        Some("local_reversible") => {
            if tool.read_only {
                return Err(format!(
                    "local_reversible conflicts with readOnly for {}",
                    tool.name
                ));
            }
            "local_reversible"
        }
        Some("external_writes") => {
            if tool.read_only {
                return Err(format!(
                    "external_writes conflicts with readOnly for {}",
                    tool.name
                ));
            }
            "external_writes"
        }
        Some(other) => return Err(format!("invalid effectClass {other} for {}", tool.name)),
        None => {
            if tool.read_only {
                "read"
            } else if tool.destructive == Some(true) {
                "external_writes"
            } else {
                "local_reversible"
            }
        }
    };
    if tool.destructive == Some(true) && effective_effect != "external_writes" {
        return Err(format!(
            "destructive tool {} must use external_writes",
            tool.name
        ));
    }
    if let Some(confirmation) = tool.confirmation.as_deref() {
        if !matches!(confirmation, "policy" | "always" | "never") {
            return Err(format!("invalid confirmation for {}", tool.name));
        }
        if effective_effect == "external_writes" && confirmation == "never" {
            return Err(format!(
                "external_writes tool {} cannot disable confirmation",
                tool.name
            ));
        }
    }
    if let Some(timeout) = tool.timeout_seconds {
        if !(1..=300).contains(&timeout) {
            return Err(format!("timeoutSeconds out of bounds for {}", tool.name));
        }
    }
    if let Some(ttl_ms) = tool.coalesce_ttl_ms {
        if ttl_ms > 1000 || (ttl_ms > 0 && !tool.read_only) {
            return Err(format!("invalid coalesceTtlMs for {}", tool.name));
        }
    }
    if let Some(preview) = &tool.confirmation_preview {
        validate_confirmation_preview(&tool.name, preview)?;
    }
    Ok(())
}

fn validate_confirmation_preview(
    tool_name: &str,
    preview: &ConfirmationPreview,
) -> Result<(), String> {
    if !valid_preview_key(&preview.title_key) || !valid_preview_key(&preview.summary_key) {
        return Err(format!("invalid preview keys for {tool_name}"));
    }
    if let Some(warning_key) = preview.warning_key.as_deref() {
        if !valid_preview_key(warning_key) {
            return Err(format!("invalid warningKey for {tool_name}"));
        }
    }
    if let Some(risk_level) = preview.risk_level.as_deref() {
        if !matches!(risk_level, "standard" | "high") {
            return Err(format!("invalid riskLevel for {tool_name}"));
        }
    }
    if preview.fields.len() > 16 {
        return Err(format!("too many preview fields for {tool_name}"));
    }
    for field in &preview.fields {
        if !valid_preview_key(&field.label_key) || !valid_arg_path(&field.arg_path) {
            return Err(format!("invalid preview field for {tool_name}"));
        }
        if let Some(format) = field.format.as_deref() {
            if !matches!(format, "text" | "number" | "duration_s" | "json" | "code") {
                return Err(format!("invalid preview field format for {tool_name}"));
            }
        }
    }
    if let Some(card) = &preview.identity_card {
        if !valid_arg_path(&card.title_path) {
            return Err(format!("invalid identityCard titlePath for {tool_name}"));
        }
        if let Some(subtitle_path) = card.subtitle_path.as_deref() {
            if !valid_arg_path(subtitle_path) {
                return Err(format!("invalid identityCard subtitlePath for {tool_name}"));
            }
        }
        if let Some(badge_key) = card.badge_key.as_deref() {
            if !valid_preview_key(badge_key) {
                return Err(format!("invalid identityCard badgeKey for {tool_name}"));
            }
        }
    }
    Ok(())
}

fn valid_tool_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.is_empty() || bytes.len() > 128 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_alphanumeric() || first == b'_') {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|octet| octet.is_ascii_alphanumeric() || matches!(octet, b'_' | b'.' | b':' | b'-'))
}

fn valid_preview_key(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|octet| octet.is_ascii_alphanumeric() || matches!(octet, b'.' | b'_' | b'-'))
}

fn valid_arg_path(value: &str) -> bool {
    if value.is_empty() || value.len() > 128 {
        return false;
    }
    value.split('.').all(|segment| {
        !segment.is_empty()
            && segment
                .bytes()
                .all(|octet| octet.is_ascii_alphanumeric() || octet == b'_')
    })
}
