//! Endpoint resolution + tonic Channel construction.
//!
//! Resolution order matches the user-facing answer:
//!   1. `--endpoint` flag (explicit, no auto-discovery).
//!   2. `OSDL_ENDPOINT` env var (same as flag).
//!   3. `--instance NAME` / `OSDL_INSTANCE` (look up that name in the lockfile dir).
//!   4. Auto-discovery: scan the lockfile dir; if exactly one live instance,
//!      connect to it; if zero, error with a hint; if multiple, list them
//!      and require disambiguation.

use std::io::Read;
#[cfg(unix)]
use std::path::PathBuf;
use std::path::{Path, PathBuf as StdPathBuf};

use anyhow::{anyhow, Context};
use osdl_proto::v1::osdl_client::OsdlClient;
use osdl_proto::v1::simulation_client::SimulationClient as RawSimulationClient;
use osdl_server::{lockfile, paths::Paths};
use serde::Deserialize;
use tonic::codegen::InterceptedService;
use tonic::metadata::MetadataValue;
use tonic::service::Interceptor;
use tonic::transport::{Channel, Endpoint, Uri};
use tonic::{Request, Status};

/// All client commands receive this concrete type. We always wrap the
/// channel in an `InterceptedService` so that the optional bearer-token
/// path is uniform — the no-token interceptor is a no-op pass-through.
pub type Client = OsdlClient<InterceptedService<Channel, AuthInterceptor>>;
pub type SimulationClient = RawSimulationClient<InterceptedService<Channel, AuthInterceptor>>;

pub const DEFAULT_SIM_ENDPOINT: &str = "http://127.0.0.1:50051";
const ACTIVE_CLI_FILE: &str = "active-cli.json";
const ACTIVE_CLI_SCHEMA: &str = "liyanlabs.opensdl.active-cli/1";
const MAX_ACTIVE_CLI_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveCliEndpoint {
    pub tcp: Option<Uri>,
    #[cfg(unix)]
    pub uds: Option<PathBuf>,
    pub auth: Option<String>,
    pub auth_token: Option<String>,
    pub instance: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Resolved {
    Profile(String),
    Local(String),
    /// Connect over the given URI (typically `http://host:port`).
    Tcp(Uri),
    /// Connect over the given Unix domain socket path. Unix-only — on
    /// Windows this variant is never constructed (the resolver maps
    /// any UDS-only lockfile to an error explaining the situation).
    #[cfg(unix)]
    Uds(PathBuf),
    PluginActive(ActiveCliEndpoint),
}

#[derive(Debug, Clone, Default)]
pub struct ClientOpts {
    pub connection: Option<String>,
    pub endpoint: Option<String>,
    pub instance: Option<String>,
    /// Bearer token attached to TCP requests when the server has auth
    /// enabled. UDS doesn't need it but the server happily ignores
    /// extra metadata, so we always attach when set.
    pub auth_token: Option<String>,
    pub plugin_data_dir: Option<StdPathBuf>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ActiveCliDocument {
    schema: String,
    #[serde(default)]
    endpoint: Option<String>,
    #[serde(default)]
    socket_path: Option<String>,
    #[serde(default)]
    auth: Option<String>,
    #[serde(default)]
    auth_token: Option<String>,
    #[serde(default)]
    instance: Option<String>,
    #[serde(default)]
    profile_id: Option<String>,
}

#[derive(Clone)]
pub struct AuthInterceptor {
    bearer: Option<MetadataValue<tonic::metadata::Ascii>>,
}

impl AuthInterceptor {
    fn new(token: Option<&str>) -> anyhow::Result<Self> {
        let bearer = match token {
            None => None,
            Some(t) => Some(
                MetadataValue::try_from(format!("Bearer {t}"))
                    .context("invalid auth token (must be ASCII)")?,
            ),
        };
        Ok(Self { bearer })
    }
}

impl Interceptor for AuthInterceptor {
    fn call(&mut self, mut req: Request<()>) -> Result<Request<()>, Status> {
        if let Some(b) = &self.bearer {
            req.metadata_mut().insert("authorization", b.clone());
        }
        Ok(req)
    }
}

pub fn resolve(opts: &ClientOpts, paths: &Paths) -> anyhow::Result<Resolved> {
    resolve_inner(opts, paths, None)
}

pub fn resolve_with_default_tcp(
    opts: &ClientOpts,
    paths: &Paths,
    fallback_endpoint: &str,
) -> anyhow::Result<Resolved> {
    resolve_inner(opts, paths, Some(fallback_endpoint))
}

fn resolve_inner(
    opts: &ClientOpts,
    paths: &Paths,
    fallback_endpoint: Option<&str>,
) -> anyhow::Result<Resolved> {
    if let Some(name) = &opts.connection {
        return Ok(Resolved::Profile(name.clone()));
    }
    if let Some(ep) = opts.endpoint.clone() {
        return parse_explicit(&ep);
    }

    if let Some(name) = &opts.instance {
        let rec = lockfile::find(&paths.lock_dir(), name).ok_or_else(|| {
            anyhow!(
                "no running OpenSDL server with instance '{name}' — start one with 'lab serve --instance {name}'"
            )
        })?;
        return record_to_resolved(&rec);
    }

    if let Some(data_dir) = opts.plugin_data_dir.as_deref() {
        if let Some(discovered) = discover_active_cli(data_dir) {
            return Ok(Resolved::PluginActive(discovered));
        }
    }

    // Auto-discovery.
    let entries = lockfile::list(&paths.lock_dir());
    match entries.len() {
        0 => match fallback_endpoint {
            Some(endpoint) => parse_explicit(endpoint),
            None => Err(anyhow!(
                "no running OpenSDL server — start one with 'lab serve' (looked in {})",
                paths.lock_dir().display()
            )),
        },
        1 => record_to_resolved(&entries[0]),
        _ => {
            let names: Vec<&str> = entries.iter().map(|e| e.instance.as_str()).collect();
            Err(anyhow!(
                "multiple OpenSDL servers running ({}) — pick one with --instance NAME or OSDL_INSTANCE=NAME",
                names.join(", ")
            ))
        }
    }
}

fn parse_explicit(ep: &str) -> anyhow::Result<Resolved> {
    if let Some(_rest) = ep.strip_prefix("unix:") {
        #[cfg(unix)]
        {
            return Ok(Resolved::Uds(PathBuf::from(_rest)));
        }
        #[cfg(not(unix))]
        return Err(anyhow!(
            "unix domain sockets are not supported on this platform — \
             use a TCP endpoint like `http://127.0.0.1:PORT` instead"
        ));
    }
    let uri: Uri = ep
        .parse()
        .with_context(|| format!("invalid endpoint: {ep}"))?;
    Ok(Resolved::Tcp(uri))
}

fn record_to_resolved(rec: &lockfile::InstanceRecord) -> anyhow::Result<Resolved> {
    // Prefer UDS on Unix when both are advertised — it's the same machine,
    // and the perms-based auth model is simpler than the bearer token.
    #[cfg(unix)]
    if let Some(p) = &rec.socket_path {
        return Ok(Resolved::Uds(p.clone()));
    }
    if rec.listen_addr.is_some() {
        return Ok(Resolved::Local(rec.instance.clone()));
    }
    // No TCP advertised. On Windows this is the case where an old UDS-only
    // lockfile from a Unix-built server is sitting around; surface a
    // useful error instead of pretending the instance is unreachable.
    #[cfg(not(unix))]
    if rec.socket_path.is_some() {
        return Err(anyhow!(
            "instance '{}' is bound to a Unix domain socket which Windows cannot \
             connect to. Restart the server with a TCP listener (e.g. \
             `lab serve --listen 127.0.0.1:0`).",
            rec.instance
        ));
    }
    Err(anyhow!(
        "instance '{}' lockfile has no listener info — server may be misconfigured",
        rec.instance
    ))
}

fn validate_uds_socket_path(raw: &str) -> Option<String> {
    let candidate = raw.strip_prefix("unix:").unwrap_or(raw);
    if candidate.is_empty() || candidate.chars().any(char::is_control) {
        return None;
    }
    #[cfg(unix)]
    if !Path::new(candidate).is_absolute() {
        return None;
    }
    #[cfg(not(unix))]
    if !candidate.starts_with('/') {
        return None;
    }
    Some(candidate.to_owned())
}

fn discover_active_cli(data_dir: &Path) -> Option<ActiveCliEndpoint> {
    let dir_metadata = std::fs::symlink_metadata(data_dir).ok()?;
    let dir_type = dir_metadata.file_type();
    if dir_type.is_symlink() || !dir_type.is_dir() {
        return None;
    }
    let candidate_path = data_dir.join(ACTIVE_CLI_FILE);
    let metadata = std::fs::symlink_metadata(&candidate_path).ok()?;
    let file_type = metadata.file_type();
    if file_type.is_symlink() || !file_type.is_file() || metadata.len() > MAX_ACTIVE_CLI_BYTES {
        return None;
    }
    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&candidate_path)
            .ok()?
    };
    #[cfg(not(unix))]
    let file = std::fs::File::open(&candidate_path).ok()?;
    let opened_metadata = file.metadata().ok()?;
    if !opened_metadata.is_file() || opened_metadata.len() > MAX_ACTIVE_CLI_BYTES {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let current_uid = unsafe { libc::geteuid() };
        if opened_metadata.uid() != current_uid || (opened_metadata.mode() & 0o077) != 0 {
            return None;
        }
    }
    let mut raw_bytes = Vec::new();
    file.take(MAX_ACTIVE_CLI_BYTES + 1)
        .read_to_end(&mut raw_bytes)
        .ok()?;
    if raw_bytes.len() as u64 > MAX_ACTIVE_CLI_BYTES {
        return None;
    }
    let parsed: ActiveCliDocument = serde_json::from_slice(&raw_bytes).ok()?;
    if parsed.schema != ACTIVE_CLI_SCHEMA {
        return None;
    }
    let _ = parsed.profile_id.as_deref();
    let auth_token = parsed
        .auth_token
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    if let Some(token_ref) = auth_token.as_deref() {
        if !token_ref.is_ascii() || token_ref.chars().any(char::is_control) {
            return None;
        }
    }
    let auth = parsed
        .auth
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    let instance = parsed
        .instance
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    let mut tcp_uri = None;
    #[cfg(unix)]
    let mut uds_path = None;
    if let Some(raw_socket) = parsed
        .socket_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let validated_socket = validate_uds_socket_path(raw_socket)?;
        #[cfg(unix)]
        {
            uds_path = Some(PathBuf::from(validated_socket));
        }
        #[cfg(not(unix))]
        let _ = validated_socket;
    }
    if let Some(raw_endpoint) = parsed
        .endpoint
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if let Some(socket_target) = raw_endpoint.strip_prefix("unix:") {
            let validated_socket = validate_uds_socket_path(socket_target)?;
            #[cfg(unix)]
            if uds_path.is_none() {
                uds_path = Some(PathBuf::from(validated_socket));
            }
            #[cfg(not(unix))]
            let _ = validated_socket;
        } else {
            let parsed_uri: Uri = raw_endpoint.parse().ok()?;
            let scheme = parsed_uri.scheme_str()?;
            if !matches!(scheme, "http" | "https") || parsed_uri.authority().is_none() {
                return None;
            }
            tcp_uri = Some(parsed_uri);
        }
    }
    #[cfg(unix)]
    let has_target = tcp_uri.is_some() || uds_path.is_some();
    #[cfg(not(unix))]
    let has_target = tcp_uri.is_some();
    if !has_target {
        return None;
    }
    Some(ActiveCliEndpoint {
        tcp: tcp_uri,
        #[cfg(unix)]
        uds: uds_path,
        auth,
        auth_token,
        instance,
    })
}

#[cfg(unix)]
async fn connect_uds(path: &Path) -> anyhow::Result<Channel> {
    let path_for_connector = path.to_path_buf();
    let endpoint = Endpoint::try_from("http://[::]")?;
    endpoint
        .connect_with_connector(tower::service_fn(move |_| {
            let target_path = path_for_connector.clone();
            async move {
                let stream = tokio::net::UnixStream::connect(&target_path).await?;
                Ok::<_, std::io::Error>(hyper_util::rt::TokioIo::new(stream))
            }
        }))
        .await
        .with_context(|| format!("connect to UDS {}", path.display()))
}

/// Build a tonic Channel for the resolved endpoint. UDS uses
/// `Endpoint::try_from("http://[::]")` + a custom connector — tonic doesn't
/// have first-class UDS-client support, so we rely on tower service
/// composition.
pub async fn transport(
    resolved: &Resolved,
    opts: &ClientOpts,
) -> anyhow::Result<(Channel, AuthInterceptor)> {
    let mut interceptor = AuthInterceptor::new(opts.auth_token.as_deref())?;
    let channel = match resolved {
        Resolved::Profile(name) => profile_store()?.connect(name).await?,
        Resolved::Local(name) => {
            let paths = Paths::discover().map_err(anyhow::Error::msg)?;
            if opts.auth_token.is_some() {
                let record = lockfile::find(&paths.lock_dir(), name)
                    .ok_or_else(|| anyhow!("instance unavailable"))?;
                let endpoint = record
                    .listen_addr
                    .ok_or_else(|| anyhow!("TCP listener unavailable"))?;
                return Ok((
                    Endpoint::from_shared(format!("http://{endpoint}"))?
                        .connect()
                        .await?,
                    interceptor,
                ));
            }
            let access = osdl_server::local_access::LocalAccess::load(&paths.lock_dir(), name)?;
            interceptor = AuthInterceptor::new(Some(&access.token))?;
            Endpoint::from_shared(access.endpoint)?.connect().await?
        }
        Resolved::Tcp(uri) => {
            let endpoint = Endpoint::from_shared(uri.to_string())
                .with_context(|| format!("invalid TCP endpoint: {uri}"))?;
            endpoint
                .connect()
                .await
                .with_context(|| format!("connect to {uri}"))?
        }
        #[cfg(unix)]
        Resolved::Uds(path) => connect_uds(path).await?,
        Resolved::PluginActive(active) => {
            let effective_token = opts.auth_token.as_deref().or(active.auth_token.as_deref());
            interceptor = AuthInterceptor::new(effective_token)?;
            #[cfg(unix)]
            if let Some(socket_path) = &active.uds {
                let channel = connect_uds(socket_path).await?;
                return Ok((channel, interceptor));
            }
            let uri = active
                .tcp
                .as_ref()
                .ok_or_else(|| anyhow!("active plugin CLI target has no supported endpoint"))?;
            let endpoint = Endpoint::from_shared(uri.to_string())
                .with_context(|| format!("invalid TCP endpoint: {uri}"))?;
            endpoint
                .connect()
                .await
                .with_context(|| format!("connect to {uri}"))?
        }
    };
    Ok((channel, interceptor))
}

pub fn profile_store() -> anyhow::Result<osdl_auth::ProfileStore> {
    let paths = Paths::discover().map_err(anyhow::Error::msg)?;
    osdl_auth::ProfileStore::open(paths.state_dir.join("paired-clients"))
}
pub async fn connect(resolved: &Resolved, opts: &ClientOpts) -> anyhow::Result<Client> {
    let (channel, interceptor) = transport(resolved, opts).await?;
    Ok(OsdlClient::with_interceptor(channel, interceptor))
}

pub async fn connect_simulation(
    resolved: &Resolved,
    opts: &ClientOpts,
) -> anyhow::Result<SimulationClient> {
    let (channel, interceptor) = transport(resolved, opts).await?;
    Ok(RawSimulationClient::with_interceptor(channel, interceptor))
}
pub async fn local_admin(instance: Option<String>) -> anyhow::Result<(Channel, AuthInterceptor)> {
    let paths = Paths::discover().map_err(anyhow::Error::msg)?;
    let opts = ClientOpts {
        instance,
        ..Default::default()
    };
    let resolved = resolve(&opts, &paths)?;
    transport(&resolved, &opts).await
}

#[cfg(test)]
mod active_cli_tests {
    use super::*;
    use serde_json::json;

    fn write_private_active_cli(data_dir: &Path, payload: &[u8]) {
        let active_path = data_dir.join(ACTIVE_CLI_FILE);
        std::fs::write(&active_path, payload).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&active_path, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
    }

    fn isolated_paths(root: &Path) -> Paths {
        let state_dir = root.join("state");
        let config_dir = root.join("config");
        let cache_dir = root.join("cache");
        std::fs::create_dir_all(&state_dir).unwrap();
        std::fs::create_dir_all(&config_dir).unwrap();
        std::fs::create_dir_all(&cache_dir).unwrap();
        Paths {
            state_dir,
            config_dir,
            cache_dir,
            runtime_dir: root.join("runtime"),
        }
    }

    #[test]
    fn discovers_active_cli_json_endpoint_and_auth_token() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(&data_dir).unwrap();
        write_private_active_cli(
            &data_dir,
            &serde_json::to_vec(&json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123",
                "auth": "bearer",
                "auth_token": "secret-token-123",
                "instance": "liyanlabs-desktop",
                "profile_id": "11111111-1111-1111-1111-111111111111"
            }))
            .unwrap(),
        );
        let opts = ClientOpts {
            plugin_data_dir: Some(data_dir),
            ..Default::default()
        };
        let paths = isolated_paths(temp_dir.path());
        let resolved = resolve(&opts, &paths).unwrap();
        match resolved {
            Resolved::PluginActive(active) => {
                assert_eq!(active.tcp.unwrap().to_string(), "http://127.0.0.1:50123/");
                assert_eq!(active.auth.as_deref(), Some("bearer"));
                assert_eq!(active.auth_token.as_deref(), Some("secret-token-123"));
                assert_eq!(active.instance.as_deref(), Some("liyanlabs-desktop"));
            }
            other => panic!("expected PluginActive, got {other:?}"),
        }
    }

    #[test]
    fn explicit_endpoint_and_connection_override_active_cli_json() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(&data_dir).unwrap();
        write_private_active_cli(
            &data_dir,
            &serde_json::to_vec(&json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123",
                "auth_token": "discovered-token"
            }))
            .unwrap(),
        );
        let paths = isolated_paths(temp_dir.path());

        let endpoint_opts = ClientOpts {
            endpoint: Some("http://127.0.0.1:59999".into()),
            plugin_data_dir: Some(data_dir.clone()),
            ..Default::default()
        };
        match resolve(&endpoint_opts, &paths).unwrap() {
            Resolved::Tcp(uri) => assert_eq!(uri.to_string(), "http://127.0.0.1:59999/"),
            other => panic!("expected Tcp override from endpoint, got {other:?}"),
        }

        let connection_opts = ClientOpts {
            connection: Some("lab-profile".into()),
            plugin_data_dir: Some(data_dir),
            ..Default::default()
        };
        match resolve(&connection_opts, &paths).unwrap() {
            Resolved::Profile(name) => assert_eq!(name, "lab-profile"),
            other => panic!("expected Profile override, got {other:?}"),
        }
    }

    #[test]
    fn missing_or_corrupt_active_cli_falls_back_cleanly() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(&data_dir).unwrap();
        let paths = isolated_paths(temp_dir.path());
        let opts = ClientOpts {
            plugin_data_dir: Some(data_dir.clone()),
            ..Default::default()
        };

        let missing_fallback =
            resolve_with_default_tcp(&opts, &paths, DEFAULT_SIM_ENDPOINT).unwrap();
        match missing_fallback {
            Resolved::Tcp(uri) => assert_eq!(uri.to_string(), "http://127.0.0.1:50051/"),
            other => panic!("expected fallback Tcp when missing, got {other:?}"),
        }

        write_private_active_cli(&data_dir, b"{not valid json");
        let corrupt_fallback =
            resolve_with_default_tcp(&opts, &paths, DEFAULT_SIM_ENDPOINT).unwrap();
        match corrupt_fallback {
            Resolved::Tcp(uri) => assert_eq!(uri.to_string(), "http://127.0.0.1:50051/"),
            other => panic!("expected fallback Tcp when corrupt, got {other:?}"),
        }

        write_private_active_cli(
            &data_dir,
            &serde_json::to_vec(&json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "ftp://invalid-scheme.local:21",
                "auth_token": "ok"
            }))
            .unwrap(),
        );
        let bad_scheme_fallback =
            resolve_with_default_tcp(&opts, &paths, DEFAULT_SIM_ENDPOINT).unwrap();
        match bad_scheme_fallback {
            Resolved::Tcp(uri) => assert_eq!(uri.to_string(), "http://127.0.0.1:50051/"),
            other => panic!("expected fallback Tcp on invalid scheme, got {other:?}"),
        }

        write_private_active_cli(
            &data_dir,
            &serde_json::to_vec(&json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123",
                "auth_token": "bad\ntoken"
            }))
            .unwrap(),
        );
        assert!(discover_active_cli(&data_dir).is_none());
    }

    #[test]
    fn rejects_missing_schema_wrong_schema_and_unknown_fields() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(&data_dir).unwrap();

        write_private_active_cli(
            &data_dir,
            &serde_json::to_vec(&json!({
                "endpoint": "http://127.0.0.1:50123",
                "auth_token": "secret"
            }))
            .unwrap(),
        );
        assert!(discover_active_cli(&data_dir).is_none());

        write_private_active_cli(
            &data_dir,
            &serde_json::to_vec(&json!({
                "schema": "liyanlabs.opensdl.active-cli/999",
                "endpoint": "http://127.0.0.1:50123"
            }))
            .unwrap(),
        );
        assert!(discover_active_cli(&data_dir).is_none());

        for legacy_payload in [
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "addr": "http://127.0.0.1:50123"
            }),
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "uds": "/run/osdl/lab.sock"
            }),
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123",
                "token": "secret"
            }),
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123",
                "extra_field": true
            }),
        ] {
            write_private_active_cli(&data_dir, &serde_json::to_vec(&legacy_payload).unwrap());
            assert!(discover_active_cli(&data_dir).is_none());
        }
    }

    #[test]
    fn rejects_relative_and_control_char_uds_paths() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(&data_dir).unwrap();

        for bad_payload in [
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "socket_path": "relative/lab.sock"
            }),
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "socket_path": "relative/lab.sock",
                "endpoint": "http://127.0.0.1:50123"
            }),
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "unix:relative/lab.sock"
            }),
            json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "socket_path": "/run/osdl/bad\n.sock"
            }),
        ] {
            write_private_active_cli(&data_dir, &serde_json::to_vec(&bad_payload).unwrap());
            assert!(discover_active_cli(&data_dir).is_none());
        }
    }

    #[test]
    fn rejects_symlinked_data_directory() {
        let temp_dir = tempfile::tempdir().unwrap();
        let real_dir = temp_dir.path().join("real-data");
        std::fs::create_dir_all(&real_dir).unwrap();
        write_private_active_cli(
            &real_dir,
            &serde_json::to_vec(&json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123"
            }))
            .unwrap(),
        );
        let symlink_dir = temp_dir.path().join("linked-data");
        #[cfg(unix)]
        let symlink_created = std::os::unix::fs::symlink(&real_dir, &symlink_dir).is_ok();
        #[cfg(windows)]
        let symlink_created = std::os::windows::fs::symlink_dir(&real_dir, &symlink_dir).is_ok();
        if symlink_created {
            assert!(discover_active_cli(&symlink_dir).is_none());
        }
    }

    #[test]
    fn rejects_symlink_active_cli_file() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(&data_dir).unwrap();
        let outside_target = temp_dir.path().join("outside-secret.json");
        std::fs::write(
            &outside_target,
            serde_json::to_vec(&json!({
                "schema": ACTIVE_CLI_SCHEMA,
                "endpoint": "http://127.0.0.1:50123",
                "auth_token": "stolen-token"
            }))
            .unwrap(),
        )
        .unwrap();
        let link_path = data_dir.join(ACTIVE_CLI_FILE);
        #[cfg(unix)]
        let symlink_created = std::os::unix::fs::symlink(&outside_target, &link_path).is_ok();
        #[cfg(windows)]
        let symlink_created =
            std::os::windows::fs::symlink_file(&outside_target, &link_path).is_ok();
        if symlink_created {
            assert!(discover_active_cli(&data_dir).is_none());
            let paths = isolated_paths(temp_dir.path());
            let opts = ClientOpts {
                plugin_data_dir: Some(data_dir),
                ..Default::default()
            };
            let fallback = resolve_with_default_tcp(&opts, &paths, DEFAULT_SIM_ENDPOINT).unwrap();
            match fallback {
                Resolved::Tcp(uri) => assert_eq!(uri.to_string(), "http://127.0.0.1:50051/"),
                other => panic!("expected fallback Tcp on symlink, got {other:?}"),
            }
        }
    }

    #[test]
    fn rejects_directory_named_active_cli_json() {
        let temp_dir = tempfile::tempdir().unwrap();
        let data_dir = temp_dir.path().join("plugin-data");
        std::fs::create_dir_all(data_dir.join(ACTIVE_CLI_FILE)).unwrap();
        assert!(discover_active_cli(&data_dir).is_none());
    }
}
