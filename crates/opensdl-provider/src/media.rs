use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{oneshot, Mutex};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use crate::grpc::OsdlClientManager;

const READY_TIMEOUT: Duration = Duration::from_secs(15);
pub const MAX_ACTIVE_STREAMS: usize = 16;
const MAX_PUBLISH_URL_BYTES: usize = 2048;

struct ActiveStream {
    stream_id: u64,
    cancel: CancellationToken,
    handle: JoinHandle<()>,
}

#[derive(Default)]
pub struct MediaManager {
    transitions: Mutex<()>,
    streams: Arc<Mutex<HashMap<String, ActiveStream>>>,
    next_stream_id: AtomicU64,
}

pub fn validate_publish_url(raw: &str) -> Result<(), String> {
    if raw.is_empty()
        || raw.len() > MAX_PUBLISH_URL_BYTES
        || raw
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(
            "publish_url must not be empty or contain whitespace/control characters".to_owned(),
        );
    }
    let remainder = raw
        .strip_prefix("rtmp://")
        .or_else(|| raw.strip_prefix("rtmps://"))
        .ok_or_else(|| "publish_url must use rtmp:// or rtmps://".to_owned())?;
    if remainder.is_empty() || remainder.starts_with('/') {
        return Err("publish_url is missing RTMP host".to_owned());
    }
    Ok(())
}

impl MediaManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn start_publish(
        &self,
        grpc: Arc<OsdlClientManager>,
        source_id: String,
        publish_url: String,
        generation: String,
    ) -> Result<(), String> {
        if source_id.trim().is_empty() || generation.trim().is_empty() {
            return Err("source_id, publish_url, and generation are required".to_owned());
        }
        validate_publish_url(&publish_url)?;
        let (ready_tx, ready_rx) = oneshot::channel::<Result<(), String>>();
        let stream_id = self.next_stream_id.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let _transition = self.transitions.lock().await;
            self.stop_source_unlocked(&source_id).await;
            let mut guard = self.streams.lock().await;
            if guard.len() >= MAX_ACTIVE_STREAMS && !guard.contains_key(&source_id) {
                return Err("maximum number of concurrent media publish streams reached".to_owned());
            }
            let cancel = CancellationToken::new();
            let task_cancel = cancel.clone();
            let task_source = source_id.clone();
            let streams_ref = Arc::clone(&self.streams);
            let handle = tokio::spawn(async move {
                let stream_result = grpc
                    .open_publish_media_stream(task_source.clone(), publish_url)
                    .await;
                let mut ready_sender = Some(ready_tx);
                match stream_result {
                    Ok(mut stream) => loop {
                        tokio::select! {
                            biased;
                            _ = task_cancel.cancelled() => break,
                            next_item = stream.message() => {
                                match next_item {
                                    Ok(Some(status)) => {
                                        if status.running {
                                            if let Some(sender) = ready_sender.take() {
                                                let _ = sender.send(Ok(()));
                                            }
                                        }
                                    }
                                    Ok(None) => {
                                        if let Some(sender) = ready_sender.take() {
                                            let _ = sender.send(Err("media stream ended before ready".to_owned()));
                                        }
                                        break;
                                    }
                                    Err(status) => {
                                        if let Some(sender) = ready_sender.take() {
                                            let _ = sender.send(Err(format!("publish media failed: {}", status.message())));
                                        }
                                        break;
                                    }
                                }
                            }
                        }
                    },
                    Err(err) => {
                        if let Some(sender) = ready_sender.take() {
                            let _ = sender.send(Err(err));
                        }
                    }
                }
                let mut active_guard = streams_ref.lock().await;
                if active_guard
                    .get(&task_source)
                    .is_some_and(|entry| entry.stream_id == stream_id)
                {
                    active_guard.remove(&task_source);
                }
            });
            guard.insert(
                source_id.clone(),
                ActiveStream {
                    stream_id,
                    cancel,
                    handle,
                },
            );
        }
        match tokio::time::timeout(READY_TIMEOUT, ready_rx).await {
            Ok(Ok(Ok(()))) => Ok(()),
            Ok(Ok(Err(err))) => {
                self.stop_source_if_id(&source_id, stream_id).await;
                Err(err)
            }
            Ok(Err(_)) => {
                self.stop_source_if_id(&source_id, stream_id).await;
                Err("media publish task terminated unexpectedly".to_owned())
            }
            Err(_) => {
                self.stop_source_if_id(&source_id, stream_id).await;
                Err("media publish readiness timed out".to_owned())
            }
        }
    }

    pub async fn register_managed_stream(
        &self,
        source_id: String,
        _generation: String,
        cancel: CancellationToken,
        handle: JoinHandle<()>,
    ) {
        let _transition = self.transitions.lock().await;
        self.stop_source_unlocked(&source_id).await;
        let stream_id = self.next_stream_id.fetch_add(1, Ordering::SeqCst) + 1;
        let mut guard = self.streams.lock().await;
        guard.insert(
            source_id,
            ActiveStream {
                stream_id,
                cancel,
                handle,
            },
        );
    }

    async fn stop_source_unlocked(&self, source_id: &str) {
        let removed = {
            let mut guard = self.streams.lock().await;
            guard.remove(source_id)
        };
        if let Some(active) = removed {
            active.cancel.cancel();
            let _ = active.handle.await;
        }
    }

    async fn stop_source_if_id(&self, source_id: &str, expected_stream_id: u64) {
        let _transition = self.transitions.lock().await;
        let removed = {
            let mut guard = self.streams.lock().await;
            if guard
                .get(source_id)
                .is_some_and(|entry| entry.stream_id == expected_stream_id)
            {
                guard.remove(source_id)
            } else {
                None
            }
        };
        if let Some(active) = removed {
            active.cancel.cancel();
            let _ = active.handle.await;
        }
    }

    pub async fn stop_source(&self, source_id: &str) {
        let _transition = self.transitions.lock().await;
        self.stop_source_unlocked(source_id).await;
    }

    pub async fn stop_all(&self, _reason: &str) {
        let _transition = self.transitions.lock().await;
        let drained: Vec<ActiveStream> = {
            let mut guard = self.streams.lock().await;
            guard.drain().map(|(_, entry)| entry).collect()
        };
        for active in &drained {
            active.cancel.cancel();
        }
        for active in drained {
            let _ = active.handle.await;
        }
    }

    pub async fn active_count(&self) -> usize {
        self.streams.lock().await.len()
    }
}
