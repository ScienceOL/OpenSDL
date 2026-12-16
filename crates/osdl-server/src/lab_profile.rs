//! Server-owned display settings, independent of engine configuration.

use crate::atomic_file;
use crate::authorization::lease::Resource;
use anyhow::{ensure, Context};
use base64::Engine as _;
use osdl_proto::v1 as pb;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tonic::Status;
use uuid::Uuid;

#[cfg(test)]
mod tests;

const MAX_PROFILE_BYTES: u64 = 64 * 1024;
const MAX_NAME_CHARS: usize = 128;
const MAX_CUSTOM_ICON_BYTES: usize = 24 * 1024;
const MAX_CUSTOM_ICON_DATA_URL_BYTES: usize = 32_800;
const VALID_ICONS: &[&str] = &[
    "",
    "flask",
    "microscope",
    "atom",
    "dna",
    "cpu",
    "bot",
    "beaker",
    "test_tube",
];

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    name: String,
    description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    icon: String,
    revision: String,
}

impl Profile {
    fn response(self, writable: bool) -> pb::LabProfile {
        pb::LabProfile {
            name: self.name,
            description: self.description,
            revision: self.revision,
            writable,
            icon: self.icon,
            members: Vec::new(),
        }
    }
}

pub(crate) struct Store {
    path: PathBuf,
    // Store clones and in-flight publications retain this exclusive ownership.
    _ownership: File,
    profile: RwLock<Profile>,
    writer: Arc<Mutex<()>>,
}

impl Store {
    pub(crate) fn open(
        dir: &Path,
        instance: &str,
        initial_name: Option<&str>,
    ) -> anyhow::Result<Self> {
        // The digest preserves case-distinct instance identities on every filesystem
        // and keeps both filenames below the maximum component length.
        let path = dir
            .canonicalize()?
            .join(format!("lab-profile-{:x}.json", Sha256::digest(instance)));
        let ownership = atomic_file::acquire_exclusive_lock(&path.with_extension("lock"))
            .context("acquire laboratory profile ownership")?;
        let profile = match File::open(&path) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(MAX_PROFILE_BYTES + 1).read_to_end(&mut bytes)?;
                ensure!(
                    bytes.len() as u64 <= MAX_PROFILE_BYTES,
                    "profile file is too large"
                );
                let profile: Profile =
                    serde_json::from_slice(&bytes).context("invalid profile file")?;
                let revision =
                    Uuid::parse_str(&profile.revision).context("invalid profile revision")?;
                ensure!(
                    !revision.is_nil() && profile.revision == revision.to_string(),
                    "invalid profile revision"
                );
                validate(&profile.name, &profile.description, &profile.icon)?;
                profile
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let name = match initial_name {
                    Some(name) => name.to_owned(),
                    None => hostname_display_name(&hostname().unwrap_or_default(), instance),
                };
                validate(&name, "", "")?;
                Profile {
                    name: name.trim().to_owned(),
                    description: String::new(),
                    icon: String::new(),
                    revision: Uuid::new_v4().to_string(),
                }
            }
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            path,
            _ownership: ownership,
            profile: RwLock::new(profile),
            writer: Arc::new(Mutex::new(())),
        })
    }

    fn current(&self) -> Profile {
        self.profile.read().unwrap().clone()
    }

    pub(crate) fn snapshot(&self, writable: bool) -> pb::LabProfile {
        self.current().response(writable)
    }

    pub(crate) async fn update(
        self: Arc<Self>,
        request: pb::UpdateLabProfileRequest,
        authority: Option<Resource>,
    ) -> Result<(pb::LabProfile, Option<Resource>), Status> {
        validate(&request.name, &request.description, &request.icon)
            .map_err(|error| Status::invalid_argument(error.to_string()))?;
        let name = request.name.trim();
        let writer = self.writer.clone().lock_owned().await;
        let current = self.current();
        if current.revision != request.revision {
            return Err(Status::aborted("laboratory profile changed"));
        }
        if current.name == name
            && current.description == request.description
            && current.icon == request.icon
        {
            return Ok((current.response(true), authority));
        }
        let next = Profile {
            name: name.to_owned(),
            description: request.description,
            icon: request.icon,
            revision: Uuid::new_v4().to_string(),
        };
        tokio::task::spawn_blocking(move || {
            let _writer = writer;
            // The blocking write can outlive a cancelled RPC. Keep its authorization
            // resource here and check its deadline once the write can begin.
            if let Some(lease) = &authority {
                lease.check_current()?;
            }
            let updated = self.persist(next)?;
            if let Some(lease) = &authority {
                lease.audit_account("update_lab_profile", &updated.revision);
            }
            Ok((updated, authority))
        })
        .await
        .map_err(|_| Status::internal("could not save laboratory profile"))?
    }

    fn persist(&self, next: Profile) -> Result<pb::LabProfile, Status> {
        let directory_sync_error = self.publish(&next).map_err(|error| {
            log::error!("cannot persist laboratory profile: {error:#}");
            Status::internal("could not save laboratory profile")
        })?;
        *self.profile.write().unwrap() = next.clone();
        if let Some(error) = directory_sync_error {
            log::error!("laboratory profile published but directory sync failed: {error}");
            return Err(Status::unknown(
                "laboratory profile durability is uncertain",
            ));
        }
        Ok(next.response(true))
    }

    /// A post-publication directory-flush error cannot undo the replacement.
    fn publish(&self, profile: &Profile) -> anyhow::Result<Option<io::Error>> {
        let bytes = serde_json::to_vec(profile)?;
        atomic_file::publish_bytes(&self.path, &bytes)
    }
}

fn validate(name: &str, description: &str, icon: &str) -> anyhow::Result<()> {
    ensure!(
        name.chars().take(MAX_NAME_CHARS + 1).count() <= MAX_NAME_CHARS
            && !name.trim().is_empty()
            && !name
                .chars()
                .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')),
        "name must be a single line of 1 to 128 characters",
    );
    ensure!(
        description.chars().take(501).count() <= 500
            && !description
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')),
        "description must be at most 500 characters of text",
    );
    ensure!(
        is_valid_icon(icon),
        "icon must be a supported laboratory icon",
    );
    Ok(())
}

type MagicMatcher = fn(&[u8]) -> bool;

const CUSTOM_ICON_FORMATS: &[(&str, MagicMatcher)] = &[
    ("data:image/png;base64,", is_png_magic),
    ("data:image/webp;base64,", is_webp_magic),
    ("data:image/jpeg;base64,", is_jpeg_magic),
];

fn is_png_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
}

fn is_jpeg_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xFF, 0xD8, 0xFF])
}

fn is_webp_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")
}

fn is_valid_icon(icon: &str) -> bool {
    if VALID_ICONS.contains(&icon) {
        return true;
    }
    if icon.len() > MAX_CUSTOM_ICON_DATA_URL_BYTES {
        return false;
    }
    let Some((payload, matches_magic)) = CUSTOM_ICON_FORMATS
        .iter()
        .find_map(|&(prefix, matcher)| icon.strip_prefix(prefix).map(|payload| (payload, matcher)))
    else {
        return false;
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(payload) else {
        return false;
    };
    bytes.len() <= MAX_CUSTOM_ICON_BYTES && matches_magic(&bytes)
}

fn hostname_display_name(host: &str, instance: &str) -> String {
    let bounded = host.trim().chars().take(MAX_NAME_CHARS).collect::<String>();
    let name = bounded.trim_end();
    if validate(name, "", "").is_ok() {
        name.to_owned()
    } else {
        instance.to_owned()
    }
}

#[cfg(unix)]
fn hostname() -> io::Result<String> {
    let mut raw = [0_u8; 256];
    // SAFETY: The output is a writable buffer of the size passed to gethostname.
    if unsafe { libc::gethostname(raw.as_mut_ptr().cast(), raw.len()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let end = raw.iter().position(|&byte| byte == 0).unwrap_or(raw.len());
    Ok(String::from_utf8_lossy(&raw[..end]).into_owned())
}

#[cfg(windows)]
fn hostname() -> io::Result<String> {
    use windows_sys::Win32::System::SystemInformation::{
        ComputerNamePhysicalDnsHostname, GetComputerNameExW,
    };

    let mut raw = [0_u16; 256];
    let mut len = raw.len() as u32;
    // SAFETY: The output is a writable UTF-16 buffer and len points to its capacity.
    if unsafe { GetComputerNameExW(ComputerNamePhysicalDnsHostname, raw.as_mut_ptr(), &mut len) }
        == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(String::from_utf16_lossy(&raw[..len as usize]))
}
