use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use anyhow::Context;
use osdl_proto::v1 as pb;
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use tonic::Status;
use uuid::Uuid;

use crate::atomic_file;
use crate::authorization::lease::Resource;

use super::assets::DEFAULT_BUILTIN_ROOM_REF;
use super::scene_io::{
    archive_dir, load_existing_state, read_scene_revision, seed_default_state, unix_now,
    write_index, write_scene_revision, SceneIndex, StoreState,
};
use super::scene_validation::{
    rebuild_authorized_manifests, resolve_optional_scene_id, validate_description,
    validate_instruments, validate_name, validate_room, validate_stored_scene, StoredScene,
    MAX_ARCHIVES,
};

pub use super::scene_validation::{InitialSceneSource, SceneArchiveSeed};

struct TransactionPlan<T, A> {
    output: T,
    scene_to_write: Option<StoredScene>,
    next_index: Option<SceneIndex>,
    next_archives: Option<Vec<StoredScene>>,
    next_active_scene_id: Option<String>,
    remove_archive_dir: Option<String>,
    audit: Option<(&'static str, A)>,
}

pub struct SceneStore {
    instance: String,
    root: PathBuf,
    _ownership: File,
    state: RwLock<StoreState>,
    writer: Arc<Mutex<()>>,
}

impl SceneStore {
    pub fn open(dir: &Path, instance: &str) -> anyhow::Result<Self> {
        fs::create_dir_all(dir)?;
        let root = dir
            .canonicalize()?
            .join("scenes")
            .join(format!("{:x}", Sha256::digest(instance)));
        fs::create_dir_all(&root)?;
        let ownership = atomic_file::acquire_exclusive_lock(&root.join(".lock"))
            .context("acquire scene store ownership")?;
        let index_path = root.join("index.json");
        let state = match File::open(&index_path) {
            Ok(file) => load_existing_state(&root, file)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => seed_default_state(&root)?,
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            instance: instance.to_owned(),
            root,
            _ownership: ownership,
            state: RwLock::new(state),
            writer: Arc::new(Mutex::new(())),
        })
    }

    pub fn list(&self) -> pb::ListScenesResponse {
        let guard = self.state.read().unwrap();
        pb::ListScenesResponse {
            active_scene_id: guard.active_scene_id.clone(),
            scenes: guard.archives.iter().map(StoredScene::to_summary).collect(),
        }
    }

    pub fn active_scene(&self) -> pb::SceneArchive {
        let guard = self.state.read().unwrap();
        guard
            .archives
            .iter()
            .find(|scene| scene.id == guard.active_scene_id)
            .expect("active scene must exist")
            .to_pb()
    }

    pub fn active_scene_id(&self) -> String {
        self.state.read().unwrap().active_scene_id.clone()
    }

    pub fn get(&self, scene_id: Option<&str>) -> Result<pb::SceneArchive, Status> {
        let guard = self.state.read().unwrap();
        let target = resolve_optional_scene_id(scene_id, &guard.active_scene_id)?;
        guard
            .archives
            .iter()
            .find(|scene| scene.id == target)
            .map(StoredScene::to_pb)
            .ok_or_else(|| Status::not_found(format!("unknown scene archive: {target}")))
    }

    pub fn is_manifest_authorized(&self, digest: &str) -> bool {
        self.state
            .read()
            .unwrap()
            .authorized_manifests
            .contains(digest)
    }

    async fn transact<T, A, F>(
        self: &Arc<Self>,
        authority: Option<Resource>,
        task_error: &'static str,
        plan: F,
    ) -> Result<(T, Option<Resource>), Status>
    where
        T: Send + 'static,
        A: std::fmt::Debug + Send + 'static,
        F: FnOnce(&Path, &str, &StoreState) -> Result<TransactionPlan<T, A>, Status>
            + Send
            + 'static,
    {
        let writer = self.writer.clone().lock_owned().await;
        let store = self.clone();
        tokio::task::spawn_blocking(move || {
            let _writer = writer;
            if let Some(lease) = authority.as_ref() {
                lease.check_current()?;
            }
            let outcome = {
                let guard = store.state.read().unwrap();
                plan(&store.root, &store.instance, &guard)?
            };
            let revision_sync_error = match outcome.scene_to_write.as_ref() {
                Some(scene) => write_scene_revision(&store.root, scene)?,
                None => None,
            };
            let index_sync_error = match outcome.next_index.as_ref() {
                Some(index) => write_index(&store.root, index)?,
                None => None,
            };
            if outcome.next_archives.is_some() || outcome.next_active_scene_id.is_some() {
                let mut guard = store.state.write().unwrap();
                if let Some(archives) = outcome.next_archives {
                    guard.authorized_manifests = rebuild_authorized_manifests(&archives);
                    guard.archives = archives;
                }
                if let Some(active_scene_id) = outcome.next_active_scene_id {
                    guard.active_scene_id = active_scene_id;
                }
            }
            let sync_error = revision_sync_error.or(index_sync_error);
            if sync_error.is_none() {
                if let Some(target_id) = outcome.remove_archive_dir.as_deref() {
                    let _ = fs::remove_dir_all(archive_dir(&store.root, target_id));
                }
            }
            if let (Some(lease), Some((action, target))) = (authority.as_ref(), outcome.audit) {
                lease.audit_account(action, target);
            }
            check_sync_durability(sync_error)?;
            Ok((outcome.output, authority))
        })
        .await
        .map_err(|_| Status::internal(task_error))?
    }

    pub(crate) async fn create(
        self: &Arc<Self>,
        request: pb::CreateSceneRequest,
        authority: Option<Resource>,
    ) -> Result<(pb::SceneArchive, Option<Resource>), Status> {
        self.transact(
            authority,
            "failed to create scene archive",
            move |_, instance, state| {
                let name = validate_name(&request.name)?;
                validate_description(&request.description)?;
                if state.archives.len() >= MAX_ARCHIVES {
                    return Err(Status::resource_exhausted("scene archive limit reached"));
                }
                let (room, instruments) = match request.clone_from_scene_id.as_deref() {
                    Some(raw_source) => {
                        let source_id = raw_source.trim();
                        if source_id.is_empty() {
                            return Err(Status::invalid_argument(
                                "clone_from_scene_id must not be empty when specified",
                            ));
                        }
                        let source = state
                            .archives
                            .iter()
                            .find(|scene| scene.id == source_id)
                            .ok_or_else(|| {
                                Status::not_found(format!("unknown source scene: {source_id}"))
                            })?;
                        let resolved_room = if request.room.trim().is_empty() {
                            source.room.clone()
                        } else {
                            validate_room(&request.room)?
                        };
                        (resolved_room, source.instruments.clone())
                    }
                    None => {
                        let resolved_room = if request.room.trim().is_empty() {
                            DEFAULT_BUILTIN_ROOM_REF.to_owned()
                        } else {
                            validate_room(&request.room)?
                        };
                        (resolved_room, Vec::new())
                    }
                };
                let now = unix_now();
                let created = StoredScene {
                    id: Uuid::new_v4().to_string(),
                    name,
                    description: request.description,
                    room,
                    instruments,
                    revision: 1,
                    created_at_unix: now,
                    updated_at_unix: now,
                };
                let pb_scene = created.to_pb();
                let mut archives = state.archives.clone();
                archives.push(created.clone());
                let index = SceneIndex::from_archives(state.active_scene_id.clone(), &archives);
                Ok(TransactionPlan {
                    audit: Some((
                        "create_scene",
                        (
                            instance.to_owned(),
                            pb_scene.id.clone(),
                            pb_scene.name.clone(),
                        ),
                    )),
                    output: pb_scene,
                    scene_to_write: Some(created),
                    next_index: Some(index),
                    next_archives: Some(archives),
                    next_active_scene_id: None,
                    remove_archive_dir: None,
                })
            },
        )
        .await
    }

    pub(crate) async fn update(
        self: &Arc<Self>,
        request: pb::UpdateSceneRequest,
        authority: Option<Resource>,
    ) -> Result<(pb::SceneArchive, Option<Resource>), Status> {
        self.transact(
            authority,
            "failed to update scene archive",
            move |root, instance, state| {
                let target_id =
                    resolve_optional_scene_id(request.scene_id.as_deref(), &state.active_scene_id)?;
                let target_index = state
                    .archives
                    .iter()
                    .position(|scene| scene.id == target_id)
                    .ok_or_else(|| {
                        Status::not_found(format!("unknown scene archive: {target_id}"))
                    })?;
                let current = &state.archives[target_index];
                if request.expected_revision != current.revision {
                    return Err(Status::aborted(format!(
                        "scene revision mismatch: expected {}, current {}",
                        request.expected_revision, current.revision
                    )));
                }
                let next = build_updated_scene(root, current, request)?;
                let pb_scene = next.to_pb();
                let mut archives = state.archives.clone();
                archives[target_index] = next.clone();
                let index = SceneIndex::from_archives(state.active_scene_id.clone(), &archives);
                Ok(TransactionPlan {
                    audit: Some((
                        "update_scene",
                        (instance.to_owned(), pb_scene.id.clone(), pb_scene.revision),
                    )),
                    output: pb_scene,
                    scene_to_write: Some(next),
                    next_index: Some(index),
                    next_archives: Some(archives),
                    next_active_scene_id: None,
                    remove_archive_dir: None,
                })
            },
        )
        .await
    }

    pub(crate) async fn delete(
        self: &Arc<Self>,
        scene_id: &str,
        authority: Option<Resource>,
    ) -> Result<Option<Resource>, Status> {
        let target_id = scene_id.trim().to_owned();
        if target_id.is_empty() {
            return Err(Status::invalid_argument("scene_id is required"));
        }
        let ((), authority) = self
            .transact(
                authority,
                "failed to delete scene archive",
                move |_, instance, state| {
                    if !state.archives.iter().any(|scene| scene.id == target_id) {
                        return Err(Status::not_found(format!(
                            "unknown scene archive: {target_id}"
                        )));
                    }
                    if state.archives.len() <= 1 {
                        return Err(Status::failed_precondition(
                            "cannot delete the sole remaining scene archive",
                        ));
                    }
                    let remaining: Vec<StoredScene> = state
                        .archives
                        .iter()
                        .filter(|scene| scene.id != target_id)
                        .cloned()
                        .collect();
                    let active_scene_id = if state.active_scene_id == target_id {
                        remaining[0].id.clone()
                    } else {
                        state.active_scene_id.clone()
                    };
                    let index = SceneIndex::from_archives(active_scene_id.clone(), &remaining);
                    Ok(TransactionPlan {
                        output: (),
                        scene_to_write: None,
                        next_index: Some(index),
                        next_archives: Some(remaining),
                        next_active_scene_id: Some(active_scene_id),
                        remove_archive_dir: Some(target_id.clone()),
                        audit: Some(("delete_scene", (instance.to_owned(), target_id))),
                    })
                },
            )
            .await?;
        Ok(authority)
    }

    pub(crate) async fn select(
        self: &Arc<Self>,
        scene_id: &str,
        authority: Option<Resource>,
    ) -> Result<(pb::SceneArchive, Option<Resource>), Status> {
        let target_id = scene_id.trim().to_owned();
        if target_id.is_empty() {
            return Err(Status::invalid_argument("scene_id is required"));
        }
        self.transact(
            authority,
            "failed to select scene archive",
            move |_, instance, state| {
                let found = state
                    .archives
                    .iter()
                    .find(|scene| scene.id == target_id)
                    .ok_or_else(|| {
                        Status::not_found(format!("unknown scene archive: {target_id}"))
                    })?;
                let changed = state.active_scene_id != target_id;
                Ok(TransactionPlan {
                    output: found.to_pb(),
                    scene_to_write: None,
                    next_index: changed
                        .then(|| SceneIndex::from_archives(target_id.clone(), &state.archives)),
                    next_archives: None,
                    next_active_scene_id: changed.then(|| target_id.clone()),
                    remove_archive_dir: None,
                    audit: Some(("select_scene", (instance.to_owned(), target_id))),
                })
            },
        )
        .await
    }

    pub async fn seed_active_scene(
        self: &Arc<Self>,
        name: String,
        description: String,
        room: String,
        instruments: Vec<pb::SceneInstrument>,
    ) -> Result<pb::SceneArchive, Status> {
        let (seeded, _) = self
            .transact::<_, (), _>(
                None,
                "failed to seed scene archive",
                move |_, instance, state| {
                    let validated_name = validate_name(&name)?;
                    validate_description(&description)?;
                    let validated_room = if room.trim().is_empty() {
                        DEFAULT_BUILTIN_ROOM_REF.to_owned()
                    } else {
                        validate_room(&room)?
                    };
                    let validated_instruments = validate_instruments(&instruments)?;
                    let seed_id = deterministic_seed_uuid(instance);
                    let now = unix_now();
                    let mut archives = state.archives.clone();
                    if let Some(position) = archives.iter().position(|scene| scene.id == seed_id) {
                        let existing = &archives[position];
                        let unchanged = existing.name == validated_name
                            && existing.description == description
                            && existing.room == validated_room
                            && existing.instruments == validated_instruments;
                        if unchanged {
                            let needs_index = state.active_scene_id != seed_id;
                            return Ok(TransactionPlan {
                                output: existing.to_pb(),
                                scene_to_write: None,
                                next_index: needs_index
                                    .then(|| SceneIndex::from_archives(seed_id.clone(), &archives)),
                                next_archives: None,
                                next_active_scene_id: needs_index.then_some(seed_id),
                                remove_archive_dir: None,
                                audit: None,
                            });
                        }
                        let updated = StoredScene {
                            id: seed_id.clone(),
                            name: validated_name,
                            description,
                            room: validated_room,
                            instruments: validated_instruments,
                            revision: existing.revision + 1,
                            created_at_unix: existing.created_at_unix,
                            updated_at_unix: now,
                        };
                        archives[position] = updated.clone();
                        let index = SceneIndex::from_archives(seed_id.clone(), &archives);
                        return Ok(TransactionPlan {
                            output: updated.to_pb(),
                            scene_to_write: Some(updated),
                            next_index: Some(index),
                            next_archives: Some(archives),
                            next_active_scene_id: Some(seed_id),
                            remove_archive_dir: None,
                            audit: None,
                        });
                    }
                    if archives.len() >= MAX_ARCHIVES {
                        return Err(Status::resource_exhausted("scene archive limit reached"));
                    }
                    let created = StoredScene {
                        id: seed_id.clone(),
                        name: validated_name,
                        description,
                        room: validated_room,
                        instruments: validated_instruments,
                        revision: 1,
                        created_at_unix: now,
                        updated_at_unix: now,
                    };
                    archives.push(created.clone());
                    let index = SceneIndex::from_archives(seed_id.clone(), &archives);
                    Ok(TransactionPlan {
                        output: created.to_pb(),
                        scene_to_write: Some(created),
                        next_index: Some(index),
                        next_archives: Some(archives),
                        next_active_scene_id: Some(seed_id),
                        remove_archive_dir: None,
                        audit: None,
                    })
                },
            )
            .await?;
        Ok(seeded)
    }
}

fn deterministic_seed_uuid(instance: &str) -> String {
    let digest = Sha256::digest(format!("opensdl:cli-seed:{instance}"));
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

fn check_sync_durability(sync_error: Option<io::Error>) -> Result<(), Status> {
    if let Some(error) = sync_error {
        log::error!("scene update published but directory sync failed: {error}");
        return Err(Status::unknown("scene persistence durability is uncertain"));
    }
    Ok(())
}

fn build_updated_scene(
    root: &Path,
    current: &StoredScene,
    request: pb::UpdateSceneRequest,
) -> Result<StoredScene, Status> {
    let change = request
        .change
        .ok_or_else(|| Status::invalid_argument("scene update change is required"))?;
    match change {
        pb::update_scene_request::Change::RestoreRevision(restore_rev) => {
            if restore_rev == 0 || restore_rev >= current.revision {
                return Err(Status::invalid_argument(
                    "restore_revision must refer to an earlier revision",
                ));
            }
            let historical = read_scene_revision(root, &current.id, restore_rev)
                .map_err(|_| Status::not_found("historical scene revision not found"))?;
            if historical.id != current.id || historical.revision != restore_rev {
                return Err(Status::data_loss(
                    "historical scene revision metadata mismatch",
                ));
            }
            validate_stored_scene(&historical).map_err(|error| {
                Status::data_loss(format!(
                    "historical scene revision is invalid: {}",
                    error.message()
                ))
            })?;
            Ok(StoredScene {
                id: current.id.clone(),
                name: historical.name,
                description: historical.description,
                room: historical.room,
                instruments: historical.instruments,
                revision: current.revision + 1,
                created_at_unix: current.created_at_unix,
                updated_at_unix: unix_now(),
            })
        }
        pb::update_scene_request::Change::Patch(patch) => {
            if patch.name.is_none()
                && patch.description.is_none()
                && patch.room.is_none()
                && patch.instruments.is_none()
            {
                return Err(Status::invalid_argument(
                    "scene patch must specify at least one change",
                ));
            }
            let name = match patch.name {
                Some(value) => validate_name(&value)?,
                None => current.name.clone(),
            };
            let description = match patch.description {
                Some(value) => {
                    validate_description(&value)?;
                    value
                }
                None => current.description.clone(),
            };
            let room = match patch.room {
                Some(value) => validate_room(&value)?,
                None => current.room.clone(),
            };
            let instruments = match patch.instruments {
                Some(list) => validate_instruments(&list.items)?,
                None => current.instruments.clone(),
            };
            Ok(StoredScene {
                id: current.id.clone(),
                name,
                description,
                room,
                instruments,
                revision: current.revision + 1,
                created_at_unix: current.created_at_unix,
                updated_at_unix: unix_now(),
            })
        }
    }
}
