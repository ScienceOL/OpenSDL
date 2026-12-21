//! Endpoint resolution + tonic Channel construction.
//!
//! Resolution order matches the user-facing answer:
//!   1. `--endpoint` flag (explicit, no auto-discovery).
//!   2. `OSDL_ENDPOINT` env var (same as flag).
//!   3. `--instance NAME` / `OSDL_INSTANCE` (look up that name in the lockfile dir).
//!   4. Auto-discovery: scan the lockfile dir; if exactly one live instance,
//!      connect to it; if zero, error with a hint; if multiple, list them
//!      and require disambiguation.

#[cfg(unix)]
use std::path::PathBuf;

use anyhow::{anyhow, Context};
use osdl_proto::v1::osdl_client::OsdlClient;
use osdl_proto::v1::simulation_client::SimulationClient as RawSimulationClient;
use osdl_server::{lockfile, paths::Paths};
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
        Resolved::Uds(path) => {
            let path_for_err = path.clone();
            let path_for_connector = path.clone();
            // The `http://[::]` URI is a placeholder — tonic requires *some*
            // authority, but the connector below ignores it.
            let endpoint = Endpoint::try_from("http://[::]")?;
            endpoint
                .connect_with_connector(tower::service_fn(move |_| {
                    let path = path_for_connector.clone();
                    async move {
                        let stream = tokio::net::UnixStream::connect(&path).await?;
                        Ok::<_, std::io::Error>(hyper_util::rt::TokioIo::new(stream))
                    }
                }))
                .await
                .with_context(|| format!("connect to UDS {}", path_for_err.display()))?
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
