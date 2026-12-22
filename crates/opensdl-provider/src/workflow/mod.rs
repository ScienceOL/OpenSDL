pub mod model;
pub mod store;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Value};
use tokio::sync::{broadcast, watch, Mutex};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::grpc::{CommandDispatch, DeviceStatusEvent, OsdlClientManager};
use crate::public_projection::{
    project_status_properties, CommandResultView, DeviceStatusView, DeviceView,
};

use self::model::{
    contract_fingerprints, evaluate_predicate, execution_digest, now_millis, validate_definition,
};
pub use self::model::{
    CheckResult, Completion, Contracts, Definition, Draft, DraftCursor, DraftPage, DraftRead,
    DraftSummary, Issue, Operator, ReviewedManualStep, Run, RunEvent, RunEventsPage, RunSnapshot,
    RunStatus, StartRequest, Step, StepKind, StepState, StepStatus, StepUpdate, Target,
    WorkflowError, WorkflowResult,
};
pub use self::store::WorkflowStore;

const CHECK_TTL_MS: i64 = 120_000;
const MAX_TIMESTAMP_MS: i64 = 9_007_199_254_740_991;
const DEFAULT_AWAIT_TIMEOUT: Duration = Duration::from_secs(22);

#[derive(Clone, Debug)]
pub struct WorkflowCommandRequest {
    pub command_id: Option<Uuid>,
    pub target: Target,
    pub device_id: String,
    pub action: String,
    pub params: Value,
    pub timeout: Duration,
    pub wait_for_result: bool,
}

#[async_trait]
pub trait WorkflowDeviceDriver: Send + Sync {
    async fn runtime_epoch(&self, target: Target) -> WorkflowResult<u64>;
    async fn list_devices(&self, target: Target) -> WorkflowResult<BTreeMap<String, DeviceView>>;
    async fn send_command(
        &self,
        request: WorkflowCommandRequest,
        cancel: &CancellationToken,
    ) -> WorkflowResult<CommandResultView>;
    fn subscribe_status(&self) -> broadcast::Receiver<DeviceStatusEvent>;
}

#[async_trait]
impl WorkflowDeviceDriver for OsdlClientManager {
    async fn runtime_epoch(&self, target: Target) -> WorkflowResult<u64> {
        if !self.is_connected().await {
            return Err(WorkflowError::Unavailable(
                "OpenSDL laboratory runtime is not connected".to_owned(),
            ));
        }
        let capabilities = self.capabilities().await.ok_or_else(|| {
            WorkflowError::Unavailable("runtime capabilities unavailable".to_owned())
        })?;
        match target {
            Target::Laboratory if !capabilities.has_physical => {
                return Err(WorkflowError::Unavailable(
                    "physical laboratory plane is unavailable".to_owned(),
                ));
            }
            Target::Simulation if !capabilities.has_simulation => {
                return Err(WorkflowError::Unavailable(
                    "simulation plane is unavailable".to_owned(),
                ));
            }
            _ => {}
        }
        Ok(self.runtime_epoch())
    }

    async fn list_devices(&self, target: Target) -> WorkflowResult<BTreeMap<String, DeviceView>> {
        let inventory = match target {
            Target::Laboratory => self.list_devices().await,
            Target::Simulation => self.list_simulation_devices().await,
        }
        .map_err(WorkflowError::Unavailable)?;
        let mut mapped = BTreeMap::new();
        for device in inventory.devices {
            mapped.insert(device.device_id.clone(), device);
        }
        Ok(mapped)
    }

    async fn send_command(
        &self,
        request: WorkflowCommandRequest,
        cancel: &CancellationToken,
    ) -> WorkflowResult<CommandResultView> {
        self.send_command(
            CommandDispatch {
                command_id: request.command_id,
                simulation_plane: request.target == Target::Simulation,
                public_device_id: request.device_id,
                action: request.action,
                params: request.params,
                timeout: request.timeout,
                wait_for_result: request.wait_for_result,
            },
            cancel,
        )
        .await
        .map_err(WorkflowError::Unavailable)
    }

    fn subscribe_status(&self) -> broadcast::Receiver<DeviceStatusEvent> {
        self.subscribe_status_events()
    }
}

struct RunControl {
    gate: Mutex<()>,
    stopped_tx: watch::Sender<Option<(RunStatus, String)>>,
    cancel: CancellationToken,
}

impl RunControl {
    fn new() -> Self {
        let (stopped_tx, _receiver) = watch::channel(None);
        Self {
            gate: Mutex::new(()),
            stopped_tx,
            cancel: CancellationToken::new(),
        }
    }

    fn trigger_stop(&self, status: RunStatus, reason_code: &str) {
        let _ = self.stopped_tx.send_if_modified(|slot| {
            if slot.is_some() {
                false
            } else {
                *slot = Some((status, reason_code.to_owned()));
                true
            }
        });
        self.cancel.cancel();
    }

    fn check_active(&self) -> WorkflowResult<()> {
        if self.stopped_tx.borrow().is_some() || self.cancel.is_cancelled() {
            Err(WorkflowError::Stopped)
        } else {
            Ok(())
        }
    }
}

struct ActiveRunEntry {
    run_id: Uuid,
    target: Target,
    control: Arc<RunControl>,
    handle: JoinHandle<()>,
}

pub struct WorkflowEngine {
    store: WorkflowStore,
    active: Arc<Mutex<Option<ActiveRunEntry>>>,
}

impl WorkflowEngine {
    pub async fn open(db_path: PathBuf) -> WorkflowResult<Self> {
        let store = WorkflowStore::open(db_path).await?;
        Ok(Self {
            store,
            active: Arc::new(Mutex::new(None)),
        })
    }

    pub async fn save(
        &self,
        workflow_id: Option<Uuid>,
        expected_revision: Option<u64>,
        definition: Definition,
    ) -> WorkflowResult<Draft> {
        self.store
            .save_draft(workflow_id, expected_revision, definition)
            .await
    }

    pub async fn read(&self, workflow_id: Uuid) -> WorkflowResult<DraftRead> {
        self.store.read_draft_with_runs(workflow_id).await
    }

    pub async fn list(&self, limit: u32, before: Option<DraftCursor>) -> WorkflowResult<DraftPage> {
        self.store.list_drafts(limit, before).await
    }

    pub async fn check(
        &self,
        driver: &dyn WorkflowDeviceDriver,
        target: Target,
        workflow_id: Uuid,
        revision: u64,
    ) -> WorkflowResult<CheckResult> {
        let draft = self.store.read_draft(workflow_id).await?;
        if draft.revision != revision {
            return Err(WorkflowError::Conflict(
                "workflow revision does not match current draft".to_owned(),
            ));
        }
        let runtime_epoch = driver.runtime_epoch(target).await?;
        let devices = driver.list_devices(target).await?;
        let issues = validate_definition(&draft.definition, &devices);
        let contracts = contract_fingerprints(&draft.definition, &devices)?;
        let expires_at = now_millis().saturating_add(CHECK_TTL_MS);
        let digest = execution_digest(target, runtime_epoch, &draft, expires_at, &contracts)?;
        Ok(CheckResult {
            target,
            workflow_id: draft.id,
            revision: draft.revision,
            definition_digest: draft.definition_digest,
            execution_digest: digest,
            definition: draft.definition,
            issues,
            runtime_epoch,
            expires_at,
        })
    }

    pub async fn start(
        &self,
        driver: Arc<dyn WorkflowDeviceDriver>,
        start_request: StartRequest,
        started_by_subject: Option<String>,
    ) -> WorkflowResult<Run> {
        if let Some(existing) = self.store.existing_run(&start_request).await? {
            return Ok(existing);
        }
        if start_request.expires_at <= now_millis() {
            return Err(WorkflowError::CheckStale);
        }
        let runtime_epoch = driver.runtime_epoch(start_request.target).await?;
        if runtime_epoch != start_request.runtime_epoch {
            return Err(WorkflowError::CheckStale);
        }
        let draft = self.store.read_draft(start_request.workflow_id).await?;
        if draft.revision != start_request.revision
            || draft.definition_digest != start_request.definition_digest
        {
            return Err(WorkflowError::Conflict(
                "workflow draft changed after check".to_owned(),
            ));
        }
        let devices = driver.list_devices(start_request.target).await?;
        let issues = validate_definition(&draft.definition, &devices);
        if !issues.is_empty() {
            return Err(WorkflowError::CheckFailed);
        }
        let contracts = contract_fingerprints(&draft.definition, &devices)?;
        let expected_digest = execution_digest(
            start_request.target,
            runtime_epoch,
            &draft,
            start_request.expires_at,
            &contracts,
        )?;
        if expected_digest != start_request.execution_digest {
            return Err(WorkflowError::Conflict(
                "workflow execution digest mismatch".to_owned(),
            ));
        }

        let run_target = start_request.target;
        let run_definition = draft.definition.clone();
        let (run, created_new) = self
            .store
            .admit_run(start_request, contracts.clone(), started_by_subject)
            .await?;
        if !created_new {
            return Ok(run);
        }

        let control = Arc::new(RunControl::new());
        let task_store = self.store.clone();
        let task_control = Arc::clone(&control);
        let task_active = Arc::clone(&self.active);
        let run_id = run.id;
        let mut guard = self.active.lock().await;
        let handle = tokio::spawn(async move {
            execute_run(
                task_store.clone(),
                driver,
                run_id,
                run_target,
                run_definition,
                contracts,
                Arc::clone(&task_control),
            )
            .await;
            let mut active_guard = task_active.lock().await;
            if active_guard
                .as_ref()
                .is_some_and(|entry| entry.run_id == run_id)
            {
                active_guard.take();
            }
        });
        *guard = Some(ActiveRunEntry {
            run_id: run.id,
            target: run_target,
            control,
            handle,
        });
        drop(guard);
        Ok(run)
    }

    pub async fn confirm(
        &self,
        run_id: Uuid,
        step_id: Uuid,
        revision: u64,
        target: Target,
        reviewed_step: ReviewedManualStep,
    ) -> WorkflowResult<Run> {
        self.store
            .confirm(run_id, step_id, revision, target, reviewed_step)
            .await
    }

    pub async fn stop(&self, run_id: Uuid) -> WorkflowResult<Run> {
        let active_match = {
            let mut guard = self.active.lock().await;
            if guard.as_ref().is_some_and(|entry| entry.run_id == run_id) {
                guard.take()
            } else {
                None
            }
        };
        if let Some(entry) = active_match {
            entry
                .control
                .trigger_stop(RunStatus::Stopped, "workflow_stopped");
            let _gate = entry.control.gate.lock().await;
            let halted = self
                .store
                .halt(run_id, RunStatus::Stopped, "workflow_stopped")
                .await?;
            drop(_gate);
            let _ = entry.handle.await;
            return Ok(halted);
        }
        self.store
            .halt(run_id, RunStatus::Stopped, "workflow_stopped")
            .await
    }

    pub async fn run_read(&self, run_id: Uuid) -> WorkflowResult<RunSnapshot> {
        self.store.read_run_snapshot(run_id).await
    }

    pub async fn run_events(
        &self,
        run_id: Uuid,
        after: u64,
        limit: u32,
        wait_ms: u64,
    ) -> WorkflowResult<RunEventsPage> {
        if wait_ms > 25_000 {
            return Err(WorkflowError::Invalid(
                "wait_ms exceeds maximum 25000".to_owned(),
            ));
        }
        let mut changes = self.store.changed.subscribe();
        let mut page = self.store.read_events(run_id, after, limit).await?;
        if page.events.is_empty()
            && wait_ms > 0
            && self.store.read_run(run_id).await?.status.active()
        {
            let _ = tokio::time::timeout(Duration::from_millis(wait_ms), changes.changed()).await;
            page = self.store.read_events(run_id, after, limit).await?;
        }
        Ok(page)
    }

    pub async fn await_run(
        &self,
        workflow_id: Uuid,
        revision: u64,
        run_id: Option<Uuid>,
        after_run_id: Option<Uuid>,
        timeout: Option<Duration>,
        cancel: &CancellationToken,
    ) -> WorkflowResult<Option<RunSnapshot>> {
        let mut settled_rx = self.store.settled.subscribe();
        let wait_limit = timeout.unwrap_or(DEFAULT_AWAIT_TIMEOUT);
        let wait_future = async {
            let mut tracked_id = run_id;
            loop {
                let maybe_run = if let Some(current_id) = tracked_id {
                    Some(self.store.read_run(current_id).await?)
                } else {
                    self.store
                        .next_run(workflow_id, revision, after_run_id)
                        .await?
                };
                if let Some(run) = maybe_run {
                    if run.workflow_id != workflow_id || run.workflow_revision != revision {
                        return Err(WorkflowError::NotFound);
                    }
                    if !run.status.active() {
                        return self.store.read_run_snapshot(run.id).await;
                    }
                    tracked_id = Some(run.id);
                }
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => return Err(WorkflowError::Stopped),
                    changed = settled_rx.changed() => {
                        if changed.is_err() {
                            return Err(WorkflowError::Unavailable("workflow store closed".to_owned()));
                        }
                    }
                }
            }
        };
        match tokio::time::timeout(wait_limit, wait_future).await {
            Ok(Ok(snapshot)) => Ok(Some(snapshot)),
            Ok(Err(err)) => Err(err),
            Err(_) => Ok(None),
        }
    }

    pub async fn interrupt_target(&self, target: Target) -> WorkflowResult<()> {
        let active_match = {
            let mut guard = self.active.lock().await;
            if guard.as_ref().is_some_and(|entry| entry.target == target) {
                guard.take()
            } else {
                None
            }
        };
        if let Some(entry) = active_match {
            entry
                .control
                .trigger_stop(RunStatus::Interrupted, "runtime_interrupted");
            let _gate = entry.control.gate.lock().await;
            let _ = self
                .store
                .halt(entry.run_id, RunStatus::Interrupted, "runtime_interrupted")
                .await;
            drop(_gate);
            let _ = entry.handle.await;
        }
        Ok(())
    }

    pub async fn interrupt_all(&self) -> WorkflowResult<()> {
        let taken = {
            let mut guard = self.active.lock().await;
            guard.take()
        };
        if let Some(entry) = taken {
            entry
                .control
                .trigger_stop(RunStatus::Interrupted, "runtime_interrupted");
            let _gate = entry.control.gate.lock().await;
            let _ = self
                .store
                .halt(entry.run_id, RunStatus::Interrupted, "runtime_interrupted")
                .await;
            drop(_gate);
            let _ = entry.handle.await;
        }
        self.store.recover_active_runs("runtime_interrupted").await
    }

    pub async fn close(&self) -> WorkflowResult<()> {
        let _ = self.interrupt_all().await;
        self.store.close().await
    }
}

async fn execute_run(
    store: WorkflowStore,
    driver: Arc<dyn WorkflowDeviceDriver>,
    run_id: Uuid,
    target: Target,
    definition: Definition,
    contracts: Contracts,
    control: Arc<RunControl>,
) {
    let outcome = run_steps(
        &store,
        driver.as_ref(),
        run_id,
        target,
        &definition,
        &contracts,
        &control,
    )
    .await;
    match outcome {
        Ok(()) => {}
        Err(WorkflowError::Stopped) => {
            let stop_info = control.stopped_tx.borrow().clone();
            let (status, reason) =
                stop_info.unwrap_or((RunStatus::Stopped, "workflow_stopped".to_owned()));
            let _gate = control.gate.lock().await;
            let _ = store.halt(run_id, status, &reason).await;
        }
        Err(WorkflowError::CommandFailed | WorkflowError::CommandUnknown) => {}
        Err(err) => {
            let terminal = match &err {
                WorkflowError::Unavailable(_) | WorkflowError::Persistence(_) => {
                    RunStatus::Interrupted
                }
                _ => RunStatus::Failed,
            };
            let _gate = control.gate.lock().await;
            let _ = store.halt(run_id, terminal, err.code()).await;
        }
    }
}

async fn run_steps(
    store: &WorkflowStore,
    driver: &dyn WorkflowDeviceDriver,
    run_id: Uuid,
    target: Target,
    definition: &Definition,
    contracts: &Contracts,
    control: &RunControl,
) -> WorkflowResult<()> {
    for step in &definition.steps {
        control.check_active()?;
        let (step_status, run_status) = match step.kind {
            StepKind::ManualConfirm { .. } => (
                StepStatus::AwaitingConfirmation,
                RunStatus::AwaitingConfirmation,
            ),
            _ => (StepStatus::Running, RunStatus::Running),
        };
        guarded_transition(
            store,
            control,
            run_id,
            Some(StepUpdate {
                step_id: step.id,
                status: step_status,
                command_id: None,
                result: None,
                error_code: None,
            }),
            run_status,
        )
        .await?;

        let step_result = tokio::select! {
            biased;
            _ = control.cancel.cancelled() => return Err(WorkflowError::Stopped),
            res = execute_step(store, driver, run_id, target, definition, step, contracts, control) => res,
        }?;

        if matches!(step.kind, StepKind::ManualConfirm { .. }) {
            continue;
        }
        guarded_transition(
            store,
            control,
            run_id,
            Some(StepUpdate {
                step_id: step.id,
                status: StepStatus::Succeeded,
                command_id: None,
                result: step_result,
                error_code: None,
            }),
            RunStatus::Running,
        )
        .await?;
    }
    guarded_transition(store, control, run_id, None, RunStatus::Succeeded).await?;
    Ok(())
}

async fn guarded_transition(
    store: &WorkflowStore,
    control: &RunControl,
    run_id: Uuid,
    step_update: Option<StepUpdate>,
    run_status: RunStatus,
) -> WorkflowResult<Run> {
    let _gate = control.gate.lock().await;
    control.check_active()?;
    store.transition(run_id, step_update, run_status).await
}

#[allow(clippy::too_many_arguments)]
async fn execute_step(
    store: &WorkflowStore,
    driver: &dyn WorkflowDeviceDriver,
    run_id: Uuid,
    target: Target,
    definition: &Definition,
    step: &Step,
    contracts: &Contracts,
    control: &RunControl,
) -> WorkflowResult<Option<Value>> {
    match &step.kind {
        StepKind::WaitDuration { duration_s } => {
            tokio::time::sleep(Duration::from_secs_f64(*duration_s)).await;
            Ok(None)
        }
        StepKind::ManualConfirm { .. } => {
            let mut changes = store.changed.subscribe();
            loop {
                let current = store.read_run(run_id).await?;
                if current.status != RunStatus::AwaitingConfirmation {
                    return if current.status == RunStatus::Running {
                        Ok(None)
                    } else {
                        Err(WorkflowError::Stopped)
                    };
                }
                changes
                    .changed()
                    .await
                    .map_err(|_| WorkflowError::Unavailable("workflow store closed".to_owned()))?;
            }
        }
        StepKind::WaitState {
            device_id,
            property_pointer,
            operator,
            expected,
            timeout_s,
        } => {
            tokio::time::timeout(
                Duration::from_secs_f64(*timeout_s),
                wait_for_device_state(
                    driver,
                    target,
                    device_id,
                    property_pointer,
                    *operator,
                    expected,
                ),
            )
            .await
            .map_err(|_| WorkflowError::StateTimeout)??;
            Ok(None)
        }
        StepKind::DeviceAction {
            device_id,
            action,
            params,
            completion,
            timeout_s,
        } => {
            let devices = driver.list_devices(target).await?;
            let single_def = Definition {
                title: definition.title.clone(),
                steps: vec![step.clone()],
            };
            let current_contracts = contract_fingerprints(&single_def, &devices)?;
            if current_contracts.get(&step.id) != contracts.get(&step.id)
                || !current_contracts.contains_key(&step.id)
            {
                return Err(WorkflowError::ActionContractChanged);
            }
            let command_id = Uuid::new_v4();
            guarded_transition(
                store,
                control,
                run_id,
                Some(StepUpdate {
                    step_id: step.id,
                    status: StepStatus::Dispatching,
                    command_id: Some(command_id),
                    result: None,
                    error_code: None,
                }),
                RunStatus::Running,
            )
            .await?;
            let wait_for_result = *completion == Completion::CommandResult;
            let cmd_result = driver
                .send_command(
                    WorkflowCommandRequest {
                        command_id: Some(command_id),
                        target,
                        device_id: device_id.clone(),
                        action: action.clone(),
                        params: params.clone(),
                        timeout: Duration::from_secs_f64(*timeout_s),
                        wait_for_result,
                    },
                    &control.cancel,
                )
                .await?;
            let result_json = serde_json::to_value(&cmd_result)
                .unwrap_or_else(|_| json!({ "status": cmd_result.status }));
            match cmd_result.status.as_str() {
                "succeeded" => Ok(Some(result_json)),
                "pending" | "running" | "accepted" if !wait_for_result => Ok(Some(result_json)),
                other => {
                    let is_unknown =
                        matches!(other, "unknown" | "pending" | "running" | "accepted");
                    guarded_transition(
                        store,
                        control,
                        run_id,
                        Some(StepUpdate {
                            step_id: step.id,
                            status: if is_unknown {
                                StepStatus::Unknown
                            } else {
                                StepStatus::Failed
                            },
                            command_id: Some(command_id),
                            result: Some(result_json),
                            error_code: Some(
                                if is_unknown {
                                    "workflow_command_unknown"
                                } else {
                                    "workflow_command_failed"
                                }
                                .to_owned(),
                            ),
                        }),
                        if is_unknown {
                            RunStatus::Interrupted
                        } else {
                            RunStatus::Failed
                        },
                    )
                    .await?;
                    Err(if is_unknown {
                        WorkflowError::CommandUnknown
                    } else {
                        WorkflowError::CommandFailed
                    })
                }
            }
        }
    }
}

async fn wait_for_device_state(
    driver: &dyn WorkflowDeviceDriver,
    target: Target,
    device_id: &str,
    property_pointer: &str,
    operator: Operator,
    expected: &Value,
) -> WorkflowResult<()> {
    let expect_simulation = target == Target::Simulation;
    let mut status_rx = driver.subscribe_status();
    let devices = driver.list_devices(target).await?;
    let mut watermark: i64 = 0;
    if let Some(status) = devices
        .get(device_id)
        .and_then(|dev| dev.last_status.as_ref())
    {
        validate_status_timestamp(status)?;
        watermark = status.timestamp;
        if status_matches(status, property_pointer, operator, expected) {
            return Ok(());
        }
    }
    loop {
        match status_rx.recv().await {
            Ok(event) => {
                if event.simulation_plane != expect_simulation
                    || event.status.device_id != device_id
                {
                    continue;
                }
                validate_status_timestamp(&event.status)?;
                if event.status.timestamp <= watermark {
                    continue;
                }
                watermark = event.status.timestamp;
                if status_matches(&event.status, property_pointer, operator, expected) {
                    return Ok(());
                }
            }
            Err(broadcast::error::RecvError::Lagged(_)) => {
                let refreshed = driver.list_devices(target).await?;
                if let Some(status) = refreshed
                    .get(device_id)
                    .and_then(|dev| dev.last_status.as_ref())
                {
                    validate_status_timestamp(status)?;
                    if status.timestamp > watermark {
                        watermark = status.timestamp;
                        if status_matches(status, property_pointer, operator, expected) {
                            return Ok(());
                        }
                    }
                }
            }
            Err(broadcast::error::RecvError::Closed) => {
                return Err(WorkflowError::Unavailable(
                    "device status stream closed".to_owned(),
                ));
            }
        }
    }
}

fn validate_status_timestamp(status: &DeviceStatusView) -> WorkflowResult<()> {
    if (1..=MAX_TIMESTAMP_MS).contains(&status.timestamp) {
        Ok(())
    } else {
        Err(WorkflowError::StateTimestampInvalid)
    }
}

fn status_matches(
    status: &DeviceStatusView,
    property_pointer: &str,
    operator: Operator,
    expected: &Value,
) -> bool {
    let projected = project_status_properties(&status.properties);
    projected
        .pointer(property_pointer)
        .is_some_and(|actual| evaluate_predicate(actual, operator, expected))
}
