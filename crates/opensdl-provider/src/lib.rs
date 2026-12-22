pub mod actor;
pub mod catalog;
pub mod config;
pub mod grpc;
pub mod handlers;
pub mod live_twins;
pub mod media;
pub mod process;
pub mod public_projection;
pub mod rpc;
pub mod simulation;
pub mod workflow;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::grpc::OsdlClientManager;
use crate::media::MediaManager;
use crate::process::RuntimeSupervisor;
use crate::workflow::WorkflowEngine;

pub const BOOTSTRAP_PROTOCOL: &str = "plugin-provider-bootstrap/2";
pub const BOOTSTRAP_PROVIDER_NAME: &str = "opensdl";
pub const MAX_BOOTSTRAP_BYTES: usize = 64 << 10;

#[derive(Clone, Debug, Default, Deserialize, Serialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExecutionBinding {
    pub owner: String,
    pub device_id: String,
    pub generation: u64,
    pub installation_id: String,
    pub capability_key: String,
    pub release_digest: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChannelBootstrap {
    pub journal_authority: String,
    pub journal_root: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProviderBootstrap {
    pub protocol: String,
    pub provider: String,
    pub binding: ExecutionBinding,
    pub configuration_schema_digest: String,
    pub configuration_version: u64,
    pub configuration: BTreeMap<String, String>,
    pub local_data_directory: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deployment_channel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel: Option<ChannelBootstrap>,
}

impl ProviderBootstrap {
    pub fn decode_opensdl(raw: &[u8]) -> Result<Self, String> {
        if raw.is_empty() || raw.len() > MAX_BOOTSTRAP_BYTES || raw.contains(&b'\n') {
            return Err("provider bootstrap payload violates framing bounds".to_owned());
        }
        let bootstrap: Self = serde_json::from_slice(raw)
            .map_err(|err| format!("failed to decode provider bootstrap JSON: {err}"))?;
        bootstrap.validate()?;
        Ok(bootstrap)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.protocol != BOOTSTRAP_PROTOCOL {
            return Err(format!(
                "unsupported provider bootstrap protocol '{}'",
                self.protocol
            ));
        }
        if self.provider != BOOTSTRAP_PROVIDER_NAME {
            return Err(format!("unexpected bootstrap provider '{}'", self.provider));
        }
        if self.configuration_version != 0
            || !self.configuration_schema_digest.is_empty()
            || !self.configuration.is_empty()
        {
            return Err("opensdl bootstrap must not carry configuration credentials".to_owned());
        }
        if self.channel.is_some() {
            return Err("opensdl bootstrap must not carry channel authority".to_owned());
        }
        if !Path::new(&self.local_data_directory).is_absolute() {
            return Err("bootstrap localDataDirectory must be an absolute path".to_owned());
        }
        if let Some(deployment_channel) = self.deployment_channel.as_deref() {
            if !matches!(deployment_channel, "dev" | "beta" | "rc" | "stable") {
                return Err("bootstrap deploymentChannel is invalid".to_owned());
            }
        }
        Ok(())
    }
}

#[derive(Clone)]
pub struct ProviderContext {
    pub data_dir: PathBuf,
    pub lab_binary: Option<PathBuf>,
    pub owner_user_id: Option<String>,
    pub deployment_channel: String,
    pub grpc: Arc<OsdlClientManager>,
    pub supervisor: Arc<RuntimeSupervisor>,
    pub media: Arc<MediaManager>,
    pub workflows: Arc<WorkflowEngine>,
}

impl ProviderContext {
    pub async fn new(
        data_dir: PathBuf,
        lab_binary: Option<PathBuf>,
        owner_user_id: Option<String>,
        deployment_channel: Option<String>,
    ) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&data_dir)?;
        let channel = deployment_channel
            .filter(|value| matches!(value.as_str(), "dev" | "beta" | "rc" | "stable"))
            .unwrap_or_else(|| "stable".to_owned());
        let grpc = Arc::new(OsdlClientManager::new());
        let media = Arc::new(MediaManager::new());
        let workflows = Arc::new(WorkflowEngine::open(data_dir.join("workflows.db")).await?);
        let supervisor = Arc::new(RuntimeSupervisor::new(
            data_dir.clone(),
            lab_binary.clone(),
            channel.clone(),
            Arc::clone(&grpc),
            Arc::clone(&media),
            Arc::clone(&workflows),
        ));
        Ok(Self {
            data_dir,
            lab_binary,
            owner_user_id,
            deployment_channel: channel,
            grpc,
            supervisor,
            media,
            workflows,
        })
    }

    pub async fn shutdown(&self) {
        self.media.stop_all("provider_shutdown").await;
        self.supervisor.stop_all().await;
        let _ = self.workflows.close().await;
    }
}
