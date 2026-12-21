use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use anyhow::{ensure, Context};
use opensdl_assets::{has_explicit_registry, AssetReference};
use osdl_proto::v1 as pb;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use tonic::Status;
use url::Url;

use crate::atomic_file;
use crate::authorization::lease::Resource;

const MAX_ORIGIN_BYTES: usize = 253;
const MAX_HUB_CONFIG_BYTES: u64 = 4096;
const PROD_ORIGIN: &str = "https://hub.liyanlabs.com";
const TEST_ORIGIN: &str = "https://hub.test.liyanlabs.com";
const UAT_ORIGIN: &str = "https://hub.uat.liyanlabs.com";

pub fn default_hub_origin_for_channel(channel: &str) -> &'static str {
    match channel {
        "dev" | "beta" => TEST_ORIGIN,
        "rc" => UAT_ORIGIN,
        _ => PROD_ORIGIN,
    }
}

pub fn validate_hub_origin(raw: &str) -> Result<String, Status> {
    HubOrigin::parse(raw).map(|origin| origin.canonical)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HubOrigin {
    url: Url,
    canonical: String,
    host_offset: usize,
}

impl HubOrigin {
    pub fn parse(raw: &str) -> Result<Self, Status> {
        let trimmed = raw.trim();
        if trimmed.is_empty()
            || trimmed.len() > MAX_ORIGIN_BYTES
            || trimmed
                .bytes()
                .any(|byte| byte.is_ascii_control() || byte.is_ascii_whitespace())
            || trimmed.contains('@')
        {
            return Err(Status::invalid_argument("invalid hub origin"));
        }
        let parsed =
            Url::parse(trimmed).map_err(|_| Status::invalid_argument("invalid hub origin"))?;
        if parsed.cannot_be_a_base()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || !matches!(parsed.path(), "" | "/")
            || parsed.query().is_some()
            || parsed.fragment().is_some()
        {
            return Err(Status::invalid_argument("invalid hub origin"));
        }
        let host = parsed
            .host_str()
            .filter(|value| !value.is_empty() && !value.starts_with('.') && !value.ends_with('.'))
            .ok_or_else(|| Status::invalid_argument("invalid hub origin"))?;
        match parsed.scheme() {
            "https" => {}
            "http" if matches!(host, "localhost" | "127.0.0.1" | "[::1]") => {}
            _ => return Err(Status::invalid_argument("invalid hub origin")),
        }
        if parsed.port() == Some(0) {
            return Err(Status::invalid_argument("invalid hub origin"));
        }
        let scheme = parsed.scheme();
        let canonical = match parsed.port() {
            Some(port) => format!("{scheme}://{host}:{port}"),
            None => format!("{scheme}://{host}"),
        };
        let host_offset = scheme.len() + "://".len();
        Ok(Self {
            url: parsed,
            canonical,
            host_offset,
        })
    }

    pub fn as_str(&self) -> &str {
        &self.canonical
    }

    pub fn registry_host(&self) -> &str {
        &self.canonical[self.host_offset..]
    }

    pub fn url(&self) -> &Url {
        &self.url
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedHubConfig {
    origin: Option<String>,
}

pub struct HubConfigStore {
    path: PathBuf,
    _ownership: File,
    default_origin: HubOrigin,
    current: RwLock<HubOrigin>,
    writer: Arc<Mutex<()>>,
}

impl HubConfigStore {
    pub fn open(dir: &Path, instance: &str, default_origin: &str) -> anyhow::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let fallback_raw = if default_origin.trim().is_empty() {
            PROD_ORIGIN
        } else {
            default_origin
        };
        let fallback = HubOrigin::parse(fallback_raw).map_err(|status| {
            anyhow::anyhow!("invalid default hub origin: {}", status.message())
        })?;
        let path = dir
            .canonicalize()?
            .join(format!("hub-config-{:x}.json", Sha256::digest(instance)));
        let ownership = atomic_file::acquire_exclusive_lock(&path.with_extension("lock"))
            .context("acquire hub config ownership")?;
        let current = match File::open(&path) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(MAX_HUB_CONFIG_BYTES + 1)
                    .read_to_end(&mut bytes)?;
                ensure!(
                    bytes.len() as u64 <= MAX_HUB_CONFIG_BYTES,
                    "hub config file is too large"
                );
                let saved: SavedHubConfig =
                    serde_json::from_slice(&bytes).context("invalid hub config file")?;
                match saved.origin {
                    Some(raw) => HubOrigin::parse(&raw).map_err(|status| {
                        anyhow::anyhow!("invalid saved hub origin: {}", status.message())
                    })?,
                    None => fallback.clone(),
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => fallback.clone(),
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            path,
            _ownership: ownership,
            default_origin: fallback,
            current: RwLock::new(current),
            writer: Arc::new(Mutex::new(())),
        })
    }

    pub fn current_origin(&self) -> HubOrigin {
        self.current.read().unwrap().clone()
    }

    pub fn snapshot(&self, writable: bool) -> pb::HubConfig {
        let active = self.current_origin();
        pb::HubConfig {
            origin: active.as_str().to_owned(),
            default_origin: self.default_origin.as_str().to_owned(),
            customized: active != self.default_origin,
            writable,
        }
    }

    pub(crate) async fn update(
        self: Arc<Self>,
        origin: Option<String>,
        authority: Option<Resource>,
    ) -> Result<(pb::HubConfig, Option<Resource>), Status> {
        let requested = origin
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(HubOrigin::parse)
            .transpose()?;
        let next = match requested {
            Some(candidate) if candidate != self.default_origin => Some(candidate),
            _ => None,
        };
        let writer = self.writer.clone().lock_owned().await;
        tokio::task::spawn_blocking(move || {
            let _writer = writer;
            if let Some(lease) = &authority {
                lease.check_current()?;
            }
            let directory_sync_error = match &next {
                Some(custom) => {
                    let bytes = serde_json::to_vec(&SavedHubConfig {
                        origin: Some(custom.as_str().to_owned()),
                    })
                    .map_err(|_| Status::internal("could not encode hub config"))?;
                    atomic_file::publish_bytes(&self.path, &bytes).map_err(|error| {
                        log::error!("cannot persist hub config: {error:#}");
                        Status::internal("could not save hub config")
                    })?
                }
                None => atomic_file::remove_if_exists(&self.path).map_err(|error| {
                    log::error!("cannot reset hub config: {error:#}");
                    Status::internal("could not save hub config")
                })?,
            };
            let resolved = next.unwrap_or_else(|| self.default_origin.clone());
            *self.current.write().unwrap() = resolved;
            let updated = self.snapshot(true);
            if let Some(lease) = &authority {
                lease.audit_account("update_hub_config", &updated.origin);
            }
            if let Some(error) = directory_sync_error {
                log::error!("hub config published but directory sync failed: {error}");
                return Err(Status::unknown("hub config durability is uncertain"));
            }
            Ok((updated, authority))
        })
        .await
        .map_err(|_| Status::internal("could not save hub config"))?
    }
}

pub(crate) fn validate_digest_status(digest: &str) -> Result<&str, Status> {
    opensdl_assets::validate_digest(digest)
        .map_err(|error| Status::invalid_argument(error.to_string()))
}

const PLACEHOLDER_REGISTRY: &str = "placeholder.invalid";

pub(crate) fn is_local_namespace(room_ref: &str) -> bool {
    let without_scheme = room_ref.strip_prefix("oci://").unwrap_or(room_ref);
    without_scheme == "local" || without_scheme.starts_with("local/")
}

pub(crate) fn canonicalize_local_room_reference(raw: &str) -> Result<(String, String), Status> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(Status::invalid_argument("room reference is required"));
    }
    if trimmed.starts_with("oci://") {
        return Err(Status::invalid_argument(
            "local room reference must use local/<name>:<version>@sha256:<hex>",
        ));
    }
    let Some(rest) = trimmed.strip_prefix("local/") else {
        return Err(Status::invalid_argument(
            "local room reference must start with local/",
        ));
    };
    let Some((name_version, digest)) = rest.split_once('@') else {
        return Err(Status::invalid_argument(
            "local room reference requires sha256 digest",
        ));
    };
    validate_digest_status(digest)?;
    let Some((name, version)) = name_version.split_once(':') else {
        return Err(Status::invalid_argument(
            "local room reference requires <name>:<version>",
        ));
    };
    if !is_dns_label(name) || version.is_empty() || version.contains(':') || version.contains('/') {
        return Err(Status::invalid_argument(
            "invalid local room name or version",
        ));
    }
    let qualified = format!("{PLACEHOLDER_REGISTRY}/local/{name}:{version}@{digest}");
    let parsed = AssetReference::parse(&qualified).map_err(|error| {
        Status::invalid_argument(format!("invalid local room reference: {error}"))
    })?;
    if parsed.repository() != format!("local/{name}")
        || parsed.tag() != Some(version)
        || parsed.digest() != Some(digest)
    {
        return Err(Status::invalid_argument("invalid local room reference"));
    }
    Ok((
        format!("local/{name}:{version}@{digest}"),
        digest.to_owned(),
    ))
}

fn is_dns_label(value: &str) -> bool {
    if value.is_empty() || value.len() > 63 {
        return false;
    }
    let bytes = value.as_bytes();
    let is_alphanumeric = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    is_alphanumeric(bytes[0])
        && is_alphanumeric(bytes[bytes.len() - 1])
        && bytes
            .iter()
            .all(|byte| is_alphanumeric(*byte) || *byte == b'-')
}

pub(crate) fn canonicalize_room_reference(raw: &str) -> Result<(String, String), Status> {
    let trimmed = raw.trim();
    if is_local_namespace(trimmed) {
        return canonicalize_local_room_reference(trimmed);
    }
    canonicalize_oci_room_reference(trimmed)
}

pub(crate) fn canonicalize_oci_room_reference(raw: &str) -> Result<(String, String), Status> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(Status::invalid_argument("room reference is required"));
    }
    if trimmed.starts_with("oci://") || has_explicit_registry(trimmed) {
        let parsed = AssetReference::parse(trimmed).map_err(|error| {
            Status::invalid_argument(format!("invalid room reference: {error}"))
        })?;
        let digest = parsed
            .digest()
            .ok_or_else(|| Status::invalid_argument("room reference requires sha256 digest"))?
            .to_owned();
        if !parsed.repository().contains('/') {
            return Err(Status::invalid_argument(
                "room reference requires namespace/name repository",
            ));
        }
        return Ok((parsed.canonical_bare(), digest));
    }
    let qualified = format!("{PLACEHOLDER_REGISTRY}/{trimmed}");
    let parsed = AssetReference::parse(&qualified)
        .map_err(|error| Status::invalid_argument(format!("invalid room reference: {error}")))?;
    let digest = parsed
        .digest()
        .ok_or_else(|| Status::invalid_argument("room reference requires sha256 digest"))?
        .to_owned();
    if !parsed.repository().contains('/') {
        return Err(Status::invalid_argument(
            "room reference requires namespace/name repository",
        ));
    }
    let canonical_full = parsed.canonical_bare();
    let canonical_short = canonical_full
        .strip_prefix(&format!("{PLACEHOLDER_REGISTRY}/"))
        .unwrap_or(&canonical_full)
        .to_owned();
    Ok((canonical_short, digest))
}

pub(crate) fn extract_manifest_digest(reference: &str) -> Option<String> {
    canonicalize_room_reference(reference)
        .ok()
        .map(|(_, digest)| digest)
}

pub(crate) fn parse_pull_reference(
    raw: &str,
    active_registry_host: &str,
) -> Result<AssetReference, Status> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(Status::invalid_argument("asset reference is required"));
    }
    if is_local_namespace(trimmed) {
        return Err(Status::invalid_argument(
            "local room references cannot be pulled from a remote registry",
        ));
    }
    let parsed = if trimmed.starts_with("oci://") || has_explicit_registry(trimmed) {
        let reference = AssetReference::parse(trimmed).map_err(|error| {
            Status::invalid_argument(format!("invalid asset reference: {error}"))
        })?;
        if !reference
            .registry()
            .eq_ignore_ascii_case(active_registry_host)
        {
            return Err(Status::permission_denied(format!(
                "asset registry host '{}' does not match configured hub '{}'",
                reference.registry(),
                active_registry_host
            )));
        }
        reference
    } else {
        let qualified = format!("{active_registry_host}/{trimmed}");
        AssetReference::parse(&qualified).map_err(|error| {
            Status::invalid_argument(format!("invalid asset reference: {error}"))
        })?
    };
    if parsed.digest().is_none() {
        return Err(Status::invalid_argument(
            "asset reference requires sha256 digest",
        ));
    }
    if !parsed.repository().contains('/') {
        return Err(Status::invalid_argument(
            "asset reference requires namespace/name repository",
        ));
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_origin_maps_channels() {
        assert_eq!(default_hub_origin_for_channel("dev"), TEST_ORIGIN);
        assert_eq!(default_hub_origin_for_channel("beta"), TEST_ORIGIN);
        assert_eq!(default_hub_origin_for_channel("rc"), UAT_ORIGIN);
        assert_eq!(default_hub_origin_for_channel("stable"), PROD_ORIGIN);
        assert_eq!(default_hub_origin_for_channel("prod"), PROD_ORIGIN);
    }

    #[test]
    fn validate_hub_origin_enforces_scheme_host_and_normalization() {
        assert_eq!(
            validate_hub_origin("  HTTPS://HUB.LIYANLABS.COM:443/ ").unwrap(),
            PROD_ORIGIN
        );
        assert_eq!(
            validate_hub_origin("https://hub.example.org:8443/").unwrap(),
            "https://hub.example.org:8443"
        );
        assert_eq!(
            validate_hub_origin("http://localhost:8080/").unwrap(),
            "http://localhost:8080"
        );
        assert_eq!(
            validate_hub_origin("http://127.0.0.1:9000").unwrap(),
            "http://127.0.0.1:9000"
        );
        assert_eq!(
            validate_hub_origin("http://[::1]:8080").unwrap(),
            "http://[::1]:8080"
        );
        for invalid in [
            "",
            "http://hub.liyanlabs.com",
            "http://127.0.0.2:8080",
            "https://user:pass@hub.liyanlabs.com",
            "https://hub.liyanlabs.com/api",
            "https://hub.liyanlabs.com?x=1",
            "https://hub.liyanlabs.com#frag",
            "https://hub.liyanlabs.com:0",
        ] {
            assert!(validate_hub_origin(invalid).is_err(), "accepted {invalid}");
        }
    }
}
