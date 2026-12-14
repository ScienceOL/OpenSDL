mod events;
mod identity;
mod inventory;
mod wait;

use std::{
    net::{IpAddr, SocketAddr, UdpSocket},
    pin::Pin,
    sync::Arc,
};

use futures_util::{Stream, StreamExt};
use osdl_proto::{
    cluster::v1::{
        control_plane_server::ControlPlane, CommandRequest, DeviceRequest, MediaRequest,
        SnapshotRequest,
    },
    v1::{self as pb, osdl_server::Osdl},
};
use osdl_server::{convert::now_ts, SERVER_VERSION};
use tokio::sync::Semaphore;
use tonic::{Code, Request, Response, Status};

use crate::{control::Control, directory::PAGE_SIZE};

const EVENT_SUBSCRIPTION_LIMIT: usize = 8;
const FANOUT_REQUEST_LIMIT: usize = 8;

type RpcStream<T> = Pin<Box<dyn Stream<Item = Result<T, Status>> + Send + 'static>>;

#[derive(Clone)]
pub struct Gateway {
    control: Arc<Control>,
    instance: Arc<str>,
    control_plane_ips: Arc<[IpAddr]>,
    started_at: prost_types::Timestamp,
    event_dials: Arc<Semaphore>,
    event_subscriptions: Arc<Semaphore>,
    fanout_requests: Arc<Semaphore>,
}

impl Gateway {
    pub fn new(
        control: Control,
        instance: String,
        control_plane_ips: impl IntoIterator<Item = IpAddr>,
    ) -> Self {
        Self {
            control: Arc::new(control),
            instance: instance.into(),
            control_plane_ips: collect_control_plane_ips(control_plane_ips).into(),
            started_at: now_ts(),
            event_dials: Arc::new(Semaphore::new(PAGE_SIZE)),
            event_subscriptions: Arc::new(Semaphore::new(EVENT_SUBSCRIPTION_LIMIT)),
            fanout_requests: Arc::new(Semaphore::new(FANOUT_REQUEST_LIMIT)),
        }
    }

    pub(super) fn control_plane_matcher(&self) -> ControlPlaneMatcher<'_> {
        ControlPlaneMatcher::new(&self.control_plane_ips)
    }

    fn fanout_permit(&self) -> Result<tokio::sync::SemaphorePermit<'_>, Status> {
        self.fanout_requests
            .try_acquire()
            .map_err(|_| Status::resource_exhausted("cluster fan-out requests are busy"))
    }
}

#[tonic::async_trait]
impl Osdl for Gateway {
    type StreamEventsStream = RpcStream<pb::Event>;
    type PublishMediaStream = RpcStream<pb::PublishMediaStatus>;

    async fn prepare_scene(
        &self,
        _: Request<pb::PrepareSceneRequest>,
    ) -> Result<Response<pb::PrepareSceneResponse>, Status> {
        Err(Status::failed_precondition(
            "scene requires the owning laboratory endpoint",
        ))
    }

    async fn apply_scene(
        &self,
        _: Request<pb::ApplySceneRequest>,
    ) -> Result<Response<pb::ApplySceneResponse>, Status> {
        Err(Status::failed_precondition(
            "scene requires the owning laboratory endpoint",
        ))
    }

    async fn status(
        &self,
        _: Request<pb::StatusRequest>,
    ) -> Result<Response<pb::StatusResponse>, Status> {
        self.control.directory.ready().await?;
        Ok(Response::new(pb::StatusResponse {
            version: SERVER_VERSION.into(),
            instance: self.instance.to_string(),
            pid: std::process::id(),
            started_at: Some(self.started_at),
            engine: Some(pb::EngineStatus {
                state: pb::engine_status::State::Connected as i32,
                // Status checks directory readiness. Counts describe no local engine.
                broker: "cluster".into(),
                ..Default::default()
            }),
            ..Default::default()
        }))
    }

    async fn update_lab_profile(
        &self,
        _: Request<pb::UpdateLabProfileRequest>,
    ) -> Result<Response<pb::LabProfile>, Status> {
        Err(Status::failed_precondition(
            "the cluster gateway does not own a laboratory profile",
        ))
    }

    async fn list_nodes(
        &self,
        _: Request<pb::ListNodesRequest>,
    ) -> Result<Response<pb::ListNodesResponse>, Status> {
        Ok(Response::new(pb::ListNodesResponse {
            nodes: self.nodes().await?,
        }))
    }

    async fn list_devices(
        &self,
        req: Request<pb::ListDevicesRequest>,
    ) -> Result<Response<pb::ListDevicesResponse>, Status> {
        Ok(Response::new(self.devices(req.into_inner()).await?))
    }

    async fn get_device(
        &self,
        req: Request<pb::GetDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        let req = req.into_inner();
        let (worker, local_id) = identity::split(&req.device_id)?;
        let mut device = self
            .control
            .get_device(Request::new(DeviceRequest {
                worker: worker.to_string(),
                device_id: local_id.into(),
            }))
            .await
            .map_err(|err| safe_error(err, "device lookup failed"))?
            .into_inner();
        identity::device(&worker, &mut device);
        Ok(Response::new(device))
    }

    async fn wait_for_device(
        &self,
        req: Request<pb::WaitForDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        Ok(Response::new(self.wait(req.into_inner()).await?))
    }

    async fn send_command(
        &self,
        req: Request<pb::SendCommandRequest>,
    ) -> Result<Response<pb::CommandResult>, Status> {
        let mut command = req.into_inner();
        let (worker, local_id) = identity::split(&command.device_id)?;
        command.device_id = local_id.into();
        let mut result = self
            .control
            .send_command(Request::new(CommandRequest {
                worker: worker.to_string(),
                command: Some(command),
            }))
            .await
            .map_err(command_error)?
            .into_inner();
        identity::command_result(&worker, &mut result);
        Ok(Response::new(result))
    }

    async fn stream_events(
        &self,
        req: Request<pb::StreamEventsRequest>,
    ) -> Result<Response<Self::StreamEventsStream>, Status> {
        Ok(Response::new(self.events(req.into_inner()).await?))
    }

    async fn publish_media(
        &self,
        req: Request<pb::PublishMediaRequest>,
    ) -> Result<Response<Self::PublishMediaStream>, Status> {
        let mut media = req.into_inner();
        let (worker, local_id) = identity::split(&media.source_id)?;
        media.source_id = local_id.into();
        let stream = self
            .control
            .publish_media(Request::new(MediaRequest {
                worker: worker.to_string(),
                media: Some(media),
            }))
            .await
            .map_err(|err| safe_error(err, "worker media publisher unavailable"))?
            .into_inner()
            .map(|item| item.map_err(|err| safe_error(err, "worker media publisher stopped")));
        Ok(Response::new(Box::pin(stream)))
    }

    async fn read_snapshot(
        &self,
        req: Request<pb::ReadSnapshotRequest>,
    ) -> Result<Response<pb::ReadSnapshotResponse>, Status> {
        let req = req.into_inner();
        let (worker, local_path) = identity::split(&req.path)?;
        let path = identity::snapshot_path(local_path)?.into();
        self.control
            .read_snapshot(Request::new(SnapshotRequest {
                worker: worker.to_string(),
                snapshot: Some(pb::ReadSnapshotRequest { path }),
            }))
            .await
            .map_err(|err| safe_error(err, "worker snapshot unavailable"))
    }

    async fn shutdown(
        &self,
        _: Request<pb::ShutdownRequest>,
    ) -> Result<Response<pb::ShutdownResponse>, Status> {
        Err(Status::permission_denied(
            "gateway shutdown requires local administration",
        ))
    }
}

fn safe_error(error: Status, message: &'static str) -> Status {
    // Worker status details may contain local transport addresses or filenames.
    Status::new(error.code(), message)
}

fn command_error(error: Status) -> Status {
    match error.code() {
        Code::InvalidArgument | Code::NotFound | Code::PermissionDenied | Code::Unauthenticated => {
            safe_error(error, "command rejected")
        }
        Code::Unavailable => safe_error(error, "cluster route unavailable before dispatch"),
        // Worker I/O or acknowledgement failure doesn't establish that the
        // instrument did not begin the action.
        _ => Status::unknown(
            "command outcome unknown. Check the instrument state before resubmitting",
        ),
    }
}

fn canonical_ip(address: IpAddr) -> IpAddr {
    match address {
        IpAddr::V4(ipv4) => IpAddr::V4(ipv4),
        IpAddr::V6(ipv6) => ipv6
            .to_ipv4_mapped()
            .map(IpAddr::V4)
            .unwrap_or(IpAddr::V6(ipv6)),
    }
}

fn collect_control_plane_ips(addresses: impl IntoIterator<Item = IpAddr>) -> Vec<IpAddr> {
    let mut unique = Vec::new();
    for address in addresses {
        let normalized = canonical_ip(address);
        if normalized.is_unspecified() || unique.contains(&normalized) {
            continue;
        }
        unique.push(normalized);
    }
    unique
}

fn is_control_plane_ip(
    worker_ip: IpAddr,
    control_plane_ips: &[IpAddr],
    local_probe: impl FnOnce(IpAddr) -> bool,
) -> bool {
    let normalized = canonical_ip(worker_ip);
    if normalized.is_unspecified() {
        return false;
    }
    if normalized.is_loopback() {
        return true;
    }
    if control_plane_ips.contains(&normalized) {
        return true;
    }
    local_probe(normalized)
}

pub(super) struct ControlPlaneMatcher<'a> {
    control_plane_ips: &'a [IpAddr],
    ipv4_nonlocal_bind: Option<bool>,
    ipv6_nonlocal_bind: Option<bool>,
}

impl<'a> ControlPlaneMatcher<'a> {
    fn new(control_plane_ips: &'a [IpAddr]) -> Self {
        Self {
            control_plane_ips,
            ipv4_nonlocal_bind: None,
            ipv6_nonlocal_bind: None,
        }
    }

    pub(super) fn matches(&mut self, worker_ip: IpAddr) -> bool {
        is_control_plane_ip(worker_ip, self.control_plane_ips, |address| {
            let blocked = match address {
                IpAddr::V4(_) => *self
                    .ipv4_nonlocal_bind
                    .get_or_insert_with(|| nonlocal_bind_enabled(address)),
                IpAddr::V6(_) => *self
                    .ipv6_nonlocal_bind
                    .get_or_insert_with(|| nonlocal_bind_enabled(address)),
            };
            !blocked && UdpSocket::bind(SocketAddr::new(address, 0)).is_ok()
        })
    }
}

#[cfg(any(target_os = "linux", test))]
fn parse_nonlocal_bind_sysctl(result: std::io::Result<String>) -> bool {
    match result {
        Ok(value) => value.trim() != "0",
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => true,
    }
}

#[cfg(target_os = "linux")]
fn nonlocal_bind_enabled(address: IpAddr) -> bool {
    let sysctl_path = match address {
        IpAddr::V4(_) => "/proc/sys/net/ipv4/ip_nonlocal_bind",
        IpAddr::V6(_) => "/proc/sys/net/ipv6/ip_nonlocal_bind",
    };
    parse_nonlocal_bind_sysctl(std::fs::read_to_string(sysctl_path))
}

#[cfg(not(target_os = "linux"))]
fn nonlocal_bind_enabled(_address: IpAddr) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn command_errors_do_not_claim_that_a_dispatched_action_failed() {
        let transport = command_error(Status::failed_precondition("private transport address"));
        assert_eq!(transport.code(), Code::Unknown);
        assert!(!transport.message().contains("private"));
        let before_dispatch = command_error(Status::unavailable("worker directory down"));
        assert_eq!(before_dispatch.code(), Code::Unavailable);
        let rejected = command_error(Status::not_found("worker missing"));
        assert_eq!(rejected.code(), Code::NotFound);
    }

    #[test]
    fn control_plane_ip_matches_loopback_bound_and_mapped_addresses() {
        let bound = collect_control_plane_ips([
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            IpAddr::V4(Ipv4Addr::new(100, 64, 0, 10)),
            IpAddr::V6(Ipv4Addr::new(100, 64, 0, 10).to_ipv6_mapped()),
        ]);
        assert_eq!(bound, vec![IpAddr::V4(Ipv4Addr::new(100, 64, 0, 10))]);

        assert!(is_control_plane_ip(
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            &bound,
            |_| panic!("loopback must not invoke local probe"),
        ));
        assert!(is_control_plane_ip(
            IpAddr::V6(Ipv6Addr::LOCALHOST),
            &bound,
            |_| panic!("loopback must not invoke local probe"),
        ));
        assert!(is_control_plane_ip(
            IpAddr::V4(Ipv4Addr::new(100, 64, 0, 10)),
            &bound,
            |_| panic!("bound IP must not invoke local probe"),
        ));
        assert!(is_control_plane_ip(
            IpAddr::V6(Ipv4Addr::new(100, 64, 0, 10).to_ipv6_mapped()),
            &bound,
            |_| panic!("mapped bound IP must not invoke local probe"),
        ));
        assert!(!is_control_plane_ip(
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            &bound,
            |_| panic!("unspecified IP must not invoke local probe"),
        ));
        assert!(!is_control_plane_ip(
            IpAddr::V6(Ipv6Addr::UNSPECIFIED),
            &bound,
            |_| panic!("unspecified IP must not invoke local probe"),
        ));
    }

    #[test]
    fn control_plane_ip_delegates_unknown_addresses_to_local_probe() {
        let bound = collect_control_plane_ips([IpAddr::V4(Ipv4Addr::new(100, 64, 0, 10))]);
        let second_nic = IpAddr::V4(Ipv4Addr::new(192, 168, 10, 10));
        let remote_worker = IpAddr::V4(Ipv4Addr::new(100, 64, 0, 22));
        assert!(is_control_plane_ip(second_nic, &bound, |ip| ip == second_nic));
        assert!(!is_control_plane_ip(remote_worker, &bound, |_| false));
    }

    #[test]
    fn nonlocal_bind_sysctl_fails_closed_on_unreadable_or_nonzero_values() {
        assert!(!parse_nonlocal_bind_sysctl(Ok("0\n".into())));
        assert!(!parse_nonlocal_bind_sysctl(Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "missing",
        ))));
        assert!(parse_nonlocal_bind_sysctl(Ok("1\n".into())));
        assert!(parse_nonlocal_bind_sysctl(Ok("".into())));
        assert!(parse_nonlocal_bind_sysctl(Err(std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "denied",
        ))));
    }
}
