use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::de::DeserializeOwned;
use serde::Serialize;
use tokio::sync::watch;
use uuid::Uuid;

use super::model::{
    canonical_definition_bytes, now_millis, sha256_hex, start_fingerprint, Contracts, Definition,
    Draft, DraftCursor, DraftPage, DraftRead, DraftSummary, ReviewedManualStep, Run, RunEvent,
    RunEventsPage, RunSnapshot, RunStatus, StartRequest, StepKind, StepState, StepStatus,
    StepUpdate, Target, WorkflowError, WorkflowResult,
};

const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone)]
pub struct WorkflowStore {
    connection: Arc<Mutex<Option<Connection>>>,
    pub changed: watch::Sender<u64>,
    pub settled: watch::Sender<u64>,
}

impl WorkflowStore {
    pub async fn open(path: PathBuf) -> WorkflowResult<Self> {
        let connection = tokio::task::spawn_blocking(move || {
            let conn = Connection::open(path).map_err(map_db_error)?;
            conn.busy_timeout(Duration::from_secs(2))
                .map_err(map_db_error)?;
            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                PRAGMA synchronous = FULL;
                CREATE TABLE IF NOT EXISTS drafts (
                    id TEXT PRIMARY KEY,
                    revision INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    updated_at INTEGER NOT NULL,
                    digest TEXT NOT NULL,
                    definition TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS drafts_page ON drafts(updated_at DESC, id DESC);
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY,
                    workflow_id TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    active INTEGER NOT NULL,
                    metadata TEXT NOT NULL,
                    definition TEXT NOT NULL,
                    fingerprint TEXT NOT NULL,
                    contracts TEXT NOT NULL,
                    started_by_subject TEXT
                );
                CREATE UNIQUE INDEX IF NOT EXISTS one_active ON runs(active) WHERE active = 1;
                CREATE INDEX IF NOT EXISTS runs_workflow ON runs(workflow_id);
                CREATE INDEX IF NOT EXISTS runs_workflow_revision
                    ON runs(workflow_id, json_extract(metadata, '$.workflow_revision'));
                CREATE TABLE IF NOT EXISTS steps (
                    run_id TEXT NOT NULL,
                    step_id TEXT NOT NULL,
                    position INTEGER NOT NULL,
                    state TEXT NOT NULL,
                    PRIMARY KEY(run_id, step_id)
                );
                CREATE INDEX IF NOT EXISTS ordered_steps ON steps(run_id, position);
                CREATE TABLE IF NOT EXISTS events (
                    run_id TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY(run_id, sequence)
                );",
            )
            .map_err(map_db_error)?;
            ensure_started_by_subject_column(&conn)?;
            Ok::<Connection, WorkflowError>(conn)
        })
        .await
        .map_err(|err| WorkflowError::Persistence(err.to_string()))??;
        let store = Self {
            connection: Arc::new(Mutex::new(Some(connection))),
            changed: watch::channel(0).0,
            settled: watch::channel(0).0,
        };
        store.recover_active_runs("provider_restarted").await?;
        Ok(store)
    }

    async fn with_conn<Output: Send + 'static>(
        &self,
        operation: impl FnOnce(&mut Connection) -> WorkflowResult<Output> + Send + 'static,
    ) -> WorkflowResult<Output> {
        let shared = Arc::clone(&self.connection);
        tokio::task::spawn_blocking(move || {
            let mut guard = shared
                .lock()
                .map_err(|_| WorkflowError::Persistence("sqlite lock poisoned".to_owned()))?;
            let conn = guard
                .as_mut()
                .ok_or_else(|| WorkflowError::Persistence("workflow store closed".to_owned()))?;
            operation(conn)
        })
        .await
        .map_err(|err| WorkflowError::Persistence(err.to_string()))?
    }

    fn notify_changed(&self) {
        self.changed
            .send_modify(|counter| *counter = counter.wrapping_add(1));
    }

    fn notify_settled(&self) {
        self.settled
            .send_modify(|counter| *counter = counter.wrapping_add(1));
    }

    pub async fn close(&self) -> WorkflowResult<()> {
        let shared = Arc::clone(&self.connection);
        tokio::task::spawn_blocking(move || {
            let mut guard = shared
                .lock()
                .map_err(|_| WorkflowError::Persistence("sqlite lock poisoned".to_owned()))?;
            guard.take();
            Ok::<(), WorkflowError>(())
        })
        .await
        .map_err(|err| WorkflowError::Persistence(err.to_string()))??;
        self.notify_changed();
        self.notify_settled();
        Ok(())
    }

    pub async fn save_draft(
        &self,
        workflow_id: Option<Uuid>,
        expected_revision: Option<u64>,
        definition: Definition,
    ) -> WorkflowResult<Draft> {
        let canonical_bytes = canonical_definition_bytes(&definition)?;
        if workflow_id.is_some() != expected_revision.is_some()
            || workflow_id.is_some_and(|id_val| id_val.is_nil())
        {
            return Err(WorkflowError::Invalid(
                "workflow_id and expected_revision must be provided together".to_owned(),
            ));
        }
        let definition_digest = sha256_hex(&canonical_bytes);
        let canonical_definition: Definition = serde_json::from_slice(&canonical_bytes)
            .map_err(|err| WorkflowError::Persistence(err.to_string()))?;
        self.with_conn(move |conn| {
            let txn = conn.transaction().map_err(map_db_error)?;
            let resolved_id = workflow_id.unwrap_or_else(Uuid::new_v4);
            let next_revision = match expected_revision {
                Some(expected) => {
                    let current = load_draft(&txn, resolved_id)?;
                    if current.revision != expected || expected >= MAX_SAFE_INTEGER - 1 {
                        return Err(WorkflowError::Conflict(
                            "workflow draft revision conflict".to_owned(),
                        ));
                    }
                    expected + 1
                }
                None => 1,
            };
            let draft = Draft {
                id: resolved_id,
                revision: next_revision,
                definition_digest,
                definition: canonical_definition,
                updated_at: now_millis(),
            };
            txn.execute(
                "INSERT INTO drafts VALUES(?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                   revision = excluded.revision,
                   title = excluded.title,
                   updated_at = excluded.updated_at,
                   digest = excluded.digest,
                   definition = excluded.definition",
                params![
                    resolved_id.to_string(),
                    u64_to_i64(next_revision)?,
                    draft.definition.title,
                    draft.updated_at,
                    draft.definition_digest,
                    encode_json(&draft.definition)?,
                ],
            )
            .map_err(map_db_error)?;
            txn.commit().map_err(map_db_error)?;
            Ok(draft)
        })
        .await
    }

    pub async fn read_draft(&self, workflow_id: Uuid) -> WorkflowResult<Draft> {
        self.with_conn(move |conn| load_draft(conn, workflow_id))
            .await
    }

    pub async fn read_draft_with_runs(&self, workflow_id: Uuid) -> WorkflowResult<DraftRead> {
        self.with_conn(move |conn| {
            let draft = load_draft(conn, workflow_id)?;
            let mut stmt = conn
                .prepare(
                    "SELECT metadata, started_by_subject FROM runs
                     WHERE workflow_id = ?1
                     ORDER BY rowid DESC LIMIT 20",
                )
                .map_err(map_db_error)?;
            let rows = stmt
                .query_map([workflow_id.to_string()], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
                })
                .map_err(map_db_error)?;
            let mut recent_runs = Vec::new();
            for item in rows {
                let (metadata, started_by_subject) = item.map_err(map_db_error)?;
                recent_runs.push(decode_run(&metadata, started_by_subject)?);
            }
            Ok(DraftRead { draft, recent_runs })
        })
        .await
    }

    pub async fn list_drafts(
        &self,
        limit: u32,
        before: Option<DraftCursor>,
    ) -> WorkflowResult<DraftPage> {
        if !(1..=100).contains(&limit) {
            return Err(WorkflowError::Invalid(
                "limit must be between 1 and 100".to_owned(),
            ));
        }
        self.with_conn(move |conn| {
            let (cursor_time, cursor_id) = before
                .map(|cursor| (cursor.updated_at, cursor.id.to_string()))
                .unwrap_or((i64::MAX, "~".to_owned()));
            let mut stmt = conn
                .prepare(
                    "SELECT id, revision, title, updated_at FROM drafts
                     WHERE (updated_at, id) < (?1, ?2)
                     ORDER BY updated_at DESC, id DESC
                     LIMIT ?3",
                )
                .map_err(map_db_error)?;
            let mut rows = stmt
                .query(params![cursor_time, cursor_id, limit + 1])
                .map_err(map_db_error)?;
            let mut drafts = Vec::new();
            while let Some(row) = rows.next().map_err(map_db_error)? {
                drafts.push(DraftSummary {
                    id: parse_uuid(row.get(0).map_err(map_db_error)?)?,
                    revision: i64_to_u64(row.get(1).map_err(map_db_error)?)?,
                    title: row.get(2).map_err(map_db_error)?,
                    updated_at: row.get(3).map_err(map_db_error)?,
                });
            }
            let next_before = if drafts.len() > limit as usize {
                drafts.pop();
                drafts.last().map(|summary| DraftCursor {
                    updated_at: summary.updated_at,
                    id: summary.id,
                })
            } else {
                None
            };
            Ok(DraftPage {
                drafts,
                next_before,
            })
        })
        .await
    }

    pub async fn existing_run(&self, start: &StartRequest) -> WorkflowResult<Option<Run>> {
        let run_id = start.run_id;
        let fingerprint = start_fingerprint(start)?;
        self.with_conn(move |conn| find_existing_run(conn, run_id, &fingerprint))
            .await
    }

    pub async fn admit_run(
        &self,
        start: StartRequest,
        contracts: Contracts,
        started_by_subject: Option<String>,
    ) -> WorkflowResult<(Run, bool)> {
        let fingerprint = start_fingerprint(&start)?;
        let admitted = self
            .with_conn(move |conn| {
                let txn = conn.transaction().map_err(map_db_error)?;
                if let Some(existing) = find_existing_run(&txn, start.run_id, &fingerprint)? {
                    return Ok((existing, false));
                }
                let draft = load_draft(&txn, start.workflow_id)?;
                if draft.revision != start.revision
                    || draft.definition_digest != start.definition_digest
                    || canonical_definition_bytes(&draft.definition)?
                        != canonical_definition_bytes(&start.definition)?
                {
                    return Err(WorkflowError::Conflict(
                        "workflow draft changed since check".to_owned(),
                    ));
                }
                let created_at = now_millis();
                let run = Run {
                    target: start.target,
                    id: start.run_id,
                    workflow_id: draft.id,
                    workflow_revision: draft.revision,
                    revision: 1,
                    definition_digest: draft.definition_digest,
                    runtime_epoch: start.runtime_epoch,
                    status: RunStatus::Running,
                    current_step_id: None,
                    started_by_subject: started_by_subject.clone(),
                    created_at,
                    updated_at: created_at,
                    finished_at: None,
                };
                txn.execute(
                    "INSERT INTO runs(
                        id, workflow_id, created_at, active, metadata,
                        definition, fingerprint, contracts, started_by_subject
                     ) VALUES(?1, ?2, ?3, 1, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        run.id.to_string(),
                        run.workflow_id.to_string(),
                        created_at,
                        encode_json(&run)?,
                        encode_json(&draft.definition)?,
                        fingerprint,
                        encode_json(&contracts)?,
                        run.started_by_subject.as_deref(),
                    ],
                )
                .map_err(|err| match err {
                    rusqlite::Error::SqliteFailure(ref failure, _)
                        if failure.code == rusqlite::ErrorCode::ConstraintViolation =>
                    {
                        WorkflowError::Conflict("another workflow run is already active".to_owned())
                    }
                    other => map_db_error(other),
                })?;
                for (position, step) in draft.definition.steps.iter().enumerate() {
                    let state = StepState {
                        step_id: step.id,
                        position,
                        status: StepStatus::Pending,
                        command_id: None,
                        started_at: None,
                        finished_at: None,
                        result: None,
                        error_code: None,
                    };
                    txn.execute(
                        "INSERT INTO steps VALUES(?1, ?2, ?3, ?4)",
                        params![
                            run.id.to_string(),
                            step.id.to_string(),
                            position as i64,
                            encode_json(&state)?,
                        ],
                    )
                    .map_err(map_db_error)?;
                }
                append_event(&txn, &run, None)?;
                if start.expires_at <= now_millis() {
                    return Err(WorkflowError::CheckStale);
                }
                txn.commit().map_err(map_db_error)?;
                Ok((run, true))
            })
            .await?;
        self.notify_changed();
        Ok(admitted)
    }

    pub async fn read_run(&self, run_id: Uuid) -> WorkflowResult<Run> {
        self.with_conn(move |conn| load_run(conn, run_id)).await
    }

    pub async fn read_run_snapshot(&self, run_id: Uuid) -> WorkflowResult<RunSnapshot> {
        self.with_conn(move |conn| {
            let txn = conn.transaction().map_err(map_db_error)?;
            let run = load_run(&txn, run_id)?;
            let definition = load_run_definition(&txn, run_id)?;
            let mut stmt = txn
                .prepare("SELECT state FROM steps WHERE run_id = ?1 ORDER BY position")
                .map_err(map_db_error)?;
            let rows = stmt
                .query_map([run_id.to_string()], |row| row.get::<_, String>(0))
                .map_err(map_db_error)?;
            let mut steps = Vec::new();
            for item in rows {
                let raw_state = item.map_err(map_db_error)?;
                steps.push(decode_json(&raw_state)?);
            }
            Ok(RunSnapshot {
                last_sequence: run.revision,
                run,
                definition,
                steps,
            })
        })
        .await
    }

    pub async fn next_run(
        &self,
        workflow_id: Uuid,
        revision: u64,
        after_run_id: Option<Uuid>,
    ) -> WorkflowResult<Option<Run>> {
        self.with_conn(move |conn| {
            let workflow_text = workflow_id.to_string();
            let cursor_rowid = match after_run_id {
                Some(after_id) => conn
                    .query_row(
                        "SELECT rowid FROM runs WHERE id = ?1 AND workflow_id = ?2",
                        params![after_id.to_string(), workflow_text],
                        |row| row.get::<_, i64>(0),
                    )
                    .optional()
                    .map_err(map_db_error)?
                    .ok_or(WorkflowError::NotFound)?,
                None => 0,
            };
            let found: Option<(String, Option<String>)> = conn
                .query_row(
                    "SELECT metadata, started_by_subject FROM runs
                     WHERE workflow_id = ?1
                       AND json_extract(metadata, '$.workflow_revision') = ?2
                       AND rowid > ?3
                     ORDER BY rowid LIMIT 1",
                    params![workflow_text, u64_to_i64(revision)?, cursor_rowid],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()
                .map_err(map_db_error)?;
            found
                .map(|(metadata, started_by_subject)| decode_run(&metadata, started_by_subject))
                .transpose()
        })
        .await
    }

    pub async fn read_events(
        &self,
        run_id: Uuid,
        after: u64,
        limit: u32,
    ) -> WorkflowResult<RunEventsPage> {
        if !(1..=200).contains(&limit) || after > MAX_SAFE_INTEGER {
            return Err(WorkflowError::Invalid(
                "event cursor or limit out of bounds".to_owned(),
            ));
        }
        self.with_conn(move |conn| {
            load_run(conn, run_id)?;
            let mut stmt = conn
                .prepare(
                    "SELECT payload FROM events
                     WHERE run_id = ?1 AND sequence > ?2
                     ORDER BY sequence LIMIT ?3",
                )
                .map_err(map_db_error)?;
            let rows = stmt
                .query_map(
                    params![run_id.to_string(), u64_to_i64(after)?, limit],
                    |row| row.get::<_, String>(0),
                )
                .map_err(map_db_error)?;
            let mut events = Vec::new();
            for item in rows {
                let raw_event = item.map_err(map_db_error)?;
                events.push(decode_json::<RunEvent>(&raw_event)?);
            }
            let next_sequence = events.last().map_or(after, |entry| entry.sequence);
            Ok(RunEventsPage {
                events,
                next_sequence,
            })
        })
        .await
    }

    pub async fn transition(
        &self,
        run_id: Uuid,
        step_update: Option<StepUpdate>,
        next_status: RunStatus,
    ) -> WorkflowResult<Run> {
        let updated = self
            .with_conn(move |conn| {
                let txn = conn.transaction().map_err(map_db_error)?;
                let run = apply_transition(&txn, run_id, step_update, next_status)?;
                txn.commit().map_err(map_db_error)?;
                Ok(run)
            })
            .await?;
        self.notify_changed();
        if !updated.status.active() {
            self.notify_settled();
        }
        Ok(updated)
    }

    pub async fn confirm(
        &self,
        run_id: Uuid,
        step_id: Uuid,
        expected_revision: u64,
        target: Target,
        reviewed_step: ReviewedManualStep,
    ) -> WorkflowResult<Run> {
        let updated = self
            .with_conn(move |conn| {
                let txn = conn.transaction().map_err(map_db_error)?;
                let run = load_run(&txn, run_id)?;
                if run.target != target
                    || run.status != RunStatus::AwaitingConfirmation
                    || run.current_step_id != Some(step_id)
                    || run.revision != expected_revision
                {
                    return Err(WorkflowError::Conflict(
                        "run is not awaiting confirmation for this step and revision".to_owned(),
                    ));
                }
                let definition = load_run_definition(&txn, run_id)?;
                let step_matches = definition.steps.iter().any(|step| {
                    step.id == step_id
                        && step.label == reviewed_step.label
                        && matches!(
                            &step.kind,
                            StepKind::ManualConfirm { prompt } if *prompt == reviewed_step.prompt
                        )
                });
                if !step_matches {
                    return Err(WorkflowError::Conflict(
                        "reviewed manual step does not match persisted definition".to_owned(),
                    ));
                }
                let next_run = apply_transition(
                    &txn,
                    run_id,
                    Some(StepUpdate {
                        step_id,
                        status: StepStatus::Succeeded,
                        command_id: None,
                        result: None,
                        error_code: None,
                    }),
                    RunStatus::Running,
                )?;
                txn.commit().map_err(map_db_error)?;
                Ok(next_run)
            })
            .await?;
        self.notify_changed();
        Ok(updated)
    }

    pub async fn halt(
        &self,
        run_id: Uuid,
        terminal_status: RunStatus,
        error_code: &str,
    ) -> WorkflowResult<Run> {
        let code_owned = error_code.to_owned();
        let updated = self
            .with_conn(move |conn| {
                let txn = conn.transaction().map_err(map_db_error)?;
                let run = halt_in_txn(&txn, run_id, terminal_status, &code_owned)?;
                txn.commit().map_err(map_db_error)?;
                Ok(run)
            })
            .await?;
        self.notify_changed();
        if !updated.status.active() {
            self.notify_settled();
        }
        Ok(updated)
    }

    pub async fn recover_active_runs(&self, reason_code: &str) -> WorkflowResult<()> {
        let reason = reason_code.to_owned();
        let changed_any = self
            .with_conn(move |conn| {
                let txn = conn.transaction().map_err(map_db_error)?;
                let active_ids = {
                    let mut stmt = txn
                        .prepare("SELECT id FROM runs WHERE active = 1")
                        .map_err(map_db_error)?;
                    let rows = stmt
                        .query_map([], |row| row.get::<_, String>(0))
                        .map_err(map_db_error)?;
                    let mut collected = Vec::new();
                    for item in rows {
                        collected.push(parse_uuid(item.map_err(map_db_error)?)?);
                    }
                    collected
                };
                let had_active = !active_ids.is_empty();
                for run_id in active_ids {
                    halt_in_txn(&txn, run_id, RunStatus::Interrupted, &reason)?;
                }
                txn.commit().map_err(map_db_error)?;
                Ok(had_active)
            })
            .await?;
        if changed_any {
            self.notify_changed();
            self.notify_settled();
        }
        Ok(())
    }
}

fn ensure_started_by_subject_column(conn: &Connection) -> WorkflowResult<()> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(runs)")
        .map_err(map_db_error)?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(map_db_error)?;
    let mut has_column = false;
    for item in rows {
        if item.map_err(map_db_error)? == "started_by_subject" {
            has_column = true;
        }
    }
    if !has_column {
        conn.execute("ALTER TABLE runs ADD COLUMN started_by_subject TEXT", [])
            .map_err(map_db_error)?;
    }
    Ok(())
}

fn load_draft(conn: &Connection, workflow_id: Uuid) -> WorkflowResult<Draft> {
    let row: Option<(i64, i64, String, String)> = conn
        .query_row(
            "SELECT revision, updated_at, digest, definition FROM drafts WHERE id = ?1",
            [workflow_id.to_string()],
            |record| {
                Ok((
                    record.get(0)?,
                    record.get(1)?,
                    record.get(2)?,
                    record.get(3)?,
                ))
            },
        )
        .optional()
        .map_err(map_db_error)?;
    let Some((revision, updated_at, definition_digest, raw_definition)) = row else {
        return Err(WorkflowError::NotFound);
    };
    Ok(Draft {
        id: workflow_id,
        revision: i64_to_u64(revision)?,
        definition_digest,
        definition: decode_json(&raw_definition)?,
        updated_at,
    })
}

fn load_run(conn: &Connection, run_id: Uuid) -> WorkflowResult<Run> {
    let row: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT metadata, started_by_subject FROM runs WHERE id = ?1",
            [run_id.to_string()],
            |record| Ok((record.get(0)?, record.get(1)?)),
        )
        .optional()
        .map_err(map_db_error)?;
    let Some((metadata, started_by_subject)) = row else {
        return Err(WorkflowError::NotFound);
    };
    decode_run(&metadata, started_by_subject)
}

fn load_run_definition(conn: &Connection, run_id: Uuid) -> WorkflowResult<Definition> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT definition FROM runs WHERE id = ?1",
            [run_id.to_string()],
            |record| record.get(0),
        )
        .optional()
        .map_err(map_db_error)?;
    let Some(definition_json) = raw else {
        return Err(WorkflowError::NotFound);
    };
    decode_json(&definition_json)
}

fn load_step(conn: &Connection, run_id: Uuid, step_id: Uuid) -> WorkflowResult<StepState> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT state FROM steps WHERE run_id = ?1 AND step_id = ?2",
            params![run_id.to_string(), step_id.to_string()],
            |record| record.get(0),
        )
        .optional()
        .map_err(map_db_error)?;
    let Some(state_json) = raw else {
        return Err(WorkflowError::NotFound);
    };
    decode_json(&state_json)
}

fn find_existing_run(
    conn: &Connection,
    run_id: Uuid,
    expected_fingerprint: &str,
) -> WorkflowResult<Option<Run>> {
    let row: Option<(String, String, Option<String>)> = conn
        .query_row(
            "SELECT fingerprint, metadata, started_by_subject FROM runs WHERE id = ?1",
            [run_id.to_string()],
            |record| Ok((record.get(0)?, record.get(1)?, record.get(2)?)),
        )
        .optional()
        .map_err(map_db_error)?;
    let Some((stored_fingerprint, metadata, started_by_subject)) = row else {
        return Ok(None);
    };
    if stored_fingerprint != expected_fingerprint {
        return Err(WorkflowError::Conflict(
            "run_id already exists with a different start request".to_owned(),
        ));
    }
    decode_run(&metadata, started_by_subject).map(Some)
}

fn halt_in_txn(
    txn: &Transaction<'_>,
    run_id: Uuid,
    mut status: RunStatus,
    error_code: &str,
) -> WorkflowResult<Run> {
    let run = load_run(txn, run_id)?;
    if !run.status.active() {
        return Ok(run);
    }
    let step_update = match run.current_step_id {
        Some(step_id) => {
            let current = load_step(txn, run_id, step_id)?;
            if matches!(
                current.status,
                StepStatus::Succeeded
                    | StepStatus::Failed
                    | StepStatus::Stopped
                    | StepStatus::Unknown
            ) {
                None
            } else {
                if current.status == StepStatus::Dispatching {
                    status = RunStatus::Interrupted;
                }
                let step_status = if current.status == StepStatus::Dispatching {
                    StepStatus::Unknown
                } else if status == RunStatus::Failed {
                    StepStatus::Failed
                } else {
                    StepStatus::Stopped
                };
                Some(StepUpdate {
                    step_id,
                    status: step_status,
                    command_id: current.command_id,
                    result: current.result,
                    error_code: Some(error_code.to_owned()),
                })
            }
        }
        None => None,
    };
    apply_transition(txn, run_id, step_update, status)
}

fn apply_transition(
    txn: &Transaction<'_>,
    run_id: Uuid,
    step_update: Option<StepUpdate>,
    next_status: RunStatus,
) -> WorkflowResult<Run> {
    let mut run = load_run(txn, run_id)?;
    if !run.status.active() {
        return Err(WorkflowError::Conflict(
            "cannot transition a settled workflow run".to_owned(),
        ));
    }
    let timestamp = now_millis();
    let updated_step = match step_update {
        Some(update) => {
            let mut state = load_step(txn, run_id, update.step_id)?;
            state.status = update.status;
            state.command_id = update.command_id.or(state.command_id);
            state.result = update.result;
            state.error_code = update.error_code;
            state.started_at = state.started_at.or(Some(timestamp));
            if matches!(
                state.status,
                StepStatus::Succeeded
                    | StepStatus::Failed
                    | StepStatus::Stopped
                    | StepStatus::Unknown
            ) {
                state.finished_at = Some(timestamp);
            }
            txn.execute(
                "UPDATE steps SET state = ?3 WHERE run_id = ?1 AND step_id = ?2",
                params![
                    run_id.to_string(),
                    state.step_id.to_string(),
                    encode_json(&state)?,
                ],
            )
            .map_err(map_db_error)?;
            run.current_step_id = Some(state.step_id);
            Some(state)
        }
        None => None,
    };
    run.status = next_status;
    run.revision += 1;
    run.updated_at = timestamp;
    if !next_status.active() {
        run.finished_at = Some(timestamp);
    }
    txn.execute(
        "UPDATE runs SET active = ?2, metadata = ?3 WHERE id = ?1",
        params![
            run_id.to_string(),
            i32::from(next_status.active()),
            encode_json(&run)?,
        ],
    )
    .map_err(map_db_error)?;
    append_event(txn, &run, updated_step)?;
    Ok(run)
}

fn append_event(txn: &Transaction<'_>, run: &Run, step: Option<StepState>) -> WorkflowResult<()> {
    let event = RunEvent {
        sequence: run.revision,
        at: run.updated_at,
        run_revision: run.revision,
        run_status: run.status,
        step,
    };
    txn.execute(
        "INSERT INTO events VALUES(?1, ?2, ?3)",
        params![
            run.id.to_string(),
            u64_to_i64(event.sequence)?,
            encode_json(&event)?,
        ],
    )
    .map_err(map_db_error)?;
    Ok(())
}

fn u64_to_i64(value: u64) -> WorkflowResult<i64> {
    i64::try_from(value)
        .map_err(|_| WorkflowError::Invalid("integer exceeds SQLite signed range".to_owned()))
}

fn i64_to_u64(value: i64) -> WorkflowResult<u64> {
    u64::try_from(value)
        .map_err(|_| WorkflowError::Persistence("negative revision stored in SQLite".to_owned()))
}

fn decode_run(metadata: &str, started_by_subject: Option<String>) -> WorkflowResult<Run> {
    let mut run: Run = decode_json(metadata)?;
    if run.started_by_subject.is_none() {
        run.started_by_subject = started_by_subject;
    }
    Ok(run)
}

fn encode_json(value: &impl Serialize) -> WorkflowResult<String> {
    serde_json::to_string(value).map_err(|err| WorkflowError::Persistence(err.to_string()))
}

fn decode_json<Output: DeserializeOwned>(raw: &str) -> WorkflowResult<Output> {
    serde_json::from_str(raw).map_err(|err| WorkflowError::Persistence(err.to_string()))
}

fn parse_uuid(raw: String) -> WorkflowResult<Uuid> {
    Uuid::parse_str(&raw).map_err(|err| WorkflowError::Persistence(err.to_string()))
}

fn map_db_error(err: rusqlite::Error) -> WorkflowError {
    WorkflowError::Persistence(err.to_string())
}
