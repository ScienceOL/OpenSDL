use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{bail, ensure, Context};
use serde::{Deserialize, Serialize};
use tonic::Status;
use uuid::Uuid;

use crate::atomic_file;

use super::assets::DEFAULT_BUILTIN_ROOM_REF;
use super::scene_validation::{
    rebuild_authorized_manifests, validate_stored_scene, StoredScene, MAX_ARCHIVES,
};

const MAX_SCENE_FILE_BYTES: u64 = 1024 * 1024;
const MAX_INDEX_FILE_BYTES: u64 = 1024 * 1024;
const DEFAULT_SCENE_NAME: &str = "Studio 516";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct IndexEntry {
    pub(crate) id: String,
    pub(crate) revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SceneIndex {
    pub(crate) active_scene_id: String,
    pub(crate) scenes: Vec<IndexEntry>,
}

impl SceneIndex {
    pub(crate) fn from_archives(active_scene_id: String, archives: &[StoredScene]) -> Self {
        Self {
            active_scene_id,
            scenes: archives
                .iter()
                .map(|scene| IndexEntry {
                    id: scene.id.clone(),
                    revision: scene.revision,
                })
                .collect(),
        }
    }
}

pub(crate) struct StoreState {
    pub(crate) active_scene_id: String,
    pub(crate) archives: Vec<StoredScene>,
    pub(crate) authorized_manifests: HashSet<String>,
}

pub(crate) fn archive_dir(root: &Path, scene_id: &str) -> PathBuf {
    root.join("archives").join(scene_id)
}

pub(crate) fn revision_path(root: &Path, scene_id: &str, revision: u64) -> PathBuf {
    archive_dir(root, scene_id).join(format!("scene-{revision}.json"))
}

pub(crate) fn read_scene_revision(
    root: &Path,
    scene_id: &str,
    revision: u64,
) -> anyhow::Result<StoredScene> {
    let path = revision_path(root, scene_id, revision);
    let file = File::open(&path)?;
    let mut bytes = Vec::new();
    file.take(MAX_SCENE_FILE_BYTES + 1)
        .read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() as u64 <= MAX_SCENE_FILE_BYTES,
        "scene file is too large"
    );
    let scene: StoredScene = serde_json::from_slice(&bytes)?;
    Ok(scene)
}

pub(crate) fn write_scene_revision(
    root: &Path,
    scene: &StoredScene,
) -> Result<Option<io::Error>, Status> {
    let bytes =
        serde_json::to_vec(scene).map_err(|_| Status::internal("failed to encode scene"))?;
    if bytes.len() as u64 > MAX_SCENE_FILE_BYTES {
        return Err(Status::invalid_argument(
            "serialized scene archive exceeds 1 MiB limit",
        ));
    }
    let archives_parent = root.join("archives");
    let parent_existed = archives_parent.exists();
    let directory = archive_dir(root, &scene.id);
    let dir_existed = directory.exists();
    fs::create_dir_all(&directory)
        .map_err(|_| Status::internal("failed to create scene archive directory"))?;
    let file_sync_error =
        atomic_file::publish_bytes(&revision_path(root, &scene.id, scene.revision), &bytes)
            .map_err(|error| {
                log::error!("cannot persist scene archive: {error:#}");
                Status::internal("failed to persist scene archive")
            })?;
    let dir_sync_error = sync_new_archive_dirs(root, &archives_parent, parent_existed, dir_existed);
    Ok(file_sync_error.or(dir_sync_error))
}

#[cfg(unix)]
fn sync_new_archive_dirs(
    root: &Path,
    archives_parent: &Path,
    parent_existed: bool,
    dir_existed: bool,
) -> Option<io::Error> {
    if !dir_existed {
        if let Err(error) = File::open(archives_parent).and_then(|dir| dir.sync_all()) {
            return Some(error);
        }
    }
    if !parent_existed {
        if let Err(error) = File::open(root).and_then(|dir| dir.sync_all()) {
            return Some(error);
        }
    }
    None
}

#[cfg(not(unix))]
fn sync_new_archive_dirs(
    _root: &Path,
    _archives_parent: &Path,
    _parent_existed: bool,
    _dir_existed: bool,
) -> Option<io::Error> {
    None
}

pub(crate) fn write_index(root: &Path, index: &SceneIndex) -> Result<Option<io::Error>, Status> {
    let bytes =
        serde_json::to_vec(index).map_err(|_| Status::internal("failed to encode scene index"))?;
    atomic_file::publish_bytes(&root.join("index.json"), &bytes).map_err(|error| {
        log::error!("cannot persist scene index: {error:#}");
        Status::internal("failed to persist scene index")
    })
}

pub(crate) fn seed_default_state(root: &Path) -> anyhow::Result<StoreState> {
    let now = unix_now();
    let default_scene = StoredScene {
        id: Uuid::new_v4().to_string(),
        name: DEFAULT_SCENE_NAME.to_owned(),
        description: String::new(),
        room: DEFAULT_BUILTIN_ROOM_REF.to_owned(),
        instruments: Vec::new(),
        revision: 1,
        created_at_unix: now,
        updated_at_unix: now,
    };
    if let Some(error) =
        write_scene_revision(root, &default_scene).map_err(|status| anyhow::anyhow!("{status}"))?
    {
        bail!("scene revision directory sync failed: {error}");
    }
    let archives = vec![default_scene];
    let active_scene_id = archives[0].id.clone();
    let index = SceneIndex::from_archives(active_scene_id.clone(), &archives);
    if let Some(error) = write_index(root, &index).map_err(|status| anyhow::anyhow!("{status}"))? {
        bail!("scene index directory sync failed: {error}");
    }
    let authorized_manifests = rebuild_authorized_manifests(&archives);
    Ok(StoreState {
        active_scene_id,
        archives,
        authorized_manifests,
    })
}

pub(crate) fn load_existing_state(root: &Path, file: File) -> anyhow::Result<StoreState> {
    let mut bytes = Vec::new();
    file.take(MAX_INDEX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() as u64 <= MAX_INDEX_FILE_BYTES,
        "scene index is too large"
    );
    let index: SceneIndex = serde_json::from_slice(&bytes).context("invalid scene index")?;
    ensure!(
        !index.scenes.is_empty() && index.scenes.len() <= MAX_ARCHIVES,
        "scene index archive count out of range"
    );
    let mut archives = Vec::with_capacity(index.scenes.len());
    let mut seen_ids = HashSet::with_capacity(index.scenes.len());
    for entry in &index.scenes {
        validate_scene_uuid(&entry.id)?;
        ensure!(
            seen_ids.insert(entry.id.clone()),
            "duplicate scene archive id {}",
            entry.id
        );
        let scene = read_scene_revision(root, &entry.id, entry.revision)
            .with_context(|| format!("load scene {} rev {}", entry.id, entry.revision))?;
        if scene.id != entry.id || scene.revision != entry.revision {
            bail!("scene archive metadata mismatch for {}", entry.id);
        }
        validate_stored_scene(&scene).map_err(|status| {
            anyhow::anyhow!("invalid scene {}: {}", entry.id, status.message())
        })?;
        archives.push(scene);
    }
    ensure!(
        archives
            .iter()
            .any(|scene| scene.id == index.active_scene_id),
        "active_scene_id missing from scene index"
    );
    let authorized_manifests = rebuild_authorized_manifests(&archives);
    Ok(StoreState {
        active_scene_id: index.active_scene_id,
        archives,
        authorized_manifests,
    })
}

fn validate_scene_uuid(scene_id: &str) -> anyhow::Result<()> {
    let parsed = Uuid::parse_str(scene_id)
        .with_context(|| format!("invalid scene archive id {scene_id:?}"))?;
    ensure!(
        !parsed.is_nil() && scene_id == parsed.to_string(),
        "invalid scene archive id {scene_id:?}"
    );
    Ok(())
}

pub(crate) fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tonic::Code;

    #[test]
    fn write_scene_revision_rejects_oversized_payload_without_writing() {
        let temp = tempfile::tempdir().unwrap();
        let oversized = StoredScene {
            id: Uuid::new_v4().to_string(),
            name: "Oversized".into(),
            description: "x".repeat((MAX_SCENE_FILE_BYTES as usize) + 64),
            room: DEFAULT_BUILTIN_ROOM_REF.into(),
            instruments: Vec::new(),
            revision: 1,
            created_at_unix: 0,
            updated_at_unix: 0,
        };
        let status = write_scene_revision(temp.path(), &oversized).unwrap_err();
        assert_eq!(status.code(), Code::InvalidArgument);
        assert!(!revision_path(temp.path(), &oversized.id, 1).exists());
    }
}
