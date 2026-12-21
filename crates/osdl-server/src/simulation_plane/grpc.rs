use std::sync::Arc;

use osdl_proto::v1 as pb;
use tonic::{Request, Response, Status};

use crate::authorization::stream::guard_stream;
use crate::authorization::{Authorizer, Permission};

use super::{SimulationEventStream, SimulationPlane};

#[derive(Clone)]
pub struct SimulationService {
    plane: Arc<SimulationPlane>,
    authorizer: Authorizer,
}

impl SimulationService {
    pub fn new(plane: Arc<SimulationPlane>, authorizer: Authorizer) -> Self {
        Self { plane, authorizer }
    }
}

#[tonic::async_trait]
impl pb::simulation_server::Simulation for SimulationService {
    type StreamSimulationEventsStream = SimulationEventStream;

    async fn list_scenes(
        &self,
        request: Request<pb::ListScenesRequest>,
    ) -> Result<Response<pb::ListScenesResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(self.plane.list_scenes()))
    }

    async fn get_scene(
        &self,
        request: Request<pb::GetSceneRequest>,
    ) -> Result<Response<pb::SceneView>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(
            self.plane.get_scene(request.into_inner().scene_id).await?,
        ))
    }

    async fn create_scene(
        &self,
        request: Request<pb::CreateSceneRequest>,
    ) -> Result<Response<pb::SceneArchive>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .create_scene(request.into_inner(), authority)
                .await?,
        ))
    }

    async fn update_scene(
        &self,
        request: Request<pb::UpdateSceneRequest>,
    ) -> Result<Response<pb::SceneView>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .update_scene(request.into_inner(), authority)
                .await?,
        ))
    }

    async fn delete_scene(
        &self,
        request: Request<pb::DeleteSceneRequest>,
    ) -> Result<Response<pb::DeleteSceneResponse>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        self.plane
            .delete_scene(request.into_inner().scene_id, authority)
            .await?;
        Ok(Response::new(pb::DeleteSceneResponse {}))
    }

    async fn select_scene(
        &self,
        request: Request<pb::SelectSceneRequest>,
    ) -> Result<Response<pb::SimulationStatus>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .select_scene(request.into_inner().scene_id, authority)
                .await?,
        ))
    }

    async fn get_simulation_status(
        &self,
        request: Request<pb::GetSimulationStatusRequest>,
    ) -> Result<Response<pb::SimulationStatus>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(self.plane.status()))
    }

    async fn start_simulation(
        &self,
        request: Request<pb::StartSimulationRequest>,
    ) -> Result<Response<pb::SimulationStatus>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .start_simulation(request.into_inner().scene_id, authority)
                .await?,
        ))
    }

    async fn stop_simulation(
        &self,
        request: Request<pb::StopSimulationRequest>,
    ) -> Result<Response<pb::SimulationStatus>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(self.plane.stop_simulation(authority).await?))
    }

    async fn reset_simulation(
        &self,
        request: Request<pb::ResetSimulationRequest>,
    ) -> Result<Response<pb::SimulationStatus>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(self.plane.reset_simulation(authority).await?))
    }

    async fn list_simulation_devices(
        &self,
        request: Request<pb::ListDevicesRequest>,
    ) -> Result<Response<pb::ListDevicesResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(
            self.plane
                .list_simulation_devices(&request.into_inner())
                .await,
        ))
    }

    async fn get_simulation_device(
        &self,
        request: Request<pb::GetDeviceRequest>,
    ) -> Result<Response<pb::Device>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(
            self.plane
                .get_simulation_device(request.into_inner().device_id)
                .await?,
        ))
    }

    async fn send_simulation_command(
        &self,
        request: Request<pb::SendCommandRequest>,
    ) -> Result<Response<pb::CommandResult>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .send_simulation_command(request.into_inner(), authority)
                .await?,
        ))
    }

    async fn stream_simulation_events(
        &self,
        request: Request<pb::StreamEventsRequest>,
    ) -> Result<Response<Self::StreamSimulationEventsStream>, Status> {
        let lease = self.authorizer.authorize(&request, Permission::Read)?;
        let stream = self
            .plane
            .stream_simulation_events(request.into_inner().kinds);
        Ok(Response::new(guard_stream(stream, lease)))
    }

    async fn get_hub_config(
        &self,
        request: Request<pb::GetHubConfigRequest>,
    ) -> Result<Response<pb::HubConfig>, Status> {
        let (_lease, writable) = self.authorizer.authorize_lab_profile_read(&request)?;
        Ok(Response::new(self.plane.get_hub_config(writable)))
    }

    async fn update_hub_config(
        &self,
        request: Request<pb::UpdateHubConfigRequest>,
    ) -> Result<Response<pb::HubConfig>, Status> {
        let authority = self.authorizer.authorize_admin(&request)?;
        Ok(Response::new(
            self.plane
                .update_hub_config(request.into_inner().origin, authority)
                .await?,
        ))
    }

    async fn search_hub_assets(
        &self,
        request: Request<pb::SearchHubAssetsRequest>,
    ) -> Result<Response<pb::SearchHubAssetsResponse>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(
            self.plane
                .search_hub_assets(&request.into_inner(), authority)
                .await?,
        ))
    }

    async fn resolve_scene_room(
        &self,
        request: Request<pb::ResolveSceneRoomRequest>,
    ) -> Result<Response<pb::ResolveSceneRoomResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        if let Some(cached) = self
            .plane
            .try_resolve_cached_room(&request.get_ref().room)
            .await?
        {
            return Ok(Response::new(cached));
        }
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .pull_and_resolve_room(request.into_inner().room, authority)
                .await?,
        ))
    }

    async fn read_asset_preview(
        &self,
        request: Request<pb::ReadAssetPreviewRequest>,
    ) -> Result<Response<pb::ReadAssetPreviewResponse>, Status> {
        self.authorizer.authorize(&request, Permission::Read)?;
        Ok(Response::new(
            self.plane.read_asset_preview(&request.into_inner()).await?,
        ))
    }

    async fn import_local_room(
        &self,
        request: Request<tonic::Streaming<pb::ImportLocalRoomChunk>>,
    ) -> Result<Response<pb::ImportLocalRoomResponse>, Status> {
        let authority = self.authorizer.authorize(&request, Permission::Operate)?;
        Ok(Response::new(
            self.plane
                .import_local_room(request.into_inner(), authority)
                .await?,
        ))
    }
}
