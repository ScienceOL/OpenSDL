use std::io::Read;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use tokio::io::BufReader;
use tokio_util::sync::CancellationToken;

use opensdl_provider::handlers::OpenSdlDispatcher;
use opensdl_provider::process::resolve_lab_binary;
use opensdl_provider::rpc::serve_duplex;
use opensdl_provider::{ProviderBootstrap, ProviderContext, MAX_BOOTSTRAP_BYTES};

#[tokio::main]
async fn main() -> Result<()> {
    env_logger::Builder::from_default_env()
        .target(env_logger::Target::Stderr)
        .init();

    let bootstrap = read_bootstrap_from_env()?;
    let (data_dir, owner_user_id, deployment_channel) = resolve_startup_settings(bootstrap)?;
    let lab_binary = resolve_lab_binary(None).ok();
    let context = ProviderContext::new(data_dir, lab_binary, owner_user_id, deployment_channel)
        .await
        .context("failed to initialize OpenSDL provider context")?;

    let shutdown = CancellationToken::new();
    spawn_signal_watcher(shutdown.clone());

    let dispatcher = Arc::new(OpenSdlDispatcher::new(context.clone()));
    let stdin_reader = BufReader::new(tokio::io::stdin());
    let stdout_writer = tokio::io::stdout();
    let serve_result = serve_duplex(stdin_reader, stdout_writer, dispatcher, shutdown).await;
    context.shutdown().await;
    serve_result.map_err(|err| anyhow::anyhow!("stdio JSON-RPC loop failed: {err}"))
}

fn read_bootstrap_from_env() -> Result<Option<ProviderBootstrap>> {
    let Ok(locator) = std::env::var("LIYANLABS_PROVIDER_BOOTSTRAP_FD") else {
        return Ok(None);
    };
    let trimmed = locator.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let mut pipe = open_bootstrap_pipe(trimmed)?;
    let mut raw_bytes = Vec::new();
    pipe.by_ref()
        .take((MAX_BOOTSTRAP_BYTES as u64) + 1)
        .read_to_end(&mut raw_bytes)
        .context("failed to read provider bootstrap payload")?;
    let decoded = ProviderBootstrap::decode_opensdl(&raw_bytes);
    raw_bytes.fill(0);
    let bootstrap =
        decoded.map_err(|err| anyhow::anyhow!("invalid provider bootstrap payload: {err}"))?;
    Ok(Some(bootstrap))
}

#[cfg(windows)]
fn open_bootstrap_pipe(locator: &str) -> Result<std::fs::File> {
    use std::os::windows::io::FromRawHandle;
    let raw_value: usize = locator
        .parse()
        .context("invalid Windows bootstrap handle locator")?;
    if raw_value == 0 {
        bail!("bootstrap handle locator cannot be zero");
    }
    Ok(unsafe { std::fs::File::from_raw_handle(raw_value as *mut std::ffi::c_void) })
}

#[cfg(unix)]
fn open_bootstrap_pipe(locator: &str) -> Result<std::fs::File> {
    use std::os::fd::{FromRawFd, RawFd};
    let raw_fd: RawFd = locator
        .parse()
        .context("invalid Unix bootstrap file descriptor locator")?;
    if raw_fd < 3 {
        bail!("bootstrap file descriptor must be >= 3");
    }
    Ok(unsafe { std::fs::File::from_raw_fd(raw_fd) })
}

fn resolve_startup_settings(
    bootstrap: Option<ProviderBootstrap>,
) -> Result<(PathBuf, Option<String>, Option<String>)> {
    let env_data_dir = std::env::var_os("LIYANLABS_PLUGIN_DATA_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    let env_channel = std::env::var("LIYANLABS_DEPLOYMENT_CHANNEL")
        .ok()
        .filter(|value| !value.trim().is_empty());
    if let Some(parsed) = bootstrap {
        parsed
            .validate()
            .map_err(|err| anyhow::anyhow!("invalid provider bootstrap: {err}"))?;
        let data_dir = PathBuf::from(parsed.local_data_directory);
        let owner = (!parsed.binding.owner.trim().is_empty()).then_some(parsed.binding.owner);
        let channel = parsed.deployment_channel.or(env_channel);
        return Ok((data_dir, owner, channel));
    }
    let Some(data_dir) = env_data_dir else {
        bail!(
            "absolute local data directory is required via bootstrap or LIYANLABS_PLUGIN_DATA_DIR"
        );
    };
    if !data_dir.is_absolute() {
        bail!("LIYANLABS_PLUGIN_DATA_DIR must be an absolute path");
    }
    Ok((data_dir, None, env_channel))
}

fn spawn_signal_watcher(shutdown: CancellationToken) {
    tokio::spawn(async move {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{signal, SignalKind};
            let mut sigterm = signal(SignalKind::terminate()).ok();
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = async {
                    if let Some(ref mut stream) = sigterm {
                        let _ = stream.recv().await;
                    } else {
                        std::future::pending::<()>().await;
                    }
                } => {}
            }
            shutdown.cancel();
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
            shutdown.cancel();
        }
    });
}
