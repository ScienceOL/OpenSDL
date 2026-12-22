use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::public_projection::is_valid_laboratory_icon;

pub const CONFIG_FILE_NAME: &str = "opensdl-config.json";
pub const ACTIVE_CLI_FILE_NAME: &str = "active-cli.json";
pub const ACTIVE_CLI_SCHEMA: &str = "liyanlabs.opensdl.active-cli/1";
pub const MAX_CONFIG_BYTES: u64 = 512 * 1024;
pub const MAX_PROFILES: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RemoteAuth {
    Account,
    PublicKey,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "snake_case", try_from = "ConnectionWire")]
pub enum OpenSdlConnection {
    Local {
        #[serde(default)]
        simulation_only: bool,
    },
    Remote {
        auth: RemoteAuth,
        endpoint: String,
    },
}

impl Default for OpenSdlConnection {
    fn default() -> Self {
        Self::Local {
            simulation_only: false,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConnectionWire {
    mode: String,
    auth: Option<RemoteAuth>,
    endpoint: Option<String>,
    simulation_only: Option<bool>,
}

impl TryFrom<ConnectionWire> for OpenSdlConnection {
    type Error = String;

    fn try_from(wire: ConnectionWire) -> Result<Self, Self::Error> {
        match (
            wire.mode.as_str(),
            wire.auth,
            wire.endpoint,
            wire.simulation_only,
        ) {
            ("local", None, None, simulation_only) => Ok(Self::Local {
                simulation_only: simulation_only.unwrap_or(false),
            }),
            ("remote", Some(auth), Some(endpoint), None) => Ok(Self::Remote {
                auth,
                endpoint: normalize_remote_endpoint(auth, &endpoint)?,
            }),
            _ => Err("invalid OpenSDL connection configuration".to_owned()),
        }
    }
}

pub fn normalize_remote_endpoint(auth: RemoteAuth, raw: &str) -> Result<String, String> {
    if raw.len() > 256 {
        return Err("endpoint exceeds maximum length".to_owned());
    }
    let trimmed = raw.trim();
    let normalized = match auth {
        RemoteAuth::PublicKey => osdl_auth::normalize_endpoint(trimmed),
        RemoteAuth::Account => {
            if trimmed.starts_with("https://") {
                return Err("account mode requires plain HTTP tailnet endpoint".to_owned());
            }
            osdl_auth::normalize_endpoint(trimmed.strip_prefix("http://").unwrap_or(trimmed))
        }
    }
    .map_err(|err| format!("invalid endpoint: {err}"))?;
    Ok(match auth {
        RemoteAuth::Account => normalized.replacen("https://", "http://", 1),
        RemoteAuth::PublicKey => normalized,
    })
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct OpenSdlConfig {
    #[serde(default)]
    pub connection: OpenSdlConnection,
    #[serde(default = "default_instance_name")]
    pub instance: String,
    #[serde(default)]
    pub registry_path: String,
    #[serde(default)]
    pub espnow_gateway_ports: Vec<String>,
    #[serde(default)]
    pub config_path: Option<String>,
    #[serde(default)]
    pub asset_reference: Option<String>,
}

fn default_instance_name() -> String {
    "liyanlabs-desktop".to_owned()
}

impl Default for OpenSdlConfig {
    fn default() -> Self {
        Self {
            connection: OpenSdlConnection::default(),
            instance: default_instance_name(),
            registry_path: String::new(),
            espnow_gateway_ports: Vec::new(),
            config_path: None,
            asset_reference: None,
        }
    }
}

impl OpenSdlConfig {
    pub fn is_simulation_only(&self) -> bool {
        matches!(
            self.connection,
            OpenSdlConnection::Local {
                simulation_only: true
            }
        )
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.instance.is_empty()
            || self.instance.len() > 64
            || !self
                .instance
                .bytes()
                .all(|octet| octet.is_ascii_alphanumeric() || matches!(octet, b'_' | b'-'))
        {
            return Err("invalid instance name".to_owned());
        }
        if self.espnow_gateway_ports.len() > 1
            || self.registry_path.len() > 4096
            || self.registry_path.contains('\0')
            || self
                .config_path
                .as_deref()
                .is_some_and(|path| path.len() > 4096 || path.contains('\0'))
            || self
                .espnow_gateway_ports
                .iter()
                .any(|port| port.len() > 4096 || port.contains('\0'))
        {
            return Err("invalid local runtime paths".to_owned());
        }
        if let OpenSdlConnection::Remote { auth, endpoint } = &self.connection {
            normalize_remote_endpoint(*auth, endpoint)?;
            if !self.registry_path.is_empty()
                || !self.espnow_gateway_ports.is_empty()
                || self.config_path.is_some()
                || self.asset_reference.is_some()
            {
                return Err("remote connection cannot include local hardware paths".to_owned());
            }
            return Ok(());
        }
        let simulation_only = self.is_simulation_only();
        if simulation_only
            && (self.config_path.is_some()
                || !self.registry_path.is_empty()
                || !self.espnow_gateway_ports.is_empty())
        {
            return Err("simulation-only mode cannot include physical flags".to_owned());
        }
        if let Some(reference) = self.asset_reference.as_deref() {
            let valid_digest =
                reference
                    .rsplit_once("@sha256:")
                    .is_some_and(|(prefix, digest_hex)| {
                        !prefix.is_empty()
                            && digest_hex.len() == 64
                            && digest_hex.bytes().all(|octet| {
                                octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet)
                            })
                    });
            if !simulation_only || reference.len() > 4096 || !valid_digest {
                return Err("asset_reference requires simulation-only digest reference".to_owned());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ConnectionProfile {
    pub id: Uuid,
    pub config: OpenSdlConfig,
    #[serde(default)]
    pub adopted: bool,
    #[serde(default)]
    pub cached_name: Option<String>,
    #[serde(default)]
    pub cached_description: Option<String>,
    #[serde(default)]
    pub cached_icon: Option<String>,
    #[serde(default)]
    pub cached_has_physical: Option<bool>,
}

impl ConnectionProfile {
    pub fn has_physical(&self) -> bool {
        self.cached_has_physical
            .unwrap_or(!self.config.is_simulation_only())
    }

    pub fn scope_prefix(&self) -> String {
        if self.adopted {
            String::new()
        } else {
            format!("{}~", self.id.simple())
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedConnectionView<'profile> {
    pub id: Uuid,
    pub adopted: bool,
    pub connection: &'profile OpenSdlConnection,
    pub name: Option<&'profile str>,
    pub description: Option<&'profile str>,
    pub icon: Option<&'profile str>,
    pub has_physical: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Connections {
    pub selected: Option<Uuid>,
    pub profiles: Vec<ConnectionProfile>,
}

impl Connections {
    pub fn load(data_dir: &Path) -> Result<Self, String> {
        let path = data_dir.join(CONFIG_FILE_NAME);
        let file = match std::fs::File::open(&path) {
            Ok(file) => file,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(err) => return Err(format!("failed to open config: {err}")),
        };
        let mut bytes = Vec::new();
        file.take(MAX_CONFIG_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|err| format!("failed to read config: {err}"))?;
        if bytes.len() as u64 > MAX_CONFIG_BYTES {
            return Err("config file exceeds maximum size".to_owned());
        }
        let loaded: Self = serde_json::from_slice(&bytes)
            .map_err(|err| format!("failed to parse config JSON: {err}"))?;
        loaded.validate()?;
        Ok(loaded)
    }

    pub fn save(&self, data_dir: &Path) -> Result<(), String> {
        self.validate()?;
        let encoded = serde_json::to_vec_pretty(self)
            .map_err(|err| format!("failed to encode config: {err}"))?;
        if encoded.len() as u64 > MAX_CONFIG_BYTES {
            return Err("encoded config exceeds maximum size".to_owned());
        }
        write_atomic_private(&data_dir.join(CONFIG_FILE_NAME), &encoded)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.profiles.len() > MAX_PROFILES {
            return Err("profile limit exceeded".to_owned());
        }
        for profile in &self.profiles {
            profile.config.validate()?;
        }
        if self.profiles.is_empty() {
            if self.selected.is_some() {
                return Err("selected profile missing from empty list".to_owned());
            }
        } else if self.selected_profile().is_none() {
            return Err("selected profile not found".to_owned());
        }
        Ok(())
    }

    pub fn selected_profile(&self) -> Option<&ConnectionProfile> {
        self.selected
            .and_then(|profile_id| self.profiles.iter().find(|entry| entry.id == profile_id))
    }

    pub fn profile(&self, profile_id: Uuid) -> Option<&ConnectionProfile> {
        self.profiles.iter().find(|entry| entry.id == profile_id)
    }

    pub fn select(
        &mut self,
        profile_id: Uuid,
        expected_connection: Option<&OpenSdlConnection>,
    ) -> Result<&ConnectionProfile, String> {
        let index = self
            .profiles
            .iter()
            .position(|entry| {
                entry.id == profile_id
                    && expected_connection
                        .is_none_or(|expected| &entry.config.connection == expected)
            })
            .ok_or_else(|| "profile not found".to_owned())?;
        self.selected = Some(profile_id);
        Ok(&self.profiles[index])
    }

    pub fn upsert(&mut self, config: OpenSdlConfig) -> Result<&ConnectionProfile, String> {
        config.validate()?;
        if let Some(existing_index) = self
            .profiles
            .iter()
            .position(|entry| entry.config.connection == config.connection)
        {
            let existing_id = self.profiles[existing_index].id;
            self.profiles[existing_index].config = config;
            self.selected = Some(existing_id);
            return Ok(&self.profiles[existing_index]);
        }
        if self.profiles.len() >= MAX_PROFILES {
            return Err("maximum number of saved profiles reached".to_owned());
        }
        let new_id = Uuid::new_v4();
        let has_physical = !config.is_simulation_only();
        self.profiles.push(ConnectionProfile {
            id: new_id,
            config,
            adopted: false,
            cached_name: None,
            cached_description: None,
            cached_icon: None,
            cached_has_physical: Some(has_physical),
        });
        self.selected = Some(new_id);
        Ok(self.profiles.last().expect("inserted profile"))
    }

    pub fn create_local_profile(
        &mut self,
        name: String,
        description: Option<String>,
        icon: Option<String>,
        simulation_only: bool,
    ) -> Result<&ConnectionProfile, String> {
        if self.profiles.len() >= MAX_PROFILES {
            return Err("maximum number of saved profiles reached".to_owned());
        }
        let new_id = Uuid::new_v4();
        let instance = format!("lab-{}", &new_id.simple().to_string()[..12]);
        let config = OpenSdlConfig {
            connection: OpenSdlConnection::Local { simulation_only },
            instance,
            registry_path: String::new(),
            espnow_gateway_ports: Vec::new(),
            config_path: None,
            asset_reference: None,
        };
        config.validate()?;
        let sanitized_icon =
            icon.filter(|value| !value.is_empty() && is_valid_laboratory_icon(value));
        self.profiles.push(ConnectionProfile {
            id: new_id,
            config,
            adopted: false,
            cached_name: Some(name),
            cached_description: description,
            cached_icon: sanitized_icon,
            cached_has_physical: Some(!simulation_only),
        });
        self.selected = Some(new_id);
        Ok(self.profiles.last().expect("created profile"))
    }

    pub fn remove(&mut self, profile_id: Uuid) -> Result<ConnectionProfile, String> {
        let position = self
            .profiles
            .iter()
            .position(|entry| entry.id == profile_id)
            .ok_or_else(|| "profile not found".to_owned())?;
        let removed = self.profiles.remove(position);
        if self.selected == Some(profile_id) {
            self.selected = self.profiles.first().map(|entry| entry.id);
        }
        Ok(removed)
    }

    pub fn update_cached_metadata(
        &mut self,
        profile_id: Uuid,
        name: Option<String>,
        description: Option<String>,
        icon: Option<String>,
        has_physical: Option<bool>,
    ) {
        if let Some(entry) = self.profiles.iter_mut().find(|item| item.id == profile_id) {
            if let Some(name_value) = name {
                entry.cached_name = Some(name_value);
            }
            if let Some(desc_value) = description {
                entry.cached_description = Some(desc_value);
            }
            if let Some(icon_value) = icon {
                entry.cached_icon = (!icon_value.is_empty()
                    && is_valid_laboratory_icon(&icon_value))
                .then_some(icon_value);
            }
            if let Some(physical_flag) = has_physical {
                entry.cached_has_physical = Some(physical_flag);
            }
        }
    }

    pub fn saved_views(&self) -> Vec<SavedConnectionView<'_>> {
        self.profiles
            .iter()
            .map(|entry| SavedConnectionView {
                id: entry.id,
                adopted: entry.adopted,
                connection: &entry.config.connection,
                name: entry.cached_name.as_deref(),
                description: entry.cached_description.as_deref(),
                icon: entry.cached_icon.as_deref(),
                has_physical: entry.has_physical(),
            })
            .collect()
    }
}

pub fn local_profile_dir(data_dir: &Path, profile_id: Uuid) -> PathBuf {
    data_dir.join("profiles").join(profile_id.to_string())
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct ActiveCliPublication {
    pub schema: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub socket_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instance: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<String>,
}

impl ActiveCliPublication {
    pub fn tcp_bearer(
        endpoint: String,
        auth_token: Option<String>,
        instance: Option<String>,
        profile_id: Option<Uuid>,
    ) -> Self {
        let auth = auth_token.as_ref().map(|_| "bearer".to_owned());
        Self {
            schema: ACTIVE_CLI_SCHEMA.to_owned(),
            endpoint: Some(endpoint),
            socket_path: None,
            auth,
            auth_token,
            instance,
            profile_id: profile_id.map(|id| id.to_string()),
        }
    }
}

pub fn publish_active_cli(
    data_dir: &Path,
    publication: &ActiveCliPublication,
) -> Result<(), String> {
    let encoded = serde_json::to_vec_pretty(publication)
        .map_err(|err| format!("failed to encode active-cli.json: {err}"))?;
    write_atomic_private(&data_dir.join(ACTIVE_CLI_FILE_NAME), &encoded)
}

pub fn clear_active_cli(data_dir: &Path) {
    let path = data_dir.join(ACTIVE_CLI_FILE_NAME);
    let _ = std::fs::remove_file(path);
}

pub fn write_atomic_private(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "target path missing parent directory".to_owned())?;
    std::fs::create_dir_all(parent)
        .map_err(|err| format!("failed to create directory {}: {err}", parent.display()))?;
    #[cfg(windows)]
    {
        use std::io::Write;
        let mut temp_file = tempfile::NamedTempFile::new_in(parent)
            .map_err(|err| format!("failed to create temporary file: {err}"))?;
        temp_file
            .write_all(bytes)
            .map_err(|err| format!("failed to write temporary file: {err}"))?;
        osdl_auth::publish_windows_file(temp_file, target, true)
            .map_err(|err| format!("failed to publish {}: {err}", target.display()))?;
    }
    #[cfg(not(windows))]
    {
        let file_name = target
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| "target file name is invalid".to_owned())?;
        let temp_path = parent.join(format!(".{file_name}.tmp.{}", Uuid::new_v4().simple()));
        let write_outcome = write_private_file(&temp_path, bytes);
        if let Err(err) = write_outcome {
            let _ = std::fs::remove_file(&temp_path);
            return Err(err);
        }
        std::fs::rename(&temp_path, target).map_err(|err| {
            let _ = std::fs::remove_file(&temp_path);
            format!("failed to rename {}: {err}", target.display())
        })?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn write_private_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    #[cfg(unix)]
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(path)
            .map_err(|err| format!("failed to create private file: {err}"))?
    };
    #[cfg(not(unix))]
    let mut file = std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .map_err(|err| format!("failed to create private file: {err}"))?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|err| format!("failed to flush private file: {err}"))?;
    Ok(())
}
