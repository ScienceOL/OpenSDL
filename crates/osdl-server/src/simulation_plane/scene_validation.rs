use std::collections::{HashMap, HashSet};

use opensdl_assets::AssetReference;
use osdl_proto::v1 as pb;
use serde::{Deserialize, Serialize};
use tonic::Status;

use super::assets::{is_builtin_namespace, is_builtin_room_ref};
use super::hub::{canonicalize_oci_room_reference, extract_manifest_digest};

pub(crate) const MAX_ARCHIVES: usize = 32;
const MAX_INSTRUMENTS: usize = 64;
const MAX_NAME_CHARS: usize = 128;
const MAX_DESCRIPTION_CHARS: usize = 512;
const MAX_ROOM_BYTES: usize = 512;
const MAX_ASSET_REF_BYTES: usize = 4096;
const MAX_VERSION_CHARS: usize = 128;

#[derive(Debug, Clone)]
pub enum InitialSceneSource {
    Archive {
        name: String,
        description: String,
        room: String,
        instruments: Vec<pb::SceneInstrument>,
    },
    Asset {
        reference: String,
    },
}

#[derive(Debug, Clone)]
pub struct SceneArchiveSeed {
    pub source: InitialSceneSource,
    pub auto_start: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct StoredInstrument {
    pub(crate) id: String,
    pub(crate) asset: String,
    pub(crate) version: String,
    pub(crate) position: [f64; 3],
    pub(crate) rotation: [f64; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) parent: Option<String>,
}

impl StoredInstrument {
    pub(crate) fn to_pb(&self) -> pb::SceneInstrument {
        pb::SceneInstrument {
            id: self.id.clone(),
            asset: self.asset.clone(),
            version: self.version.clone(),
            position: Some(pb::Vec3 {
                x: self.position[0],
                y: self.position[1],
                z: self.position[2],
            }),
            rotation: Some(pb::Vec3 {
                x: self.rotation[0],
                y: self.rotation[1],
                z: self.rotation[2],
            }),
            parent: self.parent.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct StoredScene {
    pub(crate) id: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) description: String,
    #[serde(default)]
    pub(crate) room: String,
    #[serde(default)]
    pub(crate) instruments: Vec<StoredInstrument>,
    pub(crate) revision: u64,
    pub(crate) created_at_unix: i64,
    pub(crate) updated_at_unix: i64,
}

impl StoredScene {
    pub(crate) fn to_pb(&self) -> pb::SceneArchive {
        pb::SceneArchive {
            id: self.id.clone(),
            name: self.name.clone(),
            description: self.description.clone(),
            room: self.room.clone(),
            instruments: self
                .instruments
                .iter()
                .map(StoredInstrument::to_pb)
                .collect(),
            revision: self.revision,
            created_at_unix: self.created_at_unix,
            updated_at_unix: self.updated_at_unix,
        }
    }

    pub(crate) fn to_summary(&self) -> pb::SceneArchiveSummary {
        pb::SceneArchiveSummary {
            id: self.id.clone(),
            name: self.name.clone(),
            description: self.description.clone(),
            room: self.room.clone(),
            instrument_count: self.instruments.len() as u32,
            revision: self.revision,
            created_at_unix: self.created_at_unix,
            updated_at_unix: self.updated_at_unix,
        }
    }
}

pub(crate) fn collect_manifest_digests<'a>(
    room: &str,
    instrument_assets: impl IntoIterator<Item = &'a str>,
    manifests: &mut impl Extend<String>,
) {
    if !room.is_empty() && !is_builtin_room_ref(room) {
        if let Some(digest) = extract_manifest_digest(room) {
            manifests.extend(std::iter::once(digest));
        }
    }
    for asset in instrument_assets {
        if let Ok(parsed) = AssetReference::parse(asset.trim()) {
            if let Some(digest) = parsed.digest() {
                manifests.extend(std::iter::once(digest.to_owned()));
            }
        }
    }
}

pub(crate) fn collect_scene_manifests(scene: &StoredScene, manifests: &mut HashSet<String>) {
    collect_manifest_digests(
        &scene.room,
        scene
            .instruments
            .iter()
            .map(|instrument| instrument.asset.as_str()),
        manifests,
    );
}

pub(crate) fn rebuild_authorized_manifests(archives: &[StoredScene]) -> HashSet<String> {
    let mut manifests = HashSet::new();
    for scene in archives {
        collect_scene_manifests(scene, &mut manifests);
    }
    manifests
}

pub(crate) fn resolve_optional_scene_id(
    scene_id: Option<&str>,
    active_scene_id: &str,
) -> Result<String, Status> {
    match scene_id {
        None => Ok(active_scene_id.to_owned()),
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(Status::invalid_argument(
                    "scene_id must not be empty when specified",
                ));
            }
            Ok(trimmed.to_owned())
        }
    }
}

pub(crate) fn validate_name(raw: &str) -> Result<String, Status> {
    let trimmed = raw.trim();
    let count = trimmed.chars().take(MAX_NAME_CHARS + 1).count();
    if trimmed.is_empty()
        || count > MAX_NAME_CHARS
        || trimmed
            .chars()
            .any(|character| character.is_control() || matches!(character, '\u{2028}' | '\u{2029}'))
    {
        return Err(Status::invalid_argument(
            "scene name must be a single line of 1 to 128 characters",
        ));
    }
    Ok(trimmed.to_owned())
}

pub(crate) fn validate_description(description: &str) -> Result<(), Status> {
    if description.chars().take(MAX_DESCRIPTION_CHARS + 1).count() > MAX_DESCRIPTION_CHARS
        || description
            .chars()
            .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
    {
        return Err(Status::invalid_argument(
            "scene description must be at most 512 characters of text",
        ));
    }
    Ok(())
}

pub(crate) fn validate_room(raw: &str) -> Result<String, Status> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() > MAX_ROOM_BYTES
        || trimmed
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(Status::invalid_argument("invalid room reference"));
    }
    if is_builtin_namespace(trimmed) {
        if !is_builtin_room_ref(trimmed) {
            return Err(Status::invalid_argument("unknown builtin room reference"));
        }
        return Ok(trimmed.to_owned());
    }
    let (canonical, _) = canonicalize_oci_room_reference(trimmed)?;
    Ok(canonical)
}

pub(crate) fn validate_vec3(value: Option<&pb::Vec3>, field: &str) -> Result<[f64; 3], Status> {
    let array = match value {
        Some(vector) => [vector.x, vector.y, vector.z],
        None => [0.0, 0.0, 0.0],
    };
    if array
        .iter()
        .any(|coord| !coord.is_finite() || !(*coord as f32).is_finite())
    {
        return Err(Status::invalid_argument(format!(
            "{field} coordinates must be finite"
        )));
    }
    Ok(array)
}

pub(crate) fn validate_instruments(
    instruments: &[pb::SceneInstrument],
) -> Result<Vec<StoredInstrument>, Status> {
    if instruments.len() > MAX_INSTRUMENTS {
        return Err(Status::invalid_argument(
            "scene exceeds 64 instruments limit",
        ));
    }
    let mut stored = Vec::with_capacity(instruments.len());
    let mut parents: HashMap<String, Option<String>> = HashMap::with_capacity(instruments.len());
    for item in instruments {
        let id = item.id.trim();
        if id.is_empty()
            || id.len() > MAX_NAME_CHARS
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        {
            return Err(Status::invalid_argument(format!(
                "invalid instrument id: {}",
                item.id
            )));
        }
        let trimmed_asset = item.asset.trim();
        if trimmed_asset.len() > MAX_ASSET_REF_BYTES {
            return Err(Status::invalid_argument(
                "instrument asset reference exceeds size limit",
            ));
        }
        let parsed_asset = AssetReference::parse(trimmed_asset).map_err(|error| {
            Status::invalid_argument(format!("invalid instrument asset ref: {error}"))
        })?;
        if parsed_asset.digest().is_none() || !parsed_asset.repository().contains('/') {
            return Err(Status::invalid_argument(
                "instrument asset must be a digest-pinned OCI reference with namespace/name",
            ));
        }
        let canonical_asset = parsed_asset.canonical_bare();
        let trimmed_version = item.version.trim();
        if (!item.version.is_empty() && trimmed_version.is_empty())
            || trimmed_version.chars().take(MAX_VERSION_CHARS + 1).count() > MAX_VERSION_CHARS
            || trimmed_version.chars().any(char::is_control)
        {
            return Err(Status::invalid_argument("invalid instrument version"));
        }
        let position = validate_vec3(item.position.as_ref(), "position")?;
        let rotation = validate_vec3(item.rotation.as_ref(), "rotation")?;
        let parent = item
            .parent
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        if parents.insert(id.to_owned(), parent.clone()).is_some() {
            return Err(Status::invalid_argument(format!(
                "duplicate instrument id: {id}"
            )));
        }
        stored.push(StoredInstrument {
            id: id.to_owned(),
            asset: canonical_asset,
            version: trimmed_version.to_owned(),
            position,
            rotation,
            parent,
        });
    }
    for id in parents.keys() {
        let mut visited = HashSet::new();
        let mut cursor = Some(id.as_str());
        while let Some(candidate) = cursor {
            if !visited.insert(candidate) {
                return Err(Status::invalid_argument(format!(
                    "cyclic instrument parent graph at {id}"
                )));
            }
            let next = parents.get(candidate).ok_or_else(|| {
                Status::invalid_argument(format!("unknown instrument parent {candidate} for {id}"))
            })?;
            cursor = next.as_deref();
        }
    }
    Ok(stored)
}

pub(crate) fn validate_stored_scene(scene: &StoredScene) -> Result<(), Status> {
    validate_name(&scene.name)?;
    validate_description(&scene.description)?;
    validate_room(&scene.room)?;
    let pb_instruments: Vec<pb::SceneInstrument> = scene
        .instruments
        .iter()
        .map(StoredInstrument::to_pb)
        .collect();
    validate_instruments(&pb_instruments)?;
    Ok(())
}
