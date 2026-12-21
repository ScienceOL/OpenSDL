use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{ensure, Context};
use opensdl_assets::{AssetType, VirtualAssetManifest};
use osdl_proto::v1 as pb;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::sync::{watch, Mutex};
use tonic::Status;

use crate::atomic_file;
use crate::authorization::lease::Resource;
use crate::authorization::stream::expires;

use super::assets::{read_glb_room_layout_from_file, AssetService, MAX_SCENE_PREVIEW_BYTES};
use super::hub::{canonicalize_local_room_reference, validate_digest_status};
use super::runtime::wait_for_true;

const LOCAL_ROOMS_FILE_NAME: &str = "local_rooms.json";
const LOCAL_ROOMS_SCHEMA_VERSION: u32 = 1;
const MAX_LOCAL_ROOMS_FILE_BYTES: u64 = 1024 * 1024;
const MAX_LOCAL_ROOMS: usize = 256;
const MAX_LOCAL_ROOM_CONFIG_BYTES: usize = 1024 * 1024;
const MAX_LOCAL_ROOM_THUMBNAIL_BYTES: u64 = 8 * 1024 * 1024;
const MAX_LOCAL_ROOM_SOURCE_BYTES: u64 = 64 * 1024 * 1024;
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
const ZSTD_MAGIC: [u8; 4] = [0x28, 0xb5, 0x2f, 0xfd];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalRoomRecord {
    pub(crate) reference: String,
    pub(crate) name: String,
    pub(crate) display_name: String,
    pub(crate) description: String,
    pub(crate) version: String,
    pub(crate) manifest_digest: String,
    pub(crate) preview_digest: String,
    #[serde(default)]
    pub(crate) tags: Vec<String>,
    pub(crate) imported_at_unix: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LocalRoomsFile {
    version: u32,
    #[serde(default)]
    rooms: Vec<LocalRoomRecord>,
}

#[derive(Clone)]
pub(crate) struct LocalRoomIndex {
    path: PathBuf,
    rooms: Arc<RwLock<Vec<LocalRoomRecord>>>,
    writer: Arc<Mutex<()>>,
}

impl LocalRoomIndex {
    pub(crate) fn open(dir: &Path) -> anyhow::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let path = dir.canonicalize()?.join(LOCAL_ROOMS_FILE_NAME);
        let rooms = match File::open(&path) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(MAX_LOCAL_ROOMS_FILE_BYTES + 1)
                    .read_to_end(&mut bytes)?;
                ensure!(
                    bytes.len() as u64 <= MAX_LOCAL_ROOMS_FILE_BYTES,
                    "local_rooms.json exceeds size limit"
                );
                let parsed: LocalRoomsFile =
                    serde_json::from_slice(&bytes).context("invalid local_rooms.json")?;
                ensure!(
                    parsed.version == LOCAL_ROOMS_SCHEMA_VERSION,
                    "unsupported local_rooms.json version {}",
                    parsed.version
                );
                for record in &parsed.rooms {
                    let (canonical, digest) = canonicalize_local_room_reference(&record.reference)
                        .map_err(|status| {
                            anyhow::anyhow!(
                                "invalid local room reference in local_rooms.json: {}",
                                status.message()
                            )
                        })?;
                    ensure!(
                        canonical == record.reference && digest == record.manifest_digest,
                        "corrupt local room manifest reference in local_rooms.json"
                    );
                    validate_digest_status(&record.preview_digest).map_err(|status| {
                        anyhow::anyhow!(
                            "invalid local room preview digest in local_rooms.json: {}",
                            status.message()
                        )
                    })?;
                }
                parsed.rooms
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            path,
            rooms: Arc::new(RwLock::new(rooms)),
            writer: Arc::new(Mutex::new(())),
        })
    }

    pub(crate) async fn upsert(&self, record: LocalRoomRecord) -> Result<(), Status> {
        let writer = self.writer.clone().lock_owned().await;
        let path = self.path.clone();
        let rooms = self.rooms.clone();
        tokio::task::spawn_blocking(move || {
            let _writer = writer;
            let mut next = rooms.read().unwrap().clone();
            if let Some(existing) = next
                .iter_mut()
                .find(|candidate| candidate.reference == record.reference)
            {
                *existing = record;
            } else {
                if next.len() >= MAX_LOCAL_ROOMS {
                    return Err(Status::resource_exhausted(
                        "local imported room limit reached",
                    ));
                }
                next.push(record);
            }
            next.sort_by(|left, right| {
                (&left.name, &left.version, &left.reference).cmp(&(
                    &right.name,
                    &right.version,
                    &right.reference,
                ))
            });
            let bytes = serde_json::to_vec_pretty(&LocalRoomsFile {
                version: LOCAL_ROOMS_SCHEMA_VERSION,
                rooms: next.clone(),
            })
            .map_err(|_| Status::internal("failed to encode local rooms index"))?;
            let sync_error = atomic_file::publish_bytes(&path, &bytes).map_err(|error| {
                log::error!("cannot persist local rooms index: {error:#}");
                Status::internal("failed to save local rooms index")
            })?;
            *rooms.write().unwrap() = next;
            if let Some(error) = sync_error {
                log::error!("local rooms index published but directory sync failed: {error}");
                return Err(Status::unknown("local rooms index durability is uncertain"));
            }
            Ok(())
        })
        .await
        .map_err(|_| Status::internal("local rooms index task failed"))?
    }

    pub(crate) fn find_by_reference(&self, reference: &str) -> Option<LocalRoomRecord> {
        self.rooms
            .read()
            .unwrap()
            .iter()
            .find(|record| record.reference == reference)
            .cloned()
    }

    pub(crate) fn contains_manifest(&self, manifest_digest: &str) -> bool {
        self.rooms
            .read()
            .unwrap()
            .iter()
            .any(|record| record.manifest_digest == manifest_digest)
    }

    pub(crate) fn search(
        &self,
        asset_type: pb::HubAssetType,
        request: &pb::SearchHubAssetsRequest,
    ) -> Vec<pb::HubAssetSummary> {
        if !matches!(asset_type, pb::HubAssetType::Scene | pb::HubAssetType::All)
            || !request.cursor.is_empty()
        {
            return Vec::new();
        }
        let limit = if request.limit == 0 {
            32
        } else {
            (request.limit as usize).min(32)
        };
        let query_lower = request.query.trim().to_ascii_lowercase();
        let required_tag = request.tag.trim();
        let guard = self.rooms.read().unwrap();
        guard
            .iter()
            .filter(|record| {
                if !required_tag.is_empty() && !record.tags.iter().any(|tag| tag == required_tag) {
                    return false;
                }
                if !query_lower.is_empty() {
                    let matches_text = record.name.to_ascii_lowercase().contains(&query_lower)
                        || record
                            .display_name
                            .to_ascii_lowercase()
                            .contains(&query_lower)
                        || record
                            .description
                            .to_ascii_lowercase()
                            .contains(&query_lower)
                        || record
                            .tags
                            .iter()
                            .any(|tag| tag.to_ascii_lowercase().contains(&query_lower));
                    if !matches_text {
                        return false;
                    }
                }
                true
            })
            .take(limit)
            .map(|record| pb::HubAssetSummary {
                namespace: "local".to_owned(),
                name: record.name.clone(),
                display_name: record.display_name.clone(),
                description: record.description.clone(),
                asset_type: "scene".to_owned(),
                category: "laboratory".to_owned(),
                version: record.version.clone(),
                reference: record.reference.clone(),
                manifest_digest: record.manifest_digest.clone(),
                preview_digest: record.preview_digest.clone(),
                preview_url: String::new(),
                thumbnail_url: String::new(),
                tags: record.tags.clone(),
            })
            .collect()
    }
}

pub(crate) fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

impl AssetService {
    pub(crate) async fn import_local_room(
        &self,
        mut stream: tonic::Streaming<pb::ImportLocalRoomChunk>,
        shutdown_rx: &mut watch::Receiver<bool>,
        authority: Option<&Resource>,
    ) -> Result<pb::ImportLocalRoomResponse, Status> {
        let first_chunk = next_import_chunk(&mut stream, shutdown_rx, authority)
            .await?
            .ok_or_else(|| Status::invalid_argument("import stream requires an initial header"))?;
        let header = match first_chunk.payload {
            Some(pb::import_local_room_chunk::Payload::Header(header)) => header,
            _ => {
                return Err(Status::invalid_argument(
                    "first import chunk must be a header",
                ));
            }
        };
        let (manifest, thumbnail_media_type) = validate_import_header(&header)?;

        let staging_parent = self.cache.root().join("staging");
        let staging = tempfile::Builder::new()
            .prefix("local-room-import-")
            .tempdir_in(&staging_parent)
            .map_err(|error| {
                Status::internal(format!("failed to create import staging dir: {error}"))
            })?;
        let preview_path = staging.path().join("preview.glb");
        let thumbnail_path = staging.path().join("thumbnail.bin");
        let source_path = staging.path().join("source.tar.zst");

        let mut preview_file = tokio::fs::File::create(&preview_path)
            .await
            .map_err(|error| {
                Status::internal(format!("failed to create preview staging file: {error}"))
            })?;
        let mut thumbnail_file =
            tokio::fs::File::create(&thumbnail_path)
                .await
                .map_err(|error| {
                    Status::internal(format!("failed to create thumbnail staging file: {error}"))
                })?;
        let mut source_file = tokio::fs::File::create(&source_path)
            .await
            .map_err(|error| {
                Status::internal(format!("failed to create source staging file: {error}"))
            })?;

        let mut preview_received = 0_u64;
        let mut thumbnail_received = 0_u64;
        let mut source_received = 0_u64;

        while let Some(chunk) = next_import_chunk(&mut stream, shutdown_rx, authority).await? {
            match chunk.payload {
                Some(pb::import_local_room_chunk::Payload::Header(_)) => {
                    return Err(Status::invalid_argument(
                        "import stream must not contain duplicate headers",
                    ));
                }
                Some(pb::import_local_room_chunk::Payload::PreviewGlb(bytes)) => {
                    preview_received = checked_add_bounded(
                        preview_received,
                        bytes.len() as u64,
                        header.preview_size,
                        "preview GLB",
                    )?;
                    preview_file.write_all(&bytes).await.map_err(|error| {
                        Status::internal(format!("write preview chunk: {error}"))
                    })?;
                }
                Some(pb::import_local_room_chunk::Payload::Thumbnail(bytes)) => {
                    thumbnail_received = checked_add_bounded(
                        thumbnail_received,
                        bytes.len() as u64,
                        header.thumbnail_size,
                        "thumbnail",
                    )?;
                    thumbnail_file.write_all(&bytes).await.map_err(|error| {
                        Status::internal(format!("write thumbnail chunk: {error}"))
                    })?;
                }
                Some(pb::import_local_room_chunk::Payload::SourceArchive(bytes)) => {
                    source_received = checked_add_bounded(
                        source_received,
                        bytes.len() as u64,
                        header.source_size,
                        "source archive",
                    )?;
                    source_file.write_all(&bytes).await.map_err(|error| {
                        Status::internal(format!("write source chunk: {error}"))
                    })?;
                }
                None => {
                    return Err(Status::invalid_argument("import chunk payload is empty"));
                }
            }
        }

        preview_file
            .flush()
            .await
            .map_err(|error| Status::internal(format!("flush preview staging file: {error}")))?;
        thumbnail_file
            .flush()
            .await
            .map_err(|error| Status::internal(format!("flush thumbnail staging file: {error}")))?;
        source_file
            .flush()
            .await
            .map_err(|error| Status::internal(format!("flush source staging file: {error}")))?;
        drop(preview_file);
        drop(thumbnail_file);
        drop(source_file);

        if preview_received != header.preview_size {
            return Err(Status::invalid_argument(format!(
                "preview GLB size mismatch: declared {}, received {preview_received}",
                header.preview_size
            )));
        }
        if thumbnail_received != header.thumbnail_size {
            return Err(Status::invalid_argument(format!(
                "thumbnail size mismatch: declared {}, received {thumbnail_received}",
                header.thumbnail_size
            )));
        }
        if source_received != header.source_size {
            return Err(Status::invalid_argument(format!(
                "source archive size mismatch: declared {}, received {source_received}",
                header.source_size
            )));
        }
        if let Some(lease) = authority {
            lease.check_current()?;
        }

        let cache = self.cache.clone();
        let thumb_type_owned = thumbnail_media_type.to_owned();
        let manifest_for_store = manifest.clone();
        let (record, layout_json) = tokio::task::spawn_blocking(move || {
            let _staging = staging;
            validate_thumbnail_magic(&thumbnail_path, &thumb_type_owned)?;
            validate_zstd_magic(&source_path)?;
            opensdl_assets::glb::validate(&preview_path).map_err(|error| {
                Status::invalid_argument(format!("invalid preview GLB: {error}"))
            })?;
            let layout_json = read_glb_room_layout_from_file(&preview_path)?;
            let package = cache
                .store_package_from_files(
                    &manifest_for_store,
                    &source_path,
                    &preview_path,
                    &thumbnail_path,
                    &thumb_type_owned,
                    Some("local-room:"),
                )
                .map_err(|error| {
                    Status::internal(format!("failed to store local room package: {error}"))
                })?;
            let preview_digest = package
                .layers
                .iter()
                .find(|layer| layer.media_type == opensdl_assets::PREVIEW_MEDIA_TYPE)
                .map(|layer| layer.digest.clone())
                .ok_or_else(|| Status::internal("stored room package missing preview layer"))?;
            let reference = format!(
                "local/{}:{}@{}",
                manifest_for_store.metadata.name,
                manifest_for_store.metadata.version,
                package.manifest_digest
            );
            let (canonical_ref, _) = canonicalize_local_room_reference(&reference)?;
            let record = LocalRoomRecord {
                reference: canonical_ref,
                name: manifest_for_store.metadata.name,
                display_name: manifest_for_store.metadata.display_name,
                description: manifest_for_store.metadata.description,
                version: manifest_for_store.metadata.version,
                manifest_digest: package.manifest_digest,
                preview_digest,
                tags: manifest_for_store.metadata.tags,
                imported_at_unix: unix_now(),
            };
            Ok::<_, Status>((record, layout_json))
        })
        .await
        .map_err(|_| Status::internal("local room import task failed"))??;

        if let Some(lease) = authority {
            lease.check_current()?;
        }
        self.local_rooms.upsert(record.clone()).await?;

        Ok(pb::ImportLocalRoomResponse {
            reference: record.reference,
            manifest_digest: record.manifest_digest,
            preview_digest: record.preview_digest,
            layout_json,
            display_name: record.display_name,
            description: record.description,
            tags: record.tags,
        })
    }
}

async fn next_import_chunk(
    stream: &mut tonic::Streaming<pb::ImportLocalRoomChunk>,
    shutdown_rx: &mut watch::Receiver<bool>,
    authority: Option<&Resource>,
) -> Result<Option<pb::ImportLocalRoomChunk>, Status> {
    tokio::select! {
        biased;
        _ = wait_for_true(shutdown_rx) => Err(Status::unavailable("simulation plane shutting down")),
        status = expires(authority) => Err(status),
        message = stream.message() => message,
    }
}

fn validate_import_header(
    header: &pb::ImportLocalRoomHeader,
) -> Result<(VirtualAssetManifest, &'static str), Status> {
    if header.config_json.is_empty() || header.config_json.len() > MAX_LOCAL_ROOM_CONFIG_BYTES {
        return Err(Status::invalid_argument(
            "config_json must be non-empty and at most 1 MiB",
        ));
    }
    let manifest: VirtualAssetManifest =
        serde_json::from_slice(&header.config_json).map_err(|error| {
            Status::invalid_argument(format!("invalid room asset config JSON: {error}"))
        })?;
    manifest
        .validate_declaration()
        .map_err(|error| Status::invalid_argument(error.to_string()))?;
    if manifest.spec.asset_type != AssetType::Scene {
        return Err(Status::invalid_argument(
            "local room asset must declare spec.type == scene",
        ));
    }
    if !manifest.metadata.tags.iter().any(|tag| tag == "laboratory") {
        return Err(Status::invalid_argument(
            "local room asset must include case-exact \"laboratory\" tag",
        ));
    }
    let expected_thumbnail_media =
        opensdl_assets::thumbnail_media_type(Path::new(&manifest.spec.preview.thumbnail))
            .map_err(|error| Status::invalid_argument(error.to_string()))?;
    if !header.thumbnail_media_type.is_empty()
        && header.thumbnail_media_type != expected_thumbnail_media
    {
        return Err(Status::invalid_argument(format!(
            "thumbnail_media_type {:?} does not match manifest thumbnail extension ({expected_thumbnail_media})",
            header.thumbnail_media_type
        )));
    }
    if header.preview_size == 0 || header.preview_size > MAX_SCENE_PREVIEW_BYTES {
        return Err(Status::failed_precondition(
            "preview GLB size must be between 1 byte and 32 MiB",
        ));
    }
    if header.thumbnail_size == 0 || header.thumbnail_size > MAX_LOCAL_ROOM_THUMBNAIL_BYTES {
        return Err(Status::invalid_argument(
            "thumbnail size must be between 1 byte and 8 MiB",
        ));
    }
    if header.source_size == 0 || header.source_size > MAX_LOCAL_ROOM_SOURCE_BYTES {
        return Err(Status::invalid_argument(
            "source archive size must be between 1 byte and 64 MiB",
        ));
    }
    Ok((manifest, expected_thumbnail_media))
}

fn checked_add_bounded(
    current: u64,
    chunk_len: u64,
    declared_limit: u64,
    label: &str,
) -> Result<u64, Status> {
    let next = current
        .checked_add(chunk_len)
        .ok_or_else(|| Status::invalid_argument(format!("{label} byte count overflow")))?;
    if next > declared_limit {
        return Err(Status::invalid_argument(format!(
            "{label} stream exceeded declared size {declared_limit}"
        )));
    }
    Ok(next)
}

fn validate_thumbnail_magic(path: &Path, media_type: &str) -> Result<(), Status> {
    let mut file =
        File::open(path).map_err(|_| Status::internal("failed to open staged thumbnail"))?;
    let mut prefix = [0_u8; 12];
    let read_len = file
        .read(&mut prefix)
        .map_err(|_| Status::internal("failed to read staged thumbnail"))?;
    let valid = match media_type {
        "image/png" => read_len >= PNG_MAGIC.len() && prefix[..8] == PNG_MAGIC,
        "image/webp" => read_len >= 12 && &prefix[..4] == b"RIFF" && &prefix[8..12] == b"WEBP",
        _ => false,
    };
    if !valid {
        return Err(Status::invalid_argument(format!(
            "thumbnail bytes do not match declared media type {media_type}"
        )));
    }
    Ok(())
}

fn validate_zstd_magic(path: &Path) -> Result<(), Status> {
    let mut file =
        File::open(path).map_err(|_| Status::internal("failed to open staged source archive"))?;
    let mut prefix = [0_u8; 4];
    let read_len = file
        .read(&mut prefix)
        .map_err(|_| Status::internal("failed to read staged source archive"))?;
    if read_len < 4 || prefix != ZSTD_MAGIC {
        return Err(Status::invalid_argument(
            "source archive must be a valid zstd stream",
        ));
    }
    Ok(())
}
