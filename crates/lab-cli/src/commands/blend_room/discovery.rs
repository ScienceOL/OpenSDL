use std::cmp::Ordering;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use anyhow::bail;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct BlenderVersionKey {
    parts: Vec<u64>,
    is_stable: bool,
    pub(super) raw_name: String,
}

impl Ord for BlenderVersionKey {
    fn cmp(&self, other: &Self) -> Ordering {
        compare_version_parts(&self.parts, &other.parts)
            .then_with(|| self.is_stable.cmp(&other.is_stable))
            .then_with(|| self.raw_name.cmp(&other.raw_name))
    }
}

impl PartialOrd for BlenderVersionKey {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Default)]
pub(super) struct BlenderDiscoveryEnv {
    pub(super) blender_bin: Option<OsString>,
    pub(super) path_var: Option<OsString>,
    pub(super) windows_roots: Vec<PathBuf>,
    pub(super) macos_direct_candidates: Vec<PathBuf>,
    pub(super) macos_app_roots: Vec<PathBuf>,
    pub(super) linux_candidates: Vec<PathBuf>,
}

impl BlenderDiscoveryEnv {
    fn from_host() -> Self {
        let mut discovered = Self {
            blender_bin: std::env::var_os("BLENDER_BIN"),
            path_var: std::env::var_os("PATH"),
            windows_roots: Vec::new(),
            macos_direct_candidates: Vec::new(),
            macos_app_roots: Vec::new(),
            linux_candidates: Vec::new(),
        };

        #[cfg(target_os = "windows")]
        {
            use std::collections::BTreeSet;

            let mut seen = BTreeSet::new();
            for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
                if let Some(root_value) = std::env::var_os(env_key) {
                    let candidate = PathBuf::from(root_value).join("Blender Foundation");
                    if seen.insert(candidate.clone()) {
                        discovered.windows_roots.push(candidate);
                    }
                }
            }
            if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
                let candidate = PathBuf::from(local_app_data)
                    .join("Programs")
                    .join("Blender Foundation");
                if seen.insert(candidate.clone()) {
                    discovered.windows_roots.push(candidate);
                }
            }
        }

        #[cfg(target_os = "macos")]
        {
            let system_apps = PathBuf::from("/Applications");
            discovered
                .macos_direct_candidates
                .push(system_apps.join("Blender.app/Contents/MacOS/Blender"));
            discovered.macos_app_roots.push(system_apps);
            if let Some(home_dir) = std::env::var_os("HOME") {
                let user_apps = PathBuf::from(home_dir).join("Applications");
                discovered
                    .macos_direct_candidates
                    .push(user_apps.join("Blender.app/Contents/MacOS/Blender"));
                discovered.macos_app_roots.push(user_apps);
            }
        }

        #[cfg(target_os = "linux")]
        {
            discovered.linux_candidates = vec![
                PathBuf::from("/usr/bin/blender"),
                PathBuf::from("/usr/local/bin/blender"),
                PathBuf::from("/snap/bin/blender"),
            ];
        }

        discovered
    }
}

pub fn resolve_blender_binary(explicit: Option<&Path>) -> anyhow::Result<PathBuf> {
    let host_env = BlenderDiscoveryEnv::from_host();
    resolve_blender_binary_with_env(explicit, &host_env)
}

pub(super) fn resolve_blender_binary_with_env(
    explicit: Option<&Path>,
    discovery_env: &BlenderDiscoveryEnv,
) -> anyhow::Result<PathBuf> {
    if let Some(explicit_path) = explicit {
        if !explicit_path.is_file() {
            bail!(
                "explicit --blender executable does not exist or is not a file: {}",
                explicit_path.display()
            );
        }
        return Ok(explicit_path.to_path_buf());
    }

    if let Some(env_value) = discovery_env.blender_bin.as_deref() {
        let trimmed = env_value.to_string_lossy();
        if !trimmed.trim().is_empty() {
            let env_path = PathBuf::from(env_value);
            if !env_path.is_file() {
                bail!(
                    "BLENDER_BIN does not exist or is not a file: {}",
                    env_path.display()
                );
            }
            return Ok(env_path);
        }
    }

    if let Some(path_var) = discovery_env.path_var.as_deref() {
        if let Some(found_on_path) = discover_blender_on_path(path_var) {
            return Ok(found_on_path);
        }
    }

    if let Some(windows_binary) = discover_windows_blender_installs(&discovery_env.windows_roots) {
        return Ok(windows_binary);
    }

    for macos_candidate in &discovery_env.macos_direct_candidates {
        if is_executable_file(macos_candidate) {
            return Ok(macos_candidate.clone());
        }
    }

    if let Some(macos_binary) = discover_macos_blender_bundles(&discovery_env.macos_app_roots) {
        return Ok(macos_binary);
    }

    for linux_candidate in &discovery_env.linux_candidates {
        if is_executable_file(linux_candidate) {
            return Ok(linux_candidate.clone());
        }
    }

    bail!(
        "could not locate a Blender 4.2+ / 5.x executable. Install Blender or specify its path via --blender <path> or the BLENDER_BIN environment variable"
    )
}

fn discover_blender_on_path(path_var: &OsStr) -> Option<PathBuf> {
    for directory in std::env::split_paths(path_var) {
        if directory.as_os_str().is_empty() {
            continue;
        }
        for executable_name in path_blender_executable_names() {
            let candidate = directory.join(executable_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn discover_windows_blender_installs(roots: &[PathBuf]) -> Option<PathBuf> {
    let mut candidates: Vec<(BlenderVersionKey, PathBuf)> = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let entry_path = entry.path();
            if !entry_path.is_dir() {
                continue;
            }
            let Some(dir_name) = entry_path.file_name().and_then(OsStr::to_str) else {
                continue;
            };
            let Some(version_key) = parse_blender_dir_version(dir_name) else {
                continue;
            };
            let executable_path = entry_path.join("blender.exe");
            if executable_path.is_file() {
                candidates.push((version_key, executable_path));
            }
        }
    }
    candidates.sort_by(|left, right| right.0.cmp(&left.0));
    candidates.into_iter().next().map(|(_, path)| path)
}

fn discover_macos_blender_bundles(app_roots: &[PathBuf]) -> Option<PathBuf> {
    let mut candidates: Vec<(BlenderVersionKey, PathBuf)> = Vec::new();
    for root in app_roots {
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let bundle_path = entry.path();
            if !bundle_path.is_dir() {
                continue;
            }
            let Some(bundle_name) = bundle_path.file_name().and_then(OsStr::to_str) else {
                continue;
            };
            let Some(stem) = bundle_name
                .strip_suffix(".app")
                .or_else(|| bundle_name.strip_suffix(".APP"))
            else {
                continue;
            };
            let Some(version_key) = parse_blender_dir_version(stem) else {
                continue;
            };
            let executable_path = bundle_path.join("Contents/MacOS/Blender");
            if is_executable_file(&executable_path) {
                candidates.push((version_key, executable_path));
            }
        }
    }
    candidates.sort_by(|left, right| right.0.cmp(&left.0));
    candidates.into_iter().next().map(|(_, path)| path)
}

pub(super) fn parse_blender_dir_version(dir_name: &str) -> Option<BlenderVersionKey> {
    let trimmed = dir_name.trim();
    let lower = trimmed.to_ascii_lowercase();
    let remainder = lower.strip_prefix("blender")?;
    if let Some(first_char) = remainder.chars().next() {
        let valid_boundary =
            matches!(first_char, ' ' | '-' | '_' | '.') || first_char.is_ascii_digit();
        if !valid_boundary {
            return None;
        }
    }

    let version_start = remainder.trim_start_matches([' ', '-', '_', '.']);
    let numeric_len = version_start
        .bytes()
        .take_while(|byte| byte.is_ascii_digit() || *byte == b'.')
        .count();
    let numeric_prefix = version_start[..numeric_len].trim_matches('.');
    let suffix = version_start[numeric_len..].trim();

    let mut parts = Vec::new();
    if !numeric_prefix.is_empty() {
        for segment in numeric_prefix.split('.') {
            if segment.is_empty() {
                continue;
            }
            parts.push(segment.parse::<u64>().ok()?);
        }
    }

    let is_prerelease = ["alpha", "beta", "rc", "dev", "daily", "candidate"]
        .iter()
        .any(|token| suffix.contains(token));

    Some(BlenderVersionKey {
        parts,
        is_stable: !is_prerelease,
        raw_name: trimmed.to_owned(),
    })
}

fn compare_version_parts(left: &[u64], right: &[u64]) -> Ordering {
    match (left.is_empty(), right.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        (false, false) => {
            let max_len = left.len().max(right.len());
            for index in 0..max_len {
                let left_part = left.get(index).copied().unwrap_or(0);
                let right_part = right.get(index).copied().unwrap_or(0);
                match left_part.cmp(&right_part) {
                    Ordering::Equal => continue,
                    non_equal => return non_equal,
                }
            }
            left.len().cmp(&right.len())
        }
    }
}

pub(super) fn path_blender_executable_names() -> &'static [&'static str] {
    #[cfg(windows)]
    {
        &["blender.exe", "blender"]
    }
    #[cfg(not(windows))]
    {
        &["blender"]
    }
}

fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path)
            .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}
