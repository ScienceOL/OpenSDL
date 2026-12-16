use std::time::Duration;

use osdl_proto::v1::{
    self as pb,
    account_membership_administration_client::AccountMembershipAdministrationClient as AdminClient,
    osdl_client::OsdlClient, simulation_client::SimulationClient,
};
use serde_json::{json, Value};
use tokio::io::AsyncReadExt;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio_stream::StreamExt;
use tonic::{
    transport::{Channel, Endpoint},
    Code, Request,
};

use super::{
    rbac_tests::bound_account,
    tests::{authorized, claims, fixture},
    AccountAdminEndpoint, AccountAuth,
};
use crate::{auth::ListenerAuth, ServerIdentity};

const VIEWER_SUBJECT: &str = "hub-search-viewer";

fn test_identity() -> ServerIdentity {
    ServerIdentity {
        instance: "laboratory".into(),
        version: "test".into(),
        pid: 0,
        started_at: crate::convert::now_ts(),
        socket_path: None,
        listen_addr: None,
    }
}

fn viewer_claims() -> Value {
    let mut token_claims = claims();
    token_claims["sub"] = json!(VIEWER_SUBJECT);
    token_claims["scope"] = json!("opensdl:read");
    token_claims
}

async fn connect_local_admin(paths: &crate::Paths) -> (AdminClient<Channel>, Option<String>) {
    #[cfg(unix)]
    {
        let socket = paths.default_socket_path("laboratory");
        let channel = Endpoint::from_static("http://[::]")
            .connect_with_connector(tower::service_fn(move |_| {
                let socket = socket.clone();
                async move {
                    tokio::net::UnixStream::connect(socket)
                        .await
                        .map(hyper_util::rt::TokioIo::new)
                }
            }))
            .await
            .unwrap();
        (AdminClient::new(channel), None)
    }
    #[cfg(windows)]
    {
        let access =
            crate::local_access::LocalAccess::load(&paths.lock_dir(), "laboratory").unwrap();
        let channel = Endpoint::from_shared(access.endpoint)
            .unwrap()
            .connect()
            .await
            .unwrap();
        (
            AdminClient::new(channel),
            Some(format!("Bearer {}", access.token)),
        )
    }
}

fn local_request<T>(body: T, bearer: Option<&str>) -> Request<T> {
    let mut request = Request::new(body);
    if let Some(value) = bearer {
        request
            .metadata_mut()
            .insert("authorization", value.parse().unwrap());
    }
    request
}

#[tokio::test]
async fn account_gateway_graceful_shutdown_closes_open_streams_without_deadlock() {
    let (_root, paths, auth, key) = bound_account();
    let engine = osdl_core::OsdlEngine::new(osdl_core::config::OsdlConfig::default(), vec![]);
    let upstream = crate::OsdlService::new(engine.handle(), test_identity());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let state_dir = paths.state_dir.clone();
    let server = tokio::spawn(async move {
        crate::serve_account_endpoint_with_shutdown(
            listener,
            auth,
            upstream,
            None,
            &state_dir,
            async move {
                let _ = shutdown_rx.await;
            },
        )
        .await
    });

    let channel = Endpoint::from_shared(format!("http://{address}"))
        .unwrap()
        .connect()
        .await
        .unwrap();
    let mut osdl_client = OsdlClient::new(channel.clone());
    let mut sim_client = SimulationClient::new(channel);

    let mut physical_stream = osdl_client
        .stream_events(authorized(
            pb::StreamEventsRequest { kinds: vec![] },
            &key,
            claims(),
        ))
        .await
        .unwrap()
        .into_inner();
    let mut simulation_stream = sim_client
        .stream_simulation_events(authorized(
            pb::StreamEventsRequest { kinds: vec![] },
            &key,
            claims(),
        ))
        .await
        .unwrap()
        .into_inner();

    shutdown_tx.send(()).unwrap();

    let physical_closed = tokio::time::timeout(Duration::from_secs(2), physical_stream.next())
        .await
        .expect("physical event stream should close on shutdown");
    assert!(physical_closed.is_none());

    let simulation_closed = tokio::time::timeout(Duration::from_secs(2), simulation_stream.next())
        .await
        .expect("simulation event stream should close on shutdown");
    assert!(simulation_closed.is_none());

    let server_result = tokio::time::timeout(Duration::from_secs(2), server)
        .await
        .expect("account gateway should finish shutting down promptly")
        .unwrap();
    assert!(server_result.is_ok());
}

#[tokio::test]
async fn search_hub_assets_enforces_lease_revocation_in_flight() {
    let (_root, paths, auth, key) = bound_account();
    let admin = AccountAdminEndpoint::bind(&auth, &paths).await.unwrap();
    let admin_task = tokio::spawn(async move { admin.serve().await.unwrap() });
    let (mut admin_client, local_bearer) = connect_local_admin(&paths).await;
    admin_client
        .grant(local_request(
            pb::GrantAccountMemberRequest {
                subject: VIEWER_SUBJECT.into(),
                role: pb::AccountRole::Viewer as i32,
            },
            local_bearer.as_deref(),
        ))
        .await
        .unwrap();

    let engine = osdl_core::OsdlEngine::new(osdl_core::config::OsdlConfig::default(), vec![]);
    let upstream = crate::OsdlService::new(engine.handle(), test_identity());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let state_dir = paths.state_dir.clone();
    let server = tokio::spawn(async move {
        crate::serve_account_endpoint_with_shutdown(
            listener,
            auth,
            upstream,
            None,
            &state_dir,
            async move {
                let _ = shutdown_rx.await;
            },
        )
        .await
    });

    let hub_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let hub_addr = hub_listener.local_addr().unwrap();
    let (reached_tx, reached_rx) = oneshot::channel::<()>();
    let (release_tx, release_rx) = oneshot::channel::<()>();
    let hub_task = tokio::spawn(async move {
        if let Ok((mut stream, _)) = hub_listener.accept().await {
            let mut buffer = [0u8; 256];
            let _ = stream.read(&mut buffer).await;
            let _ = reached_tx.send(());
            let _ = release_rx.await;
        }
    });

    let channel = Endpoint::from_shared(format!("http://{address}"))
        .unwrap()
        .connect()
        .await
        .unwrap();
    let mut sim_client = SimulationClient::new(channel);
    sim_client
        .update_hub_config(authorized(
            pb::UpdateHubConfigRequest {
                origin: Some(format!("http://{hub_addr}")),
            },
            &key,
            claims(),
        ))
        .await
        .unwrap();

    let mut viewer_client = sim_client.clone();
    let search_request = authorized(
        pb::SearchHubAssetsRequest {
            asset_type: pb::HubAssetType::Scene as i32,
            query: String::new(),
            cursor: String::new(),
            tag: String::new(),
            limit: 10,
        },
        &key,
        viewer_claims(),
    );
    let search_task =
        tokio::spawn(async move { viewer_client.search_hub_assets(search_request).await });

    tokio::time::timeout(Duration::from_secs(2), reached_rx)
        .await
        .expect("hub search request should reach mock hub")
        .unwrap();

    admin_client
        .revoke(local_request(
            pb::RevokeAccountMemberRequest {
                subject: VIEWER_SUBJECT.into(),
            },
            local_bearer.as_deref(),
        ))
        .await
        .unwrap();

    let search_error = tokio::time::timeout(Duration::from_secs(2), search_task)
        .await
        .expect("in-flight hub search should abort promptly after revocation")
        .unwrap()
        .unwrap_err();
    assert_eq!(search_error.code(), Code::Unauthenticated);

    let _ = release_tx.send(());
    let _ = hub_task.await;
    let _ = shutdown_tx.send(());
    let _ = tokio::time::timeout(Duration::from_secs(2), server)
        .await
        .unwrap();
    admin_task.abort();
}

#[test]
fn resolve_default_hub_origin_prefers_account_channel() {
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();

    let beta_dir = root.path().join("beta");
    let (mut beta_binding, _) = fixture();
    beta_binding.issuer = "https://test.liyanlabs.com".into();
    beta_binding.channel = "beta".into();
    beta_binding.save_new(&beta_dir).unwrap();
    let beta_auth = AccountAuth::open(&beta_dir, &beta_binding.instance).unwrap();
    assert_eq!(
        crate::resolve_default_hub_origin(
            None,
            &ListenerAuth::Account(beta_auth.clone()),
            Some("stable"),
        )
        .unwrap(),
        "https://hub.test.liyanlabs.com"
    );
    assert_eq!(
        crate::resolve_default_hub_origin(
            Some("https://hub.liyanlabs.com"),
            &ListenerAuth::Account(beta_auth),
            Some("stable"),
        )
        .unwrap(),
        "https://hub.liyanlabs.com"
    );

    let rc_dir = root.path().join("rc");
    let (mut rc_binding, _) = fixture();
    rc_binding.issuer = "https://uat.liyanlabs.com".into();
    rc_binding.channel = "rc".into();
    rc_binding.save_new(&rc_dir).unwrap();
    let rc_auth = AccountAuth::open(&rc_dir, &rc_binding.instance).unwrap();
    assert_eq!(
        crate::resolve_default_hub_origin(None, &ListenerAuth::Account(rc_auth), Some("stable"))
            .unwrap(),
        "https://hub.uat.liyanlabs.com"
    );
}
