use std::time::Duration;

use async_trait::async_trait;
use osdl_core::adapter::simulation::SimulationAdapter;
use osdl_core::config::{OsdlConfig, SimulationConfig};
use osdl_core::{EngineHandle, OsdlEngine, OsdlStatus};
use tokio::task::JoinHandle;
use tonic::Status;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(10);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(5);

pub struct RunningSimulation {
    handle: EngineHandle,
    task: Option<JoinHandle<()>>,
}

impl RunningSimulation {
    pub fn new(handle: EngineHandle, task: JoinHandle<()>) -> Self {
        Self {
            handle,
            task: Some(task),
        }
    }

    pub fn handle(&self) -> &EngineHandle {
        &self.handle
    }

    async fn wait_task_exit(&mut self) -> Result<(), tokio::task::JoinError> {
        match self.task.as_mut() {
            Some(task) => {
                let result = task.await;
                self.task = None;
                result
            }
            None => Ok(()),
        }
    }

    pub async fn shutdown(mut self) {
        self.handle.request_stop();
        if let Some(mut task) = self.task.take() {
            if tokio::time::timeout(SHUTDOWN_TIMEOUT, &mut task)
                .await
                .is_err()
            {
                task.abort();
                let _ = task.await;
            }
        }
    }
}

impl Drop for RunningSimulation {
    fn drop(&mut self) {
        self.handle.request_stop();
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}

#[async_trait]
pub trait SimulationDriver: Send + Sync {
    async fn start(&self, config: SimulationConfig) -> Result<RunningSimulation, Status>;
}

#[derive(Default)]
pub struct LocalKinematicDriver;

#[async_trait]
impl SimulationDriver for LocalKinematicDriver {
    async fn start(&self, config: SimulationConfig) -> Result<RunningSimulation, Status> {
        config.validate().map_err(|message| {
            Status::failed_precondition(format!("invalid simulation config: {message}"))
        })?;
        if config.engine != "kinematic" {
            return Err(Status::failed_precondition(format!(
                "unsupported simulation engine: {}",
                config.engine
            )));
        }
        let expected_devices = config.devices.len();
        let osdl_config = OsdlConfig {
            mqtt: None,
            data_dir: None,
            simulation: Some(config),
            ..Default::default()
        };
        let mut engine = OsdlEngine::new(osdl_config, vec![Box::new(SimulationAdapter::new())]);
        let handle = engine.handle();
        let mut status_rx = handle.status_rx();
        let task = tokio::spawn(async move {
            engine.run().await;
        });
        let mut running = RunningSimulation::new(handle, task);
        let ready = tokio::time::timeout(STARTUP_TIMEOUT, async {
            loop {
                let current = status_rx.borrow_and_update().clone();
                match current {
                    OsdlStatus::Error { message } => {
                        return Err(Status::failed_precondition(message));
                    }
                    OsdlStatus::Connected { device_count, .. }
                        if device_count >= expected_devices
                            && running.handle().is_simulation_running().await =>
                    {
                        return Ok(());
                    }
                    _ => {}
                }
                tokio::select! {
                    changed = status_rx.changed() => {
                        if changed.is_err() {
                            return Err(Status::internal("simulation engine stopped during startup"));
                        }
                    }
                    exited = running.wait_task_exit() => {
                        return match exited {
                            Ok(()) => Err(Status::internal("simulation engine exited unexpectedly during startup")),
                            Err(join_error) => Err(Status::internal(format!(
                                "simulation engine task failed during startup: {join_error}"
                            ))),
                        };
                    }
                }
            }
        })
        .await;
        match ready {
            Ok(Ok(())) => Ok(running),
            Ok(Err(status)) => {
                running.shutdown().await;
                Err(status)
            }
            Err(_) => {
                running.shutdown().await;
                Err(Status::deadline_exceeded(
                    "timed out waiting for simulation engine startup",
                ))
            }
        }
    }
}
