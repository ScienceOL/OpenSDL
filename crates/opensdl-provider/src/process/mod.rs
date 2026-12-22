mod helpers;

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use osdl_proto::v1 as pb;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use self::helpers::{
    allocate_loopback_address, dial_plain_channel, remove_local_profile_directory,
    request_account_identity_assertion, run_interactive_pairing, spawn_account_renewal_task,
    sync_cached_profile_metadata, validate_profile_description, validate_profile_icon,
    validate_profile_name, validate_room_reference, wait_for_local_channel, AccountRenewalParams,
};
pub use self::helpers::{build_inspection_value, resolve_lab_binary};
use crate::config::{
    clear_active_cli, local_profile_dir, publish_active_cli, ActiveCliPublication,
    ConnectionProfile, Connections, OpenSdlConfig, OpenSdlConnection, RemoteAuth,
};
use crate::grpc::{LabCapabilitiesView, OsdlClientManager, SimulationStatusSnapshot};
use crate::media::MediaManager;
use crate::public_projection::{project_laboratory_profile_from_pb, LaboratoryProfileView};
use crate::rpc::HostRpcClient;
use crate::workflow::WorkflowEngine;

pub(super) const READY_POLL_INTERVAL: Duration = Duration::from_millis(120);
pub(super) const READY_TIMEOUT: Duration = Duration::from_secs(20);
pub(super) const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub(super) const RPC_TIMEOUT: Duration = Duration::from_secs(15);
pub(super) const ACCOUNT_RENEW_LEAD_SECS: i64 = 60;
pub(super) const ACCOUNT_RENEW_MIN_SLEEP_SECS: u64 = 10;

#[derive(Clone, Debug)]
pub struct LocalProfileRequest {
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub simulation_only: bool,
    pub room: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthorizationDetails {
    pub lab_id: String,
    pub auth: &'static str,
    pub access: Option<&'static str>,
    pub expires_at: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct RuntimeStatus {
    pub state: &'static str,
    pub instance: Option<String>,
    pub last_error: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub authorization: Option<AuthorizationDetails>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<LabCapabilitiesView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub laboratory: Option<LaboratoryProfileView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub simulation: Option<SimulationStatusSnapshot>,
}

impl Default for RuntimeStatus {
    fn default() -> Self {
        Self {
            state: "stopped",
            instance: None,
            last_error: None,
            authorization: None,
            profile_id: None,
            capabilities: None,
            laboratory: None,
            simulation: None,
        }
    }
}

struct ActiveProcessState {
    profile_id: Uuid,
    child: Option<Child>,
    background_cancel: CancellationToken,
    background_task: Option<JoinHandle<()>>,
}

pub struct RuntimeSupervisor {
    data_dir: PathBuf,
    lab_binary: Option<PathBuf>,
    deployment_channel: String,
    grpc: Arc<OsdlClientManager>,
    media: Arc<MediaManager>,
    workflows: Arc<WorkflowEngine>,
    lifecycle: Mutex<()>,
    lifecycle_epoch: Arc<AtomicU64>,
    status: Arc<Mutex<RuntimeStatus>>,
    active: Mutex<Option<ActiveProcessState>>,
}

impl RuntimeSupervisor {
    pub fn new(
        data_dir: PathBuf,
        lab_binary: Option<PathBuf>,
        deployment_channel: String,
        grpc: Arc<OsdlClientManager>,
        media: Arc<MediaManager>,
        workflows: Arc<WorkflowEngine>,
    ) -> Self {
        Self {
            data_dir,
            lab_binary,
            deployment_channel,
            grpc,
            media,
            workflows,
            lifecycle: Mutex::new(()),
            lifecycle_epoch: Arc::new(AtomicU64::new(0)),
            status: Arc::new(Mutex::new(RuntimeStatus::default())),
            active: Mutex::new(None),
        }
    }

    pub async fn status(&self) -> RuntimeStatus {
        let observed_epoch = self.lifecycle_epoch.load(Ordering::SeqCst);
        let mut snapshot = self.status.lock().await.clone();
        if snapshot.state == "running" {
            match self.grpc.status().await {
                Ok(live) => {
                    snapshot.instance = Some(live.instance);
                    if let Some(caps) = live.capabilities {
                        snapshot.capabilities = Some(LabCapabilitiesView {
                            has_physical: caps.has_physical,
                            has_simulation: caps.has_simulation,
                        });
                    }
                    if let Some(lab_profile) = live.laboratory {
                        snapshot.laboratory = Some(project_laboratory_profile_from_pb(lab_profile));
                    }
                    if let Some(sim_status) = live.simulation {
                        snapshot.simulation = Some(SimulationStatusSnapshot::from_pb(sim_status));
                    }
                    let mut guard = self.status.lock().await;
                    if self.lifecycle_epoch.load(Ordering::SeqCst) == observed_epoch {
                        snapshot.authorization = guard.authorization.clone();
                        *guard = snapshot.clone();
                    }
                }
                Err(err) => {
                    if !self.grpc.is_connected().await {
                        snapshot.state = "stopped";
                    } else {
                        snapshot.state = "unavailable";
                        snapshot.last_error = Some(json!({ "message": err }));
                    }
                }
            }
        }
        snapshot
    }

    pub async fn inspect(&self) -> Result<Value, String> {
        let observed_epoch = self.lifecycle_epoch.load(Ordering::SeqCst);
        let current_status = self.status().await;
        let hub_view = self.fetch_optional_hub_view(&current_status).await;
        let saved = if let Ok(_lifecycle) = self.lifecycle.try_lock() {
            let mut loaded = Connections::load(&self.data_dir)?;
            if self.lifecycle_epoch.load(Ordering::SeqCst) == observed_epoch
                && sync_cached_profile_metadata(&mut loaded, &current_status)
            {
                let _ = loaded.save(&self.data_dir);
            }
            loaded
        } else {
            Connections::load(&self.data_dir)?
        };
        Ok(build_inspection_value(&saved, &current_status, hub_view))
    }

    async fn inspect_locked(&self) -> Result<Value, String> {
        let mut saved = Connections::load(&self.data_dir)?;
        let current_status = self.status().await;
        if sync_cached_profile_metadata(&mut saved, &current_status) {
            let _ = saved.save(&self.data_dir);
        }
        let hub_view = self.fetch_optional_hub_view(&current_status).await;
        Ok(build_inspection_value(&saved, &current_status, hub_view))
    }

    pub async fn read_saved_connections(&self) -> Result<Connections, String> {
        let _lifecycle = self.lifecycle.lock().await;
        Connections::load(&self.data_dir)
    }

    pub async fn update_saved_config<Mutator>(&self, mutator: Mutator) -> Result<(), String>
    where
        Mutator: FnOnce(&mut Connections),
    {
        let _lifecycle = self.lifecycle.lock().await;
        let mut saved = Connections::load(&self.data_dir)?;
        mutator(&mut saved);
        saved.save(&self.data_dir)
    }

    pub async fn read_config(&self) -> Result<OpenSdlConfig, String> {
        let saved = self.read_saved_connections().await?;
        Ok(saved
            .selected_profile()
            .map(|entry| entry.config.clone())
            .unwrap_or_default())
    }

    pub async fn connect_saved(
        &self,
        profile_id: Uuid,
        expected_connection: Option<&OpenSdlConnection>,
        replace_pairing: bool,
        host: &HostRpcClient,
        cancel: &CancellationToken,
    ) -> Result<Value, String> {
        let _lifecycle = self.lifecycle.lock().await;
        let mut saved = Connections::load(&self.data_dir)?;
        let profile = saved.select(profile_id, expected_connection)?.clone();
        saved.save(&self.data_dir)?;
        self.connect_profile_locked(profile, replace_pairing, host, cancel)
            .await?;
        self.inspect_locked().await
    }

    pub async fn connect_configured(
        &self,
        config: OpenSdlConfig,
        replace_pairing: bool,
        host: &HostRpcClient,
        cancel: &CancellationToken,
    ) -> Result<Value, String> {
        let _lifecycle = self.lifecycle.lock().await;
        let mut saved = Connections::load(&self.data_dir)?;
        let profile = saved.upsert(config)?.clone();
        saved.save(&self.data_dir)?;
        self.connect_profile_locked(profile, replace_pairing, host, cancel)
            .await?;
        self.inspect_locked().await
    }

    pub async fn create_local_profile(
        &self,
        request: LocalProfileRequest,
        host: &HostRpcClient,
        cancel: &CancellationToken,
    ) -> Result<Value, String> {
        let LocalProfileRequest {
            name,
            description,
            icon,
            simulation_only,
            room,
        } = request;
        let trimmed_name = validate_profile_name(&name)?;
        let cleaned_description = validate_profile_description(description)?;
        let cleaned_icon = validate_profile_icon(icon)?;
        if let Some(room_ref) = room.as_deref() {
            validate_room_reference(room_ref)?;
        }
        let _lifecycle = self.lifecycle.lock().await;
        let mut saved = Connections::load(&self.data_dir)?;
        let previous_selected = saved.selected;
        let created = saved
            .create_local_profile(
                trimmed_name.clone(),
                cleaned_description.clone(),
                cleaned_icon.clone(),
                simulation_only,
            )?
            .clone();
        saved.save(&self.data_dir)?;

        let init_outcome = async {
            self.connect_profile_locked(created.clone(), false, host, cancel)
                .await?;
            let current_profile = self.grpc.laboratory_profile_read().await?;
            self.grpc
                .laboratory_profile_update(
                    trimmed_name,
                    cleaned_description.unwrap_or_default(),
                    cleaned_icon.unwrap_or_default(),
                    current_profile.revision,
                )
                .await?;
            if let Some(room_ref) = room {
                self.grpc
                    .update_scene(pb::UpdateSceneRequest {
                        scene_id: None,
                        expected_revision: 1,
                        change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                            name: None,
                            description: None,
                            room: Some(room_ref),
                            instruments: None,
                        })),
                    })
                    .await
                    .map_err(|status| format!("failed to initialize room: {}", status.message()))?;
            }
            Ok::<(), String>(())
        }
        .await;

        if let Err(err) = init_outcome {
            let _ = self.stop_locked(Some(created.id)).await;
            let _ = remove_local_profile_directory(&self.data_dir, created.id);
            if let Ok(mut rollback_saved) = Connections::load(&self.data_dir) {
                let _ = rollback_saved.remove(created.id);
                if let Some(prev_id) = previous_selected {
                    if rollback_saved.profile(prev_id).is_some() {
                        rollback_saved.selected = Some(prev_id);
                    }
                }
                let _ = rollback_saved.save(&self.data_dir);
            }
            return Err(err);
        }
        self.inspect_locked().await
    }

    pub async fn delete_profile(&self, profile_id: Uuid) -> Result<Value, String> {
        let _lifecycle = self.lifecycle.lock().await;
        let mut saved = Connections::load(&self.data_dir)?;
        if saved.profile(profile_id).is_none() {
            return Err("profile not found".to_owned());
        }
        self.stop_locked(Some(profile_id)).await?;
        let removed = saved.remove(profile_id)?;
        if !removed.adopted && matches!(removed.config.connection, OpenSdlConnection::Local { .. })
        {
            remove_local_profile_directory(&self.data_dir, removed.id)?;
        }
        if let Ok(store) = osdl_auth::ProfileStore::open(self.data_dir.join("paired-clients")) {
            let _ = std::fs::remove_file(store.root().join(removed.id.simple().to_string()));
        }
        saved.save(&self.data_dir)?;
        self.inspect_locked().await
    }

    pub async fn stop(&self, only_profile_id: Option<Uuid>) -> Result<RuntimeStatus, String> {
        let _lifecycle = self.lifecycle.lock().await;
        self.stop_locked(only_profile_id).await
    }

    async fn stop_locked(&self, only_profile_id: Option<Uuid>) -> Result<RuntimeStatus, String> {
        if let Some(target_id) = only_profile_id {
            let matches_active = self
                .active
                .lock()
                .await
                .as_ref()
                .is_some_and(|entry| entry.profile_id == target_id);
            if !matches_active {
                return Ok(self.status.lock().await.clone());
            }
        }
        self.stop_all_locked().await;
        Ok(self.status.lock().await.clone())
    }

    pub async fn stop_all(&self) {
        let _lifecycle = self.lifecycle.lock().await;
        self.stop_all_locked().await;
    }

    async fn stop_all_locked(&self) {
        self.lifecycle_epoch.fetch_add(1, Ordering::SeqCst);
        self.media.stop_all("runtime_stopped").await;
        let _ = self.workflows.interrupt_all().await;
        self.grpc.disconnect().await;
        let previous = self.active.lock().await.take();
        if let Some(mut state) = previous {
            state.background_cancel.cancel();
            if let Some(task_handle) = state.background_task.take() {
                task_handle.abort();
                let _ = task_handle.await;
            }
            if let Some(mut child) = state.child.take() {
                let _ = child.kill().await;
                let _ = child.wait().await;
            }
        }
        clear_active_cli(&self.data_dir);
        *self.status.lock().await = RuntimeStatus::default();
    }

    async fn connect_profile_locked(
        &self,
        profile: ConnectionProfile,
        replace_pairing: bool,
        host: &HostRpcClient,
        cancel: &CancellationToken,
    ) -> Result<(), String> {
        self.stop_all_locked().await;
        let profile_epoch = self.lifecycle_epoch.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut guard = self.status.lock().await;
            *guard = RuntimeStatus {
                state: "starting",
                instance: Some(profile.config.instance.clone()),
                last_error: None,
                authorization: None,
                profile_id: Some(profile.id),
                capabilities: None,
                laboratory: None,
                simulation: None,
            };
        }
        let connect_result = match &profile.config.connection {
            OpenSdlConnection::Local { simulation_only } => {
                self.connect_local(&profile, *simulation_only, cancel).await
            }
            OpenSdlConnection::Remote {
                auth: RemoteAuth::Account,
                endpoint,
            } => {
                self.connect_remote_account(&profile, endpoint, profile_epoch, host, cancel)
                    .await
            }
            OpenSdlConnection::Remote {
                auth: RemoteAuth::PublicKey,
                endpoint,
            } => {
                self.connect_remote_public_key(&profile, endpoint, replace_pairing, host, cancel)
                    .await
            }
        };
        if let Err(err) = connect_result {
            self.stop_all_locked().await;
            let mut guard = self.status.lock().await;
            guard.state = "unavailable";
            guard.profile_id = Some(profile.id);
            guard.last_error = Some(json!({ "message": err }));
            return Err(err);
        }
        Ok(())
    }

    async fn connect_local(
        &self,
        profile: &ConnectionProfile,
        simulation_only: bool,
        cancel: &CancellationToken,
    ) -> Result<(), String> {
        let lab_bin = resolve_lab_binary(self.lab_binary.as_deref())?;
        let listen_addr = allocate_loopback_address()?;
        let endpoint_uri = format!("http://{listen_addr}");
        let bearer_token = Uuid::new_v4().simple().to_string();
        let profile_dir = local_profile_dir(&self.data_dir, profile.id);
        std::fs::create_dir_all(&profile_dir)
            .map_err(|err| format!("failed to create local profile dir: {err}"))?;

        let mut command = Command::new(&lab_bin);
        command
            .arg("serve")
            .arg("--auth")
            .arg("static")
            .arg("--local-capability")
            .arg("--instance")
            .arg(&profile.config.instance)
            .arg("--socket")
            .arg("disabled")
            .arg("--listen")
            .arg(&listen_addr)
            .arg("--data-dir")
            .arg(&profile_dir)
            .arg("--channel")
            .arg(&self.deployment_channel)
            .env("OSDL_AUTH_TOKEN", &bearer_token)
            .env("OSDL_LOCAL_CAPABILITY", "true")
            .env_remove("LIYANLABS_PROVIDER_BOOTSTRAP_FD")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .kill_on_drop(true);

        if simulation_only {
            command.arg("--simulation-only");
            if let Some(asset_ref) = profile.config.asset_reference.as_deref() {
                command.arg("--asset").arg(asset_ref);
            }
        } else {
            if let Some(config_path) = profile.config.config_path.as_deref() {
                command.arg("--config").arg(config_path);
            }
            if !profile.config.registry_path.is_empty() {
                command.arg("--registry").arg(&profile.config.registry_path);
            }
            if let Some(dongle_port) = profile.config.espnow_gateway_ports.first() {
                command.arg("--dongle-port").arg(dongle_port);
            }
        }

        let mut child = command.spawn().map_err(|err| {
            format!(
                "failed to spawn local lab serve ({}): {err}",
                lab_bin.display()
            )
        })?;

        let channel = wait_for_local_channel(&mut child, &endpoint_uri, cancel).await?;
        let connected = self
            .grpc
            .connect(
                channel,
                Some(&bearer_token),
                profile.scope_prefix(),
                Some(profile.id),
            )
            .await?;

        publish_active_cli(
            &self.data_dir,
            &ActiveCliPublication::tcp_bearer(
                endpoint_uri,
                Some(bearer_token),
                Some(connected.instance.clone()),
                Some(profile.id),
            ),
        )?;

        let background_cancel = CancellationToken::new();
        {
            let mut active_slot = self.active.lock().await;
            *active_slot = Some(ActiveProcessState {
                profile_id: profile.id,
                child: Some(child),
                background_cancel,
                background_task: None,
            });
        }
        *self.status.lock().await = RuntimeStatus {
            state: "running",
            instance: Some(connected.instance),
            last_error: None,
            authorization: None,
            profile_id: Some(profile.id),
            capabilities: Some(connected.capabilities),
            laboratory: connected.laboratory,
            simulation: connected.simulation,
        };
        Ok(())
    }

    async fn connect_remote_account(
        &self,
        profile: &ConnectionProfile,
        endpoint: &str,
        profile_epoch: u64,
        host: &HostRpcClient,
        cancel: &CancellationToken,
    ) -> Result<(), String> {
        let channel = dial_plain_channel(endpoint).await?;
        let info = pb::authentication_client::AuthenticationClient::new(channel.clone())
            .info(pb::AuthenticationInfoRequest {})
            .await
            .map_err(|status| format!("remote lab discovery failed: {}", status.message()))?
            .into_inner();
        if info.lab_id.trim().is_empty() {
            return Err("remote lab discovery returned empty lab_id".to_owned());
        }
        let (assertion, access_label) =
            request_account_identity_assertion(host, &info.lab_id, cancel).await?;
        let connected = self
            .grpc
            .connect(
                channel.clone(),
                Some(&assertion.token),
                profile.scope_prefix(),
                Some(profile.id),
            )
            .await?;

        publish_active_cli(
            &self.data_dir,
            &ActiveCliPublication::tcp_bearer(
                endpoint.to_owned(),
                Some(assertion.token.clone()),
                Some(connected.instance.clone()),
                Some(profile.id),
            ),
        )?;

        *self.status.lock().await = RuntimeStatus {
            state: "running",
            instance: Some(connected.instance.clone()),
            last_error: None,
            authorization: Some(AuthorizationDetails {
                lab_id: info.lab_id.clone(),
                auth: "account",
                access: Some(access_label),
                expires_at: assertion.expires_at,
            }),
            profile_id: Some(profile.id),
            capabilities: Some(connected.capabilities),
            laboratory: connected.laboratory,
            simulation: connected.simulation,
        };

        let renew_cancel = CancellationToken::new();
        let renew_task = spawn_account_renewal_task(AccountRenewalParams {
            channel,
            endpoint: endpoint.to_owned(),
            lab_id: info.lab_id,
            instance: connected.instance,
            profile_id: profile.id,
            initial_expires_at: assertion.expires_at,
            data_dir: self.data_dir.clone(),
            grpc: Arc::clone(&self.grpc),
            status: Arc::clone(&self.status),
            lifecycle_epoch: Arc::clone(&self.lifecycle_epoch),
            expected_epoch: profile_epoch,
            host: host.clone(),
            cancel: renew_cancel.clone(),
        });
        {
            let mut active_slot = self.active.lock().await;
            *active_slot = Some(ActiveProcessState {
                profile_id: profile.id,
                child: None,
                background_cancel: renew_cancel,
                background_task: Some(renew_task),
            });
        }
        Ok(())
    }

    async fn connect_remote_public_key(
        &self,
        profile: &ConnectionProfile,
        endpoint: &str,
        replace_pairing: bool,
        host: &HostRpcClient,
        cancel: &CancellationToken,
    ) -> Result<(), String> {
        let store = osdl_auth::ProfileStore::open(self.data_dir.join("paired-clients"))
            .map_err(|err| format!("failed to open pairing store: {err}"))?;
        let store_key = profile.id.simple().to_string();
        let already_paired = store
            .metadata(&store_key)
            .is_ok_and(|meta| matches!(meta.state, osdl_auth::ProfileState::Paired { .. }));

        if replace_pairing || !already_paired {
            run_interactive_pairing(&store, &store_key, endpoint, replace_pairing, host, cancel)
                .await?;
        }

        let metadata = store
            .metadata(&store_key)
            .map_err(|err| format!("paired metadata unavailable: {err}"))?;
        let channel = store
            .connect(&store_key)
            .await
            .map_err(|err| format!("public-key connection failed: {err}"))?;
        let connected = self
            .grpc
            .connect(channel, None, profile.scope_prefix(), Some(profile.id))
            .await?;

        clear_active_cli(&self.data_dir);

        let (expires_at, access_label) = match metadata.state {
            osdl_auth::ProfileState::Paired {
                certificate_expires_at,
                ..
            } => (
                metadata.grant_expires_at.unwrap_or(certificate_expires_at) as i64,
                match metadata.access {
                    osdl_auth::Access::Read => Some("read"),
                    osdl_auth::Access::Operate => Some("operate"),
                },
            ),
            osdl_auth::ProfileState::Pending => (0, None),
        };
        {
            let mut active_slot = self.active.lock().await;
            *active_slot = Some(ActiveProcessState {
                profile_id: profile.id,
                child: None,
                background_cancel: CancellationToken::new(),
                background_task: None,
            });
        }
        *self.status.lock().await = RuntimeStatus {
            state: "running",
            instance: Some(connected.instance),
            last_error: None,
            authorization: Some(AuthorizationDetails {
                lab_id: metadata.lab_id,
                auth: "public_key",
                access: access_label,
                expires_at,
            }),
            profile_id: Some(profile.id),
            capabilities: Some(connected.capabilities),
            laboratory: connected.laboratory,
            simulation: connected.simulation,
        };
        Ok(())
    }

    async fn fetch_optional_hub_view(&self, current_status: &RuntimeStatus) -> Option<Value> {
        if current_status.state != "running"
            || !current_status
                .capabilities
                .is_some_and(|caps| caps.has_simulation)
        {
            return None;
        }
        let hub = self.grpc.hub_config_read().await.ok()?;
        Some(json!({
            "origin": hub.origin,
            "default_origin": hub.default_origin,
            "customized": hub.customized,
            "writable": hub.writable,
        }))
    }
}
