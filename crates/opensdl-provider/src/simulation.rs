use std::collections::BTreeMap;
use std::time::Duration;

use base64::Engine as _;
use osdl_proto::v1 as pb;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;
use tonic::Code;
use uuid::Uuid;

use crate::grpc::{
    CommandDispatch, OsdlClientManager, SceneCursor, SceneUpdate, SimulationStatusSnapshot,
};
use crate::live_twins::{
    bound_inspection_live_twins, project_live_twins_outcome, LiveTwinEntry, LiveTwinsStatus,
    LIVE_TWINS_INVENTORY_TIMEOUT, MAX_INSPECTION_PAYLOAD_BYTES,
};
use crate::public_projection::InventoryView;
use crate::workflow::{Target, WorkflowEngine};

pub const MAX_PREVIEW_CHUNK_BYTES: u32 = 262_144;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HubConfigUpdateArgs {
    origin: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct OptionalSceneIdArgs {
    #[serde(default)]
    scene_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequiredSceneIdArgs {
    scene_id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SceneCreateArgs {
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    room: Option<String>,
    #[serde(default)]
    clone_from_scene_id: Option<Uuid>,
}

#[derive(Default)]
enum OptionalNullableString {
    #[default]
    Missing,
    Null,
    Value(String),
}

impl<'de> Deserialize<'de> for OptionalNullableString {
    fn deserialize<Input>(deserializer: Input) -> Result<Self, Input::Error>
    where
        Input: Deserializer<'de>,
    {
        match Option::<String>::deserialize(deserializer)? {
            Some(value) => Ok(Self::Value(value)),
            None => Ok(Self::Null),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SceneUpdateArgs {
    scene_id: Uuid,
    expected_revision: u64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: OptionalNullableString,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SceneInstrumentInput {
    id: String,
    asset: String,
    version: String,
    position: [f64; 3],
    rotation: [f64; 3],
    #[serde(default)]
    parent: Option<String>,
}

impl SceneInstrumentInput {
    fn into_pb(self) -> pb::SceneInstrument {
        pb::SceneInstrument {
            id: self.id,
            asset: self.asset,
            version: self.version,
            position: Some(pb::Vec3 {
                x: self.position[0],
                y: self.position[1],
                z: self.position[2],
            }),
            rotation: Some(pb::Vec3 {
                x: self.rotation[0],
                y: self.rotation[1],
                z: self.rotation[2],
            }),
            parent: self.parent,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SceneSaveArgs {
    #[serde(default)]
    scene_id: Option<Uuid>,
    revision: u64,
    #[serde(default)]
    restore_revision: Option<u64>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    room: Option<String>,
    #[serde(default)]
    instruments: Option<Vec<SceneInstrumentInput>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CatalogArgs {
    #[serde(rename = "type")]
    asset_type: String,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    cursor: Option<String>,
    #[serde(default)]
    tag: Option<String>,
    #[serde(default)]
    limit: Option<u32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RoomArgs {
    room: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PreviewArgs {
    manifest: String,
    preview: String,
    offset: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ObserveArgs {
    #[serde(default)]
    after: Option<SceneCursor>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SimulationCommandArgs {
    device_id: String,
    action: String,
    #[serde(default)]
    params: Value,
    #[serde(default = "default_sim_command_timeout")]
    timeout_s: u64,
}

fn default_sim_command_timeout() -> u64 {
    30
}

#[derive(Serialize)]
struct HubConfigView {
    origin: String,
    default_origin: String,
    customized: bool,
    writable: bool,
}

impl From<pb::HubConfig> for HubConfigView {
    fn from(config: pb::HubConfig) -> Self {
        Self {
            origin: config.origin,
            default_origin: config.default_origin,
            customized: config.customized,
            writable: config.writable,
        }
    }
}

#[derive(Serialize)]
struct HubAssetSummaryView {
    namespace: String,
    name: String,
    display_name: String,
    description: String,
    asset_type: String,
    category: String,
    version: String,
    reference: String,
    manifest_digest: String,
    preview_digest: String,
    preview_url: String,
    thumbnail_url: String,
    tags: Vec<String>,
}

impl From<pb::HubAssetSummary> for HubAssetSummaryView {
    fn from(asset: pb::HubAssetSummary) -> Self {
        Self {
            namespace: asset.namespace,
            name: asset.name,
            display_name: asset.display_name,
            description: asset.description,
            asset_type: asset.asset_type,
            category: asset.category,
            version: asset.version,
            reference: asset.reference,
            manifest_digest: asset.manifest_digest,
            preview_digest: asset.preview_digest,
            preview_url: asset.preview_url,
            thumbnail_url: asset.thumbnail_url,
            tags: asset.tags,
        }
    }
}

#[derive(Serialize)]
struct SceneArchiveSummaryView {
    id: String,
    name: String,
    description: String,
    room: String,
    instrument_count: u32,
    revision: u64,
    created_at_unix: i64,
    updated_at_unix: i64,
}

impl From<pb::SceneArchiveSummary> for SceneArchiveSummaryView {
    fn from(summary: pb::SceneArchiveSummary) -> Self {
        Self {
            id: summary.id,
            name: summary.name,
            description: summary.description,
            room: summary.room,
            instrument_count: summary.instrument_count,
            revision: summary.revision,
            created_at_unix: summary.created_at_unix,
            updated_at_unix: summary.updated_at_unix,
        }
    }
}

impl SceneArchiveSummaryView {
    fn from_archive(archive: &pb::SceneArchive) -> Self {
        Self {
            id: archive.id.clone(),
            name: archive.name.clone(),
            description: archive.description.clone(),
            room: archive.room.clone(),
            instrument_count: archive.instruments.len() as u32,
            revision: archive.revision,
            created_at_unix: archive.created_at_unix,
            updated_at_unix: archive.updated_at_unix,
        }
    }
}

#[derive(Serialize)]
struct SceneArchiveListView {
    active_scene_id: String,
    running_scene_id: Option<String>,
    simulation_state: &'static str,
    scenes: Vec<SceneArchiveSummaryView>,
}

impl SceneArchiveListView {
    fn new(list: pb::ListScenesResponse, status: &SimulationStatusSnapshot) -> Self {
        Self {
            active_scene_id: list.active_scene_id,
            running_scene_id: status.running_scene_id.clone(),
            simulation_state: status.state,
            scenes: list
                .scenes
                .into_iter()
                .map(SceneArchiveSummaryView::from)
                .collect(),
        }
    }
}

#[derive(Serialize)]
struct SceneArchiveMutationView {
    scene: SceneArchiveSummaryView,
    #[serde(flatten)]
    list: SceneArchiveListView,
}

#[derive(Serialize)]
struct SceneInstrumentView {
    id: String,
    asset: String,
    version: String,
    position: [f64; 3],
    rotation: [f64; 3],
    parent: Option<String>,
}

impl From<pb::SceneInstrument> for SceneInstrumentView {
    fn from(instrument: pb::SceneInstrument) -> Self {
        let position = instrument
            .position
            .map_or([0.0, 0.0, 0.0], |vec| [vec.x, vec.y, vec.z]);
        let rotation = instrument
            .rotation
            .map_or([0.0, 0.0, 0.0], |vec| [vec.x, vec.y, vec.z]);
        Self {
            id: instrument.id,
            asset: instrument.asset,
            version: instrument.version,
            position,
            rotation,
            parent: instrument.parent,
        }
    }
}

#[derive(Serialize)]
struct SceneEnvironmentView {
    scene_id: String,
    revision: u64,
    room: String,
    name: String,
    description: String,
    instruments: Vec<SceneInstrumentView>,
    previews: BTreeMap<String, String>,
    room_layout: Option<Value>,
    simulation: Option<SimulationStatusSnapshot>,
}

impl SceneEnvironmentView {
    fn from_pb(view: pb::SceneView) -> Result<Self, String> {
        let scene = view
            .scene
            .ok_or_else(|| "missing scene in response".to_owned())?;
        let room_layout = parse_optional_layout(view.room_layout_json)?;
        Ok(Self {
            scene_id: scene.id,
            revision: scene.revision,
            room: scene.room,
            name: scene.name,
            description: scene.description,
            instruments: scene
                .instruments
                .into_iter()
                .map(SceneInstrumentView::from)
                .collect(),
            previews: view.previews.into_iter().collect(),
            room_layout,
            simulation: view.simulation.map(SimulationStatusSnapshot::from_pb),
        })
    }
}

#[derive(Serialize)]
struct SceneSaveView {
    conflict: bool,
    #[serde(flatten)]
    environment: SceneEnvironmentView,
    last_error: Option<Value>,
}

#[derive(Serialize)]
struct SceneDetailView {
    id: String,
    revision: u64,
    room: String,
    name: String,
    description: String,
    instruments: Vec<SceneInstrumentView>,
}

#[derive(Serialize)]
struct SceneInspectView {
    scene_id: String,
    scene: SceneDetailView,
    scenes: Vec<SceneArchiveSummaryView>,
    status: SimulationStatusSnapshot,
    room_layout: Option<Value>,
    previews: BTreeMap<String, String>,
    live_twins_status: LiveTwinsStatus,
    live_twins: Vec<LiveTwinEntry>,
}

pub async fn handle_simulation_tool(
    grpc: &OsdlClientManager,
    workflows: &WorkflowEngine,
    tool_name: &str,
    arguments: Value,
    cancel: &CancellationToken,
) -> Result<Value, String> {
    match tool_name {
        "hub.config.read" => {
            let hub = grpc.hub_config_read().await?;
            to_json(HubConfigView::from(hub))
        }
        "hub.config.update" => {
            let args: HubConfigUpdateArgs = parse_args(arguments)?;
            let hub = grpc.hub_config_update(args.origin).await?;
            to_json(HubConfigView::from(hub))
        }
        "simulation.devices" => {
            let inventory = grpc.list_simulation_devices().await?;
            to_json(inventory)
        }
        "simulation.status" => {
            let status = grpc.get_simulation_status().await?;
            to_json(status)
        }
        "simulation.environment" => {
            let args: OptionalSceneIdArgs = parse_args(arguments)?;
            let view = grpc
                .get_scene(args.scene_id.map(|id| id.to_string()))
                .await?;
            to_json(SceneEnvironmentView::from_pb(view)?)
        }
        "simulation.inspect" => {
            let args: OptionalSceneIdArgs = parse_args(arguments)?;
            let scene_id = args.scene_id.map(|id| id.to_string());
            let has_physical = grpc
                .capabilities()
                .await
                .is_none_or(|caps| caps.has_physical);
            let scene_future = async {
                let view = grpc.get_scene(scene_id).await?;
                let list = grpc.list_scenes().await?;
                Ok::<_, String>((view, list))
            };
            let inventory_future = async {
                if !has_physical {
                    None
                } else {
                    Some(
                        tokio::time::timeout(LIVE_TWINS_INVENTORY_TIMEOUT, async {
                            let inv = grpc.list_devices().await?;
                            to_json(inv)
                        })
                        .await,
                    )
                }
            };
            let (scene_result, inventory_result) = tokio::join!(scene_future, inventory_future);
            let (view, list) = scene_result?;
            let scene = view
                .scene
                .ok_or_else(|| "missing scene in inspect response".to_owned())?;
            let status = match view.simulation {
                Some(sim_pb) => SimulationStatusSnapshot::from_pb(sim_pb),
                None => grpc.get_simulation_status().await?,
            };
            let room_layout = parse_optional_layout(view.room_layout_json)?;
            let (live_twins_status, live_twins) =
                project_live_twins_outcome(inventory_result, room_layout.as_ref());
            let mut payload = to_json(SceneInspectView {
                scene_id: scene.id.clone(),
                scene: SceneDetailView {
                    id: scene.id,
                    revision: scene.revision,
                    room: scene.room,
                    name: scene.name,
                    description: scene.description,
                    instruments: scene
                        .instruments
                        .into_iter()
                        .map(SceneInstrumentView::from)
                        .collect(),
                },
                scenes: list
                    .scenes
                    .into_iter()
                    .map(SceneArchiveSummaryView::from)
                    .collect(),
                status,
                room_layout,
                previews: view.previews.into_iter().collect(),
                live_twins_status,
                live_twins,
            })?;
            bound_inspection_live_twins(
                &mut payload,
                live_twins_status,
                MAX_INSPECTION_PAYLOAD_BYTES,
            );
            Ok(payload)
        }
        "simulation.scenes.list" => {
            let list = grpc.list_scenes().await?;
            let status = grpc.get_simulation_status().await?;
            to_json(SceneArchiveListView::new(list, &status))
        }
        "simulation.scenes.select" => {
            let args: RequiredSceneIdArgs = parse_args(arguments)?;
            let status = grpc.select_scene(args.scene_id.to_string()).await?;
            let list = grpc.list_scenes().await?;
            to_json(SceneArchiveListView::new(list, &status))
        }
        "simulation.scenes.create" => {
            let args: SceneCreateArgs = parse_args(arguments)?;
            if let Some(room_ref) = args.room.as_deref().filter(|text| !text.is_empty()) {
                validate_room_ref(room_ref)?;
            }
            let archive = grpc
                .create_scene(pb::CreateSceneRequest {
                    name: args.name,
                    description: args.description.unwrap_or_default(),
                    room: args.room.unwrap_or_default(),
                    clone_from_scene_id: args.clone_from_scene_id.map(|id| id.to_string()),
                })
                .await?;
            let list = grpc.list_scenes().await?;
            let status = grpc.get_simulation_status().await?;
            to_json(SceneArchiveMutationView {
                scene: SceneArchiveSummaryView::from_archive(&archive),
                list: SceneArchiveListView::new(list, &status),
            })
        }
        "simulation.scenes.update" => {
            let args: SceneUpdateArgs = parse_args(arguments)?;
            let description = match args.description {
                OptionalNullableString::Missing => None,
                OptionalNullableString::Null => Some(String::new()),
                OptionalNullableString::Value(text) => Some(text),
            };
            if args.name.is_none() && description.is_none() {
                return Err("name or description must be provided".to_owned());
            }
            let view = grpc
                .update_scene(pb::UpdateSceneRequest {
                    scene_id: Some(args.scene_id.to_string()),
                    expected_revision: args.expected_revision,
                    change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                        name: args.name,
                        description,
                        room: None,
                        instruments: None,
                    })),
                })
                .await
                .map_err(|status| format!("update_scene RPC failed: {}", status.message()))?;
            let scene = view
                .scene
                .ok_or_else(|| "missing scene in update response".to_owned())?;
            let list = grpc.list_scenes().await?;
            let status = grpc.get_simulation_status().await?;
            to_json(SceneArchiveMutationView {
                scene: SceneArchiveSummaryView::from_archive(&scene),
                list: SceneArchiveListView::new(list, &status),
            })
        }
        "simulation.scenes.delete" => {
            let args: RequiredSceneIdArgs = parse_args(arguments)?;
            grpc.delete_scene(args.scene_id.to_string()).await?;
            let list = grpc.list_scenes().await?;
            let status = grpc.get_simulation_status().await?;
            to_json(SceneArchiveListView::new(list, &status))
        }
        "simulation.save" => {
            let args: SceneSaveArgs = parse_args(arguments)?;
            if args.revision == 0 {
                return Err("revision must be >= 1".to_owned());
            }
            let scene_id = args.scene_id.map(|id| id.to_string());
            let change = if let Some(restore_revision) = args.restore_revision {
                if args.name.is_some()
                    || args.description.is_some()
                    || args.room.is_some()
                    || args.instruments.is_some()
                    || restore_revision == 0
                    || restore_revision >= args.revision
                {
                    return Err("invalid restore_revision patch".to_owned());
                }
                pb::update_scene_request::Change::RestoreRevision(restore_revision)
            } else {
                if args.name.is_none()
                    && args.description.is_none()
                    && args.room.is_none()
                    && args.instruments.is_none()
                {
                    return Err("simulation.save requires at least one change".to_owned());
                }
                let instruments = args.instruments.map(|items| pb::SceneInstrumentList {
                    items: items
                        .into_iter()
                        .map(SceneInstrumentInput::into_pb)
                        .collect(),
                });
                pb::update_scene_request::Change::Patch(pb::ScenePatch {
                    name: args.name,
                    description: args.description,
                    room: args.room,
                    instruments,
                })
            };
            let request = pb::UpdateSceneRequest {
                scene_id: scene_id.clone(),
                expected_revision: args.revision,
                change: Some(change),
            };
            let save_view = match grpc.update_scene(request).await {
                Ok(view) => SceneSaveView {
                    conflict: false,
                    environment: SceneEnvironmentView::from_pb(view)?,
                    last_error: None,
                },
                Err(status) if status.code() == Code::Aborted => {
                    let fresh = grpc.get_scene(scene_id).await?;
                    SceneSaveView {
                        conflict: true,
                        environment: SceneEnvironmentView::from_pb(fresh)?,
                        last_error: None,
                    }
                }
                Err(status) => {
                    return Err(format!("update_scene RPC failed: {}", status.message()))
                }
            };
            to_json(save_view)
        }
        "simulation.start" => {
            let args: OptionalSceneIdArgs = parse_args(arguments)?;
            let status = grpc
                .start_simulation(args.scene_id.map(|id| id.to_string()))
                .await?;
            to_json(status)
        }
        "simulation.stop" => {
            let _ = workflows.interrupt_target(Target::Simulation).await;
            let status = grpc.stop_simulation().await?;
            to_json(status)
        }
        "simulation.reset" => {
            let _ = workflows.interrupt_target(Target::Simulation).await;
            let status = grpc.reset_simulation().await?;
            to_json(status)
        }
        "simulation.command" => {
            let args: SimulationCommandArgs = parse_args(arguments)?;
            if args.timeout_s == 0 || args.timeout_s > 60 {
                return Err("timeout_s must be in 1..=60".to_owned());
            }
            let params = if args.params.is_null() {
                json!({})
            } else if args.params.is_object() {
                args.params
            } else {
                return Err("params must be a JSON object".to_owned());
            };
            let result = grpc
                .send_command(
                    CommandDispatch {
                        command_id: None,
                        simulation_plane: true,
                        public_device_id: args.device_id,
                        action: args.action,
                        params,
                        timeout: Duration::from_secs(args.timeout_s),
                        wait_for_result: true,
                    },
                    cancel,
                )
                .await?;
            to_json(result)
        }
        "simulation.catalog" => {
            let args: CatalogArgs = parse_args(arguments)?;
            if args.limit.is_some_and(|limit| limit == 0 || limit > 32) {
                return Err("limit must be in 1..=32".to_owned());
            }
            let asset_type = match args.asset_type.as_str() {
                "scene" => pb::HubAssetType::Scene,
                "instrument" => pb::HubAssetType::Instrument,
                "model" => pb::HubAssetType::Model,
                "all" => pb::HubAssetType::All,
                _ => return Err("invalid catalog asset type".to_owned()),
            };
            let response = grpc
                .search_hub_assets(pb::SearchHubAssetsRequest {
                    asset_type: asset_type as i32,
                    query: args.query.unwrap_or_default(),
                    cursor: args.cursor.unwrap_or_default(),
                    tag: args.tag.unwrap_or_default(),
                    limit: args.limit.unwrap_or(0),
                })
                .await?;
            let assets: Vec<HubAssetSummaryView> = response
                .assets
                .into_iter()
                .map(HubAssetSummaryView::from)
                .collect();
            let next_cursor = response.next_cursor.filter(|cursor| !cursor.is_empty());
            Ok(json!({
                "assets": assets,
                "next_cursor": next_cursor,
            }))
        }
        "simulation.room" => {
            let args: RoomArgs = parse_args(arguments)?;
            validate_room_ref(&args.room)?;
            let response = grpc.resolve_scene_room(args.room).await?;
            let layout: Value = serde_json::from_str(&response.layout_json)
                .map_err(|err| format!("invalid room layout JSON: {err}"))?;
            Ok(json!({
                "room_ref": response.room_ref,
                "manifest_digest": response.manifest_digest,
                "preview_digest": response.preview_digest,
                "layout": layout,
            }))
        }
        "simulation.preview" => {
            let args: PreviewArgs = parse_args(arguments)?;
            let response = grpc
                .read_asset_preview(
                    args.manifest,
                    args.preview,
                    args.offset,
                    MAX_PREVIEW_CHUNK_BYTES,
                )
                .await?;
            Ok(json!({
                "data_base64": base64::engine::general_purpose::STANDARD.encode(&response.data),
                "total_size": response.total_size,
                "next_offset": response.next_offset,
                "eof": response.eof,
            }))
        }
        "simulation.observe" => {
            let args: ObserveArgs = parse_args(arguments)?;
            match grpc.simulation_observe(args.after, cancel).await? {
                SceneUpdate::Snapshot(cursor, devices) => Ok(json!({
                    "cursor": cursor,
                    "snapshot": InventoryView {
                        profile_id: grpc.active_profile_id().await.map(|id| id.to_string()),
                        devices,
                        cameras: Vec::new(),
                        workers: Vec::new(),
                    },
                })),
                SceneUpdate::Changes(cursor, changes) => Ok(json!({
                    "cursor": cursor,
                    "changes": changes,
                })),
            }
        }
        _ => Err(format!("unknown simulation tool: {tool_name}")),
    }
}

fn parse_args<TargetType: serde::de::DeserializeOwned>(value: Value) -> Result<TargetType, String> {
    serde_json::from_value(value).map_err(|err| format!("invalid tool arguments: {err}"))
}

fn to_json(value: impl Serialize) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|err| format!("failed to serialize tool response: {err}"))
}

fn parse_optional_layout(raw: Option<String>) -> Result<Option<Value>, String> {
    match raw {
        Some(text) if !text.is_empty() => serde_json::from_str::<Value>(&text)
            .map(Some)
            .map_err(|err| format!("invalid room_layout_json: {err}")),
        _ => Ok(None),
    }
}

fn validate_room_ref(raw: &str) -> Result<(), String> {
    if raw.is_empty()
        || raw.len() > 512
        || raw
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err("invalid room reference".to_owned());
    }
    Ok(())
}
