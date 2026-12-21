use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::{ErrorKind, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use opensdl_assets::{AssetCache, AssetError, RegistryClient, RegistryCredentials};
use osdl_proto::v1 as pb;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tonic::{Code, Status};

use super::catalog;
use super::hub::{
    canonicalize_local_room_reference, canonicalize_oci_room_reference, extract_manifest_digest,
    is_local_namespace, parse_pull_reference, validate_digest_status, HubOrigin,
};
use super::local_rooms::LocalRoomIndex;
use super::scene_validation::collect_manifest_digests;

const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
pub(crate) const MAX_SCENE_PREVIEW_BYTES: u64 = opensdl_assets::MAX_ROOM_PREVIEW_BYTES;
const MAX_PREVIEW_CHUNK_BYTES: usize = 262_144;
const MAX_PULL_CONCURRENCY: usize = 4;
const MAX_ROOM_REF_BYTES: usize = 512;
const MAX_PREVIEW_INDEX_ENTRIES: usize = 512;
const STREAM_HASH_BUFFER_BYTES: usize = 64 * 1024;

pub const DEFAULT_BUILTIN_ROOM_REF: &str =
    "builtin/studio-516:1.0.0@sha256:5160000000000000000000000000000000000000000000000000000000000516";

pub(crate) struct BuiltinRoom {
    pub(crate) reference: &'static str,
    pub(crate) manifest_digest: &'static str,
    pub(crate) preview_digest: &'static str,
    pub(crate) layout_json: &'static str,
}

const STUDIO_516_LAYOUT_JSON: &str = r#"{"benches":[{"id":"front","center":[0,0.86,-0.36],"size":[5.35,0.72],"surfaceY":0.86},{"id":"rear","center":[0,0.86,-1.12],"size":[5.35,0.68],"surfaceY":0.86}],"floorY":0,"bounds":{"min":[-3.1,0,-1.9],"max":[3.1,2.2,0.8]},"exposureStops":0,"environmentBufferView":-1}"#;
const STARTER_BENCH_LAYOUT_JSON: &str = r#"{"benches":[{"center":[0,0,0],"size":[0.9,0.85],"surfaceY":0,"id":"0"}],"floorY":-0.94,"bounds":{"min":[-1.5999999999999999,-1.08,-1.925],"max":[1.5999999999999999,2.49,1.925]},"exposureStops":-3,"environmentBufferView":37}"#;

const BUILTIN_ROOMS: &[BuiltinRoom] = &[
    BuiltinRoom {
        reference: DEFAULT_BUILTIN_ROOM_REF,
        manifest_digest: "sha256:5160000000000000000000000000000000000000000000000000000000000516",
        preview_digest: "sha256:5160000000000000000000000000000000000000000000000000000000000517",
        layout_json: STUDIO_516_LAYOUT_JSON,
    },
    BuiltinRoom {
        reference: "builtin/starter-bench:1.0.0@sha256:1ca25e69812dfae6eb92c64ec193a596486f6db25d9187be1da1eca220fcf5ae",
        manifest_digest: "sha256:1ca25e69812dfae6eb92c64ec193a596486f6db25d9187be1da1eca220fcf5ae",
        preview_digest: "sha256:8c26bcabe9c0a9e5424fb7dde4eff673a21a18eb2cbf3f71b99ce87e798b7b67",
        layout_json: STARTER_BENCH_LAYOUT_JSON,
    },
];

pub(crate) fn find_builtin_room(room_ref: &str) -> Option<&'static BuiltinRoom> {
    BUILTIN_ROOMS.iter().find(|room| room.reference == room_ref)
}

pub(crate) fn is_builtin_room_ref(room_ref: &str) -> bool {
    find_builtin_room(room_ref).is_some()
}

pub(crate) fn read_glb_room_layout_from_file(path: &Path) -> Result<String, Status> {
    let metadata = match std::fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Err(Status::not_found("cached room preview blob missing"));
        }
        Err(_) => return Err(Status::internal("failed to inspect room preview blob")),
    };
    let file_len = metadata.len();
    if file_len > MAX_SCENE_PREVIEW_BYTES {
        return Err(Status::failed_precondition(
            "asset preview exceeds 32 MiB budget",
        ));
    }
    let layout = opensdl_assets::room::read_room_layout(path).map_err(|error| match error {
        AssetError::Read { source, .. } if source.kind() == ErrorKind::NotFound => {
            Status::not_found("cached room preview blob missing")
        }
        AssetError::Read { .. } => Status::internal("failed to read room preview blob"),
        AssetError::Invalid(message) => Status::invalid_argument(message),
        other => Status::internal(other.to_string()),
    })?;
    serde_json::to_string(&layout).map_err(|_| Status::internal("failed to encode room layout"))
}

#[derive(Clone)]
pub struct AssetService {
    pub(super) cache: AssetCache,
    pub(super) local_rooms: LocalRoomIndex,
    http: reqwest::Client,
    preview_index: Arc<RwLock<HashMap<String, CachedPreview>>>,
}

#[derive(Clone)]
struct CachedPreview {
    digest: String,
    path: PathBuf,
}

impl AssetService {
    pub fn open(dir: &Path) -> anyhow::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let root_dir = dir.canonicalize()?;
        let cache = AssetCache::open(root_dir.join("assets"))?;
        let local_rooms = LocalRoomIndex::open(&root_dir)?;
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            cache,
            local_rooms,
            http,
            preview_index: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    pub fn cache(&self) -> &AssetCache {
        &self.cache
    }

    pub fn is_local_room_manifest(&self, manifest_digest: &str) -> bool {
        self.local_rooms.contains_manifest(manifest_digest)
    }

    pub async fn search_hub_assets(
        &self,
        origin: &HubOrigin,
        request: &pb::SearchHubAssetsRequest,
    ) -> Result<pb::SearchHubAssetsResponse, Status> {
        let asset_type = pb::HubAssetType::try_from(request.asset_type)
            .map_err(|_| Status::invalid_argument("invalid asset_type"))?;
        let _ = catalog::build_catalog_url(origin, asset_type, request)?;
        let local_matches = self.local_rooms.search(asset_type, request);
        match catalog::search_hub_assets(&self.http, origin, request).await {
            Ok(mut response) => {
                if !local_matches.is_empty() {
                    let mut combined = local_matches;
                    combined.append(&mut response.assets);
                    response.assets = combined;
                }
                Ok(response)
            }
            Err(error) if !local_matches.is_empty() => {
                log::warn!(
                    "hub catalog unavailable ({}); returning {} local imported room(s)",
                    error.message(),
                    local_matches.len()
                );
                Ok(pb::SearchHubAssetsResponse {
                    assets: local_matches,
                    next_cursor: None,
                })
            }
            Err(error) => Err(error),
        }
    }

    pub async fn ensure_assets_cached(
        &self,
        references: &[String],
        active_registry_host: &str,
    ) -> Result<(), Status> {
        let mut candidate_refs = Vec::new();
        let mut seen_digests = HashSet::new();
        for raw in references {
            let trimmed = raw.trim();
            if trimmed.is_empty() || is_builtin_room_ref(trimmed) {
                continue;
            }
            let parsed = parse_pull_reference(trimmed, active_registry_host)?;
            let digest = parsed
                .digest()
                .ok_or_else(|| Status::invalid_argument("asset reference requires sha256 digest"))?
                .to_owned();
            if !seen_digests.insert(digest.clone()) {
                continue;
            }
            candidate_refs.push((parsed, digest));
        }
        if candidate_refs.is_empty() {
            return Ok(());
        }
        let cache_for_check = self.cache.clone();
        let missing_refs = tokio::task::spawn_blocking(move || {
            candidate_refs
                .into_iter()
                .filter(|(_, digest)| cache_for_check.package(digest).is_err())
                .collect::<Vec<_>>()
        })
        .await
        .map_err(|_| Status::internal("asset cache check task failed"))?;

        let mut pulls = tokio::task::JoinSet::new();
        for (reference, digest) in missing_refs {
            let cache = self.cache.clone();
            pulls.spawn(async move {
                RegistryClient::for_reference(&reference)
                    .pull(&reference, &cache, &RegistryCredentials::Anonymous, false)
                    .await
                    .map_err(|error| {
                        Status::unavailable(format!("failed to pull asset {digest}: {error}"))
                    })
            });
            if pulls.len() >= MAX_PULL_CONCURRENCY {
                pulls
                    .join_next()
                    .await
                    .ok_or_else(|| Status::internal("asset pull task missing"))?
                    .map_err(|_| Status::internal("asset pull task panicked"))??;
            }
        }
        while let Some(result) = pulls.join_next().await {
            result.map_err(|_| Status::internal("asset pull task panicked"))??;
        }

        let service = self.clone();
        let digests: Vec<String> = seen_digests.into_iter().collect();
        tokio::task::spawn_blocking(move || {
            for digest in digests {
                let _ = service.lookup_cached_preview(&digest)?;
            }
            Ok(())
        })
        .await
        .map_err(|_| Status::internal("asset verification task failed"))?
    }

    pub async fn package_metadata(
        &self,
        reference: &str,
        active_registry_host: &str,
    ) -> Result<(String, String, String), Status> {
        let parsed = parse_pull_reference(reference, active_registry_host)?;
        let digest = parsed
            .digest()
            .ok_or_else(|| Status::invalid_argument("asset reference requires sha256 digest"))?
            .to_owned();
        let canonical_ref = parsed.canonical_bare();
        let cache = self.cache.clone();
        let (name, version) = tokio::task::spawn_blocking(move || {
            let package = cache.package(&digest).map_err(|error| {
                Status::failed_precondition(format!("asset package unavailable: {error}"))
            })?;
            Ok::<_, Status>((package.asset.metadata.name, package.asset.metadata.version))
        })
        .await
        .map_err(|_| Status::internal("asset metadata task failed"))??;
        Ok((canonical_ref, name, version))
    }

    pub async fn try_resolve_cached_room(
        &self,
        room_ref: &str,
        is_authorized: impl Fn(&str) -> bool,
    ) -> Result<Option<pb::ResolveSceneRoomResponse>, Status> {
        let trimmed = room_ref.trim();
        if trimmed.is_empty() || trimmed.len() > MAX_ROOM_REF_BYTES {
            return Err(Status::invalid_argument("room reference is required"));
        }
        if let Some(builtin) = find_builtin_room(trimmed) {
            return Ok(Some(pb::ResolveSceneRoomResponse {
                room_ref: builtin.reference.to_owned(),
                manifest_digest: builtin.manifest_digest.to_owned(),
                preview_digest: builtin.preview_digest.to_owned(),
                layout_json: builtin.layout_json.to_owned(),
            }));
        }
        if is_builtin_namespace(trimmed) {
            return Err(Status::invalid_argument("unknown builtin room reference"));
        }
        if is_local_namespace(trimmed) {
            let (canonical_room, manifest_digest) = canonicalize_local_room_reference(trimmed)?;
            if self
                .local_rooms
                .find_by_reference(&canonical_room)
                .is_none()
                && !is_authorized(&manifest_digest)
            {
                return Err(Status::not_found("local room is not imported"));
            }
            return self
                .resolve_verified_cached_room(canonical_room, manifest_digest, None)
                .await
                .map(Some);
        }
        let (canonical_room, manifest_digest) = canonicalize_oci_room_reference(trimmed)?;
        if !is_authorized(&manifest_digest) {
            return Ok(None);
        }
        let service = self.clone();
        let manifest_owned = manifest_digest;
        let room_owned = canonical_room;
        tokio::task::spawn_blocking(move || {
            let preview = match service.lookup_cached_preview(&manifest_owned) {
                Ok(preview) => preview,
                Err(status) if status.code() == Code::NotFound => return Ok(None),
                Err(status) => return Err(status),
            };
            let layout_json = read_glb_room_layout_from_file(&preview.path)?;
            Ok(Some(pb::ResolveSceneRoomResponse {
                room_ref: room_owned,
                manifest_digest: manifest_owned,
                preview_digest: preview.digest,
                layout_json,
            }))
        })
        .await
        .map_err(|_| Status::internal("room cache resolution task failed"))?
    }

    pub async fn pull_and_resolve_room(
        &self,
        room_ref: &str,
        active_registry_host: &str,
    ) -> Result<pb::ResolveSceneRoomResponse, Status> {
        let trimmed = room_ref.trim();
        if trimmed.is_empty() || trimmed.len() > MAX_ROOM_REF_BYTES {
            return Err(Status::invalid_argument("room reference is required"));
        }
        if let Some(builtin) = find_builtin_room(trimmed) {
            return Ok(pb::ResolveSceneRoomResponse {
                room_ref: builtin.reference.to_owned(),
                manifest_digest: builtin.manifest_digest.to_owned(),
                preview_digest: builtin.preview_digest.to_owned(),
                layout_json: builtin.layout_json.to_owned(),
            });
        }
        if is_builtin_namespace(trimmed) {
            return Err(Status::invalid_argument("unknown builtin room reference"));
        }
        if is_local_namespace(trimmed) {
            let (canonical_room, manifest_digest) = canonicalize_local_room_reference(trimmed)?;
            if self
                .local_rooms
                .find_by_reference(&canonical_room)
                .is_none()
            {
                return Err(Status::not_found("local room is not imported"));
            }
            return self
                .resolve_verified_cached_room(
                    canonical_room,
                    manifest_digest,
                    Some("local room is not imported"),
                )
                .await;
        }
        let parsed = parse_pull_reference(trimmed, active_registry_host)?;
        let manifest_owned = parsed
            .digest()
            .ok_or_else(|| Status::invalid_argument("room reference requires sha256 digest"))?
            .to_owned();
        let canonical_room = parsed.canonical_bare();

        let already_cached = {
            let service = self.clone();
            let digest = manifest_owned.clone();
            tokio::task::spawn_blocking(move || service.lookup_cached_preview(&digest).is_ok())
                .await
                .map_err(|_| Status::internal("room cache check failed"))?
        };
        if !already_cached {
            self.ensure_assets_cached(&[trimmed.to_owned()], active_registry_host)
                .await?;
        }

        self.resolve_verified_cached_room(canonical_room, manifest_owned, None)
            .await
    }

    async fn resolve_verified_cached_room(
        &self,
        canonical_room: String,
        manifest_digest: String,
        not_found_message: Option<&'static str>,
    ) -> Result<pb::ResolveSceneRoomResponse, Status> {
        let service = self.clone();
        tokio::task::spawn_blocking(move || {
            let preview = service
                .lookup_cached_preview(&manifest_digest)
                .map_err(|status| match not_found_message {
                    Some(message) if status.code() == Code::NotFound => Status::not_found(message),
                    _ => status,
                })?;
            verify_blob_digest_streaming(&preview.path, &preview.digest, MAX_SCENE_PREVIEW_BYTES)?;
            let layout_json = read_glb_room_layout_from_file(&preview.path)?;
            Ok(pb::ResolveSceneRoomResponse {
                room_ref: canonical_room,
                manifest_digest,
                preview_digest: preview.digest,
                layout_json,
            })
        })
        .await
        .map_err(|_| Status::internal("room resolution task failed"))?
    }

    pub fn cached_room_layout(&self, room_ref: &str) -> Option<String> {
        let trimmed = room_ref.trim();
        if trimmed.is_empty() {
            return None;
        }
        if let Some(builtin) = find_builtin_room(trimmed) {
            return Some(builtin.layout_json.to_owned());
        }
        let manifest_digest = extract_manifest_digest(trimmed)?;
        let preview = self.lookup_cached_preview(&manifest_digest).ok()?;
        read_glb_room_layout_from_file(&preview.path).ok()
    }

    pub fn previews_for_scene(
        &self,
        room_ref: &str,
        instruments: &[pb::SceneInstrument],
    ) -> BTreeMap<String, String> {
        let mut manifests = BTreeSet::new();
        collect_manifest_digests(
            room_ref,
            instruments
                .iter()
                .map(|instrument| instrument.asset.as_str()),
            &mut manifests,
        );
        let mut previews = BTreeMap::new();
        for manifest in manifests {
            if let Ok(preview) = self.lookup_cached_preview(&manifest) {
                previews.insert(manifest, preview.digest);
            }
        }
        previews
    }

    pub async fn read_preview(
        &self,
        request: &pb::ReadAssetPreviewRequest,
        authorized: bool,
    ) -> Result<pb::ReadAssetPreviewResponse, Status> {
        validate_digest_status(&request.manifest_digest)?;
        validate_digest_status(&request.preview_digest)?;
        if !authorized {
            return Err(Status::permission_denied(
                "asset manifest is not authorized for this laboratory",
            ));
        }
        let service = self.clone();
        let manifest_digest = request.manifest_digest.clone();
        let preview_digest = request.preview_digest.clone();
        let offset = request.offset;
        let max_bytes = if request.max_bytes == 0 {
            MAX_PREVIEW_CHUNK_BYTES
        } else {
            (request.max_bytes as usize).min(MAX_PREVIEW_CHUNK_BYTES)
        };
        tokio::task::spawn_blocking(move || {
            let preview = service.lookup_cached_preview(&manifest_digest)?;
            if preview.digest != preview_digest {
                return Err(Status::invalid_argument(
                    "preview digest does not match manifest",
                ));
            }
            let mut file = File::open(&preview.path)
                .map_err(|_| Status::not_found("asset preview blob is not cached"))?;
            let total_size = file
                .metadata()
                .map_err(|_| Status::internal("failed to inspect asset preview"))?
                .len();
            if total_size > MAX_SCENE_PREVIEW_BYTES {
                return Err(Status::failed_precondition(
                    "asset preview exceeds 32 MiB budget",
                ));
            }
            if offset > total_size {
                return Err(Status::out_of_range("preview offset exceeds total size"));
            }
            let remaining = (total_size - offset) as usize;
            let to_read = remaining.min(max_bytes);
            file.seek(SeekFrom::Start(offset))
                .map_err(|_| Status::internal("failed to seek asset preview"))?;
            let mut data = vec![0_u8; to_read];
            if to_read > 0 {
                file.read_exact(&mut data)
                    .map_err(|_| Status::internal("failed to read asset preview"))?;
            }
            let next_offset = offset + data.len() as u64;
            Ok(pb::ReadAssetPreviewResponse {
                data,
                total_size,
                next_offset,
                eof: next_offset >= total_size,
            })
        })
        .await
        .map_err(|_| Status::internal("preview read task failed"))?
    }

    fn lookup_cached_preview(&self, manifest_digest: &str) -> Result<CachedPreview, Status> {
        if let Some(cached) = self
            .preview_index
            .read()
            .unwrap()
            .get(manifest_digest)
            .cloned()
        {
            if let Ok(metadata) = std::fs::metadata(&cached.path) {
                if metadata.is_file() {
                    if metadata.len() > MAX_SCENE_PREVIEW_BYTES {
                        return Err(Status::failed_precondition(
                            "asset preview exceeds 32 MiB budget",
                        ));
                    }
                    return Ok(cached);
                }
            }
            self.preview_index.write().unwrap().remove(manifest_digest);
        }
        let manifest_hash = validate_digest_status(manifest_digest)?;
        let manifest_path = self
            .cache
            .blob_path(manifest_digest)
            .map_err(|error| Status::invalid_argument(error.to_string()))?;
        let bytes = read_bounded_file(&manifest_path, MAX_MANIFEST_BYTES)?;
        if format!("{:x}", Sha256::digest(&bytes)) != manifest_hash {
            return Err(Status::internal("cached manifest digest mismatch"));
        }
        let manifest: Value = serde_json::from_slice(&bytes)
            .map_err(|_| Status::invalid_argument("invalid cached oci manifest"))?;
        let preview_digest = manifest["layers"]
            .as_array()
            .and_then(|layers| {
                layers
                    .iter()
                    .find(|layer| layer["mediaType"] == opensdl_assets::PREVIEW_MEDIA_TYPE)
            })
            .and_then(|layer| layer["digest"].as_str())
            .ok_or_else(|| Status::not_found("manifest has no gltf-binary preview layer"))?;
        let preview_path = self
            .cache
            .blob_path(preview_digest)
            .map_err(|error| Status::invalid_argument(error.to_string()))?;
        let metadata = std::fs::metadata(&preview_path)
            .map_err(|_| Status::not_found("asset preview blob is not cached"))?;
        if !metadata.is_file() {
            return Err(Status::not_found("asset preview blob is not cached"));
        }
        if metadata.len() > MAX_SCENE_PREVIEW_BYTES {
            return Err(Status::failed_precondition(
                "asset preview exceeds 32 MiB budget",
            ));
        }
        let resolved = CachedPreview {
            digest: preview_digest.to_owned(),
            path: preview_path,
        };
        let mut index = self.preview_index.write().unwrap();
        if index.len() >= MAX_PREVIEW_INDEX_ENTRIES {
            index.clear();
        }
        index.insert(manifest_digest.to_owned(), resolved.clone());
        Ok(resolved)
    }
}

pub(crate) fn is_builtin_namespace(room_ref: &str) -> bool {
    let without_scheme = room_ref.strip_prefix("oci://").unwrap_or(room_ref);
    without_scheme == "builtin" || without_scheme.starts_with("builtin/")
}

fn verify_blob_digest_streaming(path: &Path, digest: &str, limit: u64) -> Result<(), Status> {
    let expected_hash = validate_digest_status(digest)?;
    let mut file = File::open(path).map_err(|_| Status::not_found("cached asset blob missing"))?;
    let total_len = file
        .metadata()
        .map_err(|_| Status::internal("failed to stat cached asset blob"))?
        .len();
    if total_len > limit {
        return Err(Status::failed_precondition(
            "cached asset blob exceeds size budget",
        ));
    }
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; STREAM_HASH_BUFFER_BYTES];
    let mut seen: u64 = 0;
    loop {
        let count = file
            .read(&mut buffer)
            .map_err(|_| Status::internal("failed to read cached asset blob"))?;
        if count == 0 {
            break;
        }
        seen = seen
            .checked_add(count as u64)
            .ok_or_else(|| Status::failed_precondition("cached asset blob exceeds size budget"))?;
        if seen > limit {
            return Err(Status::failed_precondition(
                "cached asset blob exceeds size budget",
            ));
        }
        hasher.update(&buffer[..count]);
    }
    if format!("{:x}", hasher.finalize()) != expected_hash {
        return Err(Status::internal("cached room preview digest mismatch"));
    }
    Ok(())
}

fn read_bounded_file(path: &Path, limit: u64) -> Result<Vec<u8>, Status> {
    let file = File::open(path).map_err(|_| Status::not_found("cached asset blob missing"))?;
    if file
        .metadata()
        .map_err(|_| Status::internal("failed to stat cached asset blob"))?
        .len()
        > limit
    {
        return Err(Status::failed_precondition(
            "cached asset blob exceeds size budget",
        ));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Status::internal("failed to read cached asset blob"))?;
    if bytes.len() as u64 > limit {
        return Err(Status::failed_precondition(
            "cached asset blob exceeds size budget",
        ));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_room_layouts_conform_to_canonical_room_layout_v2() {
        for room in BUILTIN_ROOMS {
            let parsed: opensdl_assets::RoomLayout =
                serde_json::from_str(room.layout_json).expect("builtin layout parses");
            assert!(!parsed.benches.is_empty());
        }
    }
}
