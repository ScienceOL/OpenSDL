use std::{future::Future, path::Path, pin::Pin, str::FromStr, sync::Arc};

use osdl_proto::v1::{self as pb, osdl_server::Osdl};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio_stream::{wrappers::TcpListenerStream, Stream, StreamExt};
use tonic::{Request, Response, Status};

use crate::{
    account::AccountAuth,
    auth::ListenerAuth,
    authorization::{
        info::AuthenticationService,
        stream::{expires, guard_stream},
        Authorizer, Permission,
    },
    media_publish::parse_target,
    simulation_plane::{wait_for_true, SimulationService},
    ServeError,
};

type RpcStream<T> = Pin<Box<dyn Stream<Item = Result<T, Status>> + Send>>;

/// Exact RTMPS relay origin authorized by the control plane operator.
pub struct MediaRelay {
    origin: url::Url,
}

impl FromStr for MediaRelay {
    type Err = Status;

    fn from_str(value: &str) -> Result<Self, Status> {
        let origin = parse_target(value)?;
        if !matches!(origin.path(), "" | "/") || origin.query().is_some() || origin.port().is_none()
        {
            return Err(Status::invalid_argument(
                "media relay must be an RTMPS origin with a port",
            ));
        }
        Ok(Self { origin })
    }
}

impl MediaRelay {
    fn authorize(&self, value: &str) -> Result<(), Status> {
        let target = parse_target(value)?;
        if target.port() != self.origin.port()
            || !target
                .host_str()
                .zip(self.origin.host_str())
                .is_some_and(|(host, origin)| host.eq_ignore_ascii_case(origin))
        {
            return Err(Status::permission_denied(
                "media relay destination is not authorized",
            ));
        }
        Ok(())
    }
}

/// Serve an OpenSDL API with the same account scope and stream leases as a local engine.
pub async fn serve_account_endpoint(
    listener: TcpListener,
    account: AccountAuth,
    operations: impl Osdl,
    media_relay: Option<MediaRelay>,
    profile_dir: &Path,
) -> Result<(), ServeError> {
    serve_account_endpoint_with_shutdown(
        listener,
        account,
        operations,
        media_relay,
        profile_dir,
        std::future::pending(),
    )
    .await
}

pub async fn serve_account_endpoint_with_shutdown(
    listener: TcpListener,
    account: AccountAuth,
    operations: impl Osdl,
    media_relay: Option<MediaRelay>,
    profile_dir: &Path,
    shutdown_signal: impl Future<Output = ()> + Send,
) -> Result<(), ServeError> {
    let instance = account.verifier.binding().instance.clone();
    let default_hub_origin = crate::simulation_plane::default_hub_origin_for_channel(
        &account.verifier.binding().channel,
    );
    let policy = ListenerAuth::Account(account.clone());
    policy
        .validate_listener(&instance, Some(listener.local_addr()?))
        .map_err(ServeError::Auth)?;
    let profile = crate::lab_profile::Store::open(profile_dir, &instance, Some(&instance))
        .map_err(ServeError::LabProfile)?;
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let shutdown = Arc::new(shutdown_tx);
    let simulation = Arc::new(
        crate::simulation_plane::SimulationPlane::open(
            profile_dir,
            &instance,
            default_hub_origin,
            shutdown.clone(),
        )
        .map_err(ServeError::SimulationPlane)?,
    );
    let authorizer = Authorizer::Account(account);
    let simulation_service = SimulationService::new(simulation.clone(), authorizer.clone());
    let api = AccountApi {
        upstream: operations,
        authorizer,
        instance: instance.clone(),
        media_relay,
        profile: Arc::new(profile),
        simulation: simulation.clone(),
        shutdown: shutdown_rx,
    };
    let signal_shutdown = shutdown.clone();
    let graceful_signal = async move {
        shutdown_signal.await;
        signal_shutdown.send_replace(true);
    };
    let result = tonic::transport::Server::builder()
        .add_service(
            pb::authentication_server::AuthenticationServer::new(AuthenticationService {
                policy,
                instance,
            })
            .max_decoding_message_size(1024),
        )
        .add_service(
            pb::osdl_server::OsdlServer::new(api).max_encoding_message_size(4 * 1024 * 1024),
        )
        .add_service(pb::simulation_server::SimulationServer::new(
            simulation_service,
        ))
        .serve_with_incoming_shutdown(TcpListenerStream::new(listener), graceful_signal)
        .await;
    shutdown.send_replace(true);
    simulation.shutdown().await;
    result?;
    Ok(())
}

fn close_on_shutdown<V: Send + 'static>(
    mut stream: RpcStream<V>,
    mut shutdown: watch::Receiver<bool>,
) -> RpcStream<V> {
    Box::pin(async_stream::stream! {
        let stopped = wait_for_true(&mut shutdown);
        tokio::pin!(stopped);
        loop {
            tokio::select! {
                biased;
                _ = &mut stopped => break,
                item = stream.next() => match item {
                    Some(value) => yield value,
                    None => break,
                }
            }
        }
    })
}

struct AccountApi<T> {
    upstream: T,
    authorizer: Authorizer,
    instance: String,
    media_relay: Option<MediaRelay>,
    profile: Arc<crate::lab_profile::Store>,
    simulation: Arc<crate::simulation_plane::SimulationPlane>,
    shutdown: watch::Receiver<bool>,
}

impl<T> AccountApi<T> {
    fn request<B>(
        &self,
        request: Request<B>,
        permission: Permission,
    ) -> Result<Request<B>, Status> {
        self.authorizer.authorize(&request, permission)?;
        // The next hop is authorized by the control plane. It never receives the account token.
        Ok(Request::new(request.into_inner()))
    }

    async fn leased<B, V, S, F>(
        &self,
        request: Request<B>,
        open: impl FnOnce(Request<B>) -> F + Send,
    ) -> Result<Response<RpcStream<V>>, Status>
    where
        B: Send,
        F: Future<Output = Result<Response<S>, Status>> + Send,
        S: Stream<Item = Result<V, Status>> + Send + 'static,
        V: Send + 'static,
    {
        let lease = self.authorizer.authorize(&request, Permission::Read)?;
        let mut shutdown = self.shutdown.clone();
        let stream_shutdown = self.shutdown.clone();
        tokio::select! {
            biased;
            _ = wait_for_true(&mut shutdown) => Err(Status::unavailable("server shutting down")),
            status = expires(lease.as_ref()) => Err(status),
            result = open(Request::new(request.into_inner())) => {
                Ok(result?.map(|stream| {
                    guard_stream(close_on_shutdown(Box::pin(stream), stream_shutdown), lease)
                }))
            }
        }
    }
}

#[tonic::async_trait]
impl<T: Osdl> Osdl for AccountApi<T> {
    type StreamEventsStream = RpcStream<pb::Event>;
    type PublishMediaStream = RpcStream<pb::PublishMediaStatus>;

    async fn status(
        &self,
        r: Request<pb::StatusRequest>,
    ) -> Result<Response<pb::StatusResponse>, Status> {
        let (_lease, writable) = self.authorizer.authorize_lab_profile_read(&r)?;
        let mut response = self.upstream.status(Request::new(r.into_inner())).await?;
        let mut profile = self.profile.snapshot(writable);
        profile.members = self.authorizer.lab_members();
        let inner = response.get_mut();
        inner.laboratory = Some(profile);
        inner.capabilities = Some(pb::LabCapabilities {
            has_physical: true,
            has_simulation: true,
        });
        inner.simulation = Some(self.simulation.status());
        Ok(response)
    }

    async fn update_lab_profile(
        &self,
        r: Request<pb::UpdateLabProfileRequest>,
    ) -> Result<Response<pb::LabProfile>, Status> {
        let lease = self.authorizer.authorize_lab_profile_update(&r)?;
        let (mut profile, _lease) = self.profile.clone().update(r.into_inner(), lease).await?;
        profile.members = self.authorizer.lab_members();
        Ok(Response::new(profile))
    }

    async fn list_nodes(
        &self,
        r: Request<pb::ListNodesRequest>,
    ) -> Result<Response<pb::ListNodesResponse>, Status> {
        self.upstream
            .list_nodes(self.request(r, Permission::Read)?)
            .await
    }

    async fn list_devices(
        &self,
        r: Request<pb::ListDevicesRequest>,
    ) -> Result<Response<pb::ListDevicesResponse>, Status> {
        self.upstream
            .list_devices(self.request(r, Permission::Read)?)
            .await
    }

    async fn get_device(
        &self,
        r: Request<pb::GetDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        self.upstream
            .get_device(self.request(r, Permission::Read)?)
            .await
    }

    async fn wait_for_device(
        &self,
        r: Request<pb::WaitForDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        let lease = self.authorizer.authorize(&r, Permission::Read)?;
        let mut shutdown = self.shutdown.clone();
        tokio::select! {
            biased;
            _ = wait_for_true(&mut shutdown) => Err(Status::unavailable("server shutting down")),
            status = expires(lease.as_ref()) => Err(status),
            result = self.upstream.wait_for_device(Request::new(r.into_inner())) => result,
        }
    }

    async fn read_snapshot(
        &self,
        r: Request<pb::ReadSnapshotRequest>,
    ) -> Result<Response<pb::ReadSnapshotResponse>, Status> {
        self.upstream
            .read_snapshot(self.request(r, Permission::Read)?)
            .await
    }

    async fn send_command(
        &self,
        r: Request<pb::SendCommandRequest>,
    ) -> Result<Response<pb::CommandResult>, Status> {
        let authority = self.authorizer.authorize(&r, Permission::Operate)?;
        let mut command = r.into_inner();
        crate::service::assign_command_id(&mut command);
        if let Some(lease) = authority.as_ref() {
            lease.check_current()?;
            lease.audit_account(
                "send_command",
                (
                    &self.instance,
                    &command.command_id,
                    &command.device_id,
                    &command.action,
                ),
            );
        }
        let response = self.upstream.send_command(Request::new(command)).await;
        drop(authority);
        response
    }

    async fn stream_events(
        &self,
        r: Request<pb::StreamEventsRequest>,
    ) -> Result<Response<Self::StreamEventsStream>, Status> {
        self.leased(r, |req| self.upstream.stream_events(req)).await
    }

    async fn publish_media(
        &self,
        r: Request<pb::PublishMediaRequest>,
    ) -> Result<Response<Self::PublishMediaStream>, Status> {
        self.leased(r, |req| async {
            self.media_relay
                .as_ref()
                .ok_or_else(|| Status::failed_precondition("media relay is not configured"))?
                .authorize(&req.get_ref().publish_url)?;
            self.upstream.publish_media(req).await
        })
        .await
    }

    async fn shutdown(
        &self,
        r: Request<pb::ShutdownRequest>,
    ) -> Result<Response<pb::ShutdownResponse>, Status> {
        self.authorizer.authorize(&r, Permission::Shutdown)?;
        Err(Status::permission_denied("local_administrator_required"))
    }
}
