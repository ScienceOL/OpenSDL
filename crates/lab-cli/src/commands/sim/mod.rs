mod json;
mod room_import;

use std::path::PathBuf;

use anyhow::{anyhow, bail, Context};
use clap::{Args, Subcommand, ValueEnum};
use osdl_proto::v1 as pb;

use crate::client::{self, ClientOpts, SimulationClient};
use crate::commands::blend_room::{self, ConvertBlendArgs, InspectBlendArgs};

use self::json::{
    print_catalog, print_scene_view, print_status, scene_archive_to_json, scene_summary_to_json,
    state_label, status_to_json, CreateSceneOutputJson, DeleteSceneOutputJson, ResolvedRoomJson,
    SceneListJson,
};
use self::room_import::run_room_import;

#[derive(Debug, Args)]
pub struct SimArgs {
    /// Bearer token for Simulation RPCs (also accepted via OSDL_AUTH_TOKEN).
    #[arg(long, global = true, conflicts_with = "connection")]
    pub token: Option<String>,
    /// Emit machine-readable JSON output.
    #[arg(long, global = true)]
    pub json: bool,
    #[command(subcommand)]
    pub command: SimCommand,
}

#[derive(Debug, Subcommand)]
pub enum SimCommand {
    /// Show simulation runtime status.
    Status,
    /// Manage simulation scene archives.
    Scenes {
        #[command(subcommand)]
        command: ScenesCommand,
    },
    /// Resolve, inspect, convert, or import simulation laboratory rooms.
    Room {
        #[command(subcommand)]
        command: RoomCommand,
    },
    /// Search the simulation asset catalog (including locally imported rooms).
    Catalog(CatalogArgs),
    /// Start the simulation runtime.
    Start(StartArgs),
    /// Stop the simulation runtime.
    Stop,
    /// Reset the simulation runtime to its initial state.
    Reset,
}

#[derive(Debug, Subcommand)]
pub enum ScenesCommand {
    /// List all scene archives.
    List,
    /// Show a single scene archive and its resolved preview/layout metadata.
    Get {
        /// Target scene identifier.
        scene_id: String,
    },
    /// Create a new scene archive.
    Create(CreateSceneArgs),
    /// Select the active scene archive.
    Select {
        /// Target scene identifier.
        scene_id: String,
    },
    /// Update an existing scene archive's metadata or room reference.
    Update(UpdateSceneArgs),
    /// Delete a scene archive.
    Delete {
        /// Target scene identifier.
        scene_id: String,
    },
}

#[derive(Debug, Args)]
pub struct CreateSceneArgs {
    /// Scene display name.
    #[arg(long)]
    pub name: String,
    /// Optional scene description.
    #[arg(long, default_value = "")]
    pub description: String,
    /// Optional room reference (builtin/..., local/..., or OCI digest ref).
    #[arg(long, default_value = "")]
    pub room: String,
    /// Select the newly created scene as active.
    #[arg(long)]
    pub select: bool,
}

#[derive(Debug, Args)]
pub struct UpdateSceneArgs {
    /// Target scene identifier.
    pub scene_id: String,
    /// Updated display name.
    #[arg(long)]
    pub name: Option<String>,
    /// Updated description.
    #[arg(long)]
    pub description: Option<String>,
    /// Updated room reference.
    #[arg(long)]
    pub room: Option<String>,
}

#[derive(Debug, Subcommand)]
pub enum RoomCommand {
    /// Resolve a room reference and inspect its canonical RoomLayout v2.
    Resolve {
        /// Room reference (builtin/..., local/..., or OCI digest ref).
        reference: String,
    },
    /// Validate and stream-import a local simulation-room package.
    Import(ImportRoomArgs),
    /// Inspect a Blender (.blend) laboratory room locally via headless Blender.
    InspectBlend(InspectBlendArgs),
    /// Convert a Blender (.blend) laboratory room into an OpenSDL v2 room package.
    ConvertBlend(Box<ConvertBlendArgs>),
}

#[derive(Debug, Args)]
pub struct ImportRoomArgs {
    /// Local portable room asset directory containing asset.yaml.
    pub package_dir: PathBuf,
    /// Update an existing scene to use the imported room reference.
    #[arg(long, conflicts_with = "create_scene")]
    pub scene: Option<String>,
    /// Create a new scene archive using the imported room reference.
    #[arg(long = "create-scene", conflicts_with = "scene")]
    pub create_scene: Option<String>,
    /// Select the created or updated scene as active.
    #[arg(long)]
    pub select: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum CatalogType {
    Scene,
    Instrument,
    Model,
    All,
}

impl From<CatalogType> for pb::HubAssetType {
    fn from(value: CatalogType) -> Self {
        match value {
            CatalogType::Scene => pb::HubAssetType::Scene,
            CatalogType::Instrument => pb::HubAssetType::Instrument,
            CatalogType::Model => pb::HubAssetType::Model,
            CatalogType::All => pb::HubAssetType::All,
        }
    }
}

#[derive(Debug, Args)]
pub struct CatalogArgs {
    /// Asset type filter.
    #[arg(long = "type", value_enum, default_value_t = CatalogType::All)]
    pub asset_type: CatalogType,
    /// Free-text search query.
    #[arg(long, default_value = "")]
    pub query: String,
    /// Exact tag filter.
    #[arg(long, default_value = "")]
    pub tag: String,
    /// Pagination cursor.
    #[arg(long, default_value = "")]
    pub cursor: String,
    /// Maximum number of results to return.
    #[arg(long, default_value_t = 32)]
    pub limit: u32,
}

#[derive(Debug, Args)]
pub struct StartArgs {
    /// Optional scene identifier to start.
    #[arg(long)]
    pub scene: Option<String>,
}

pub async fn run(args: SimArgs, mut opts: ClientOpts) -> anyhow::Result<()> {
    if let Some(token) = args.token {
        opts.auth_token = Some(token);
    }
    let json_output = args.json;
    match args.command {
        SimCommand::Status => {
            let mut sim_client = connect_client(&opts).await?;
            let status = sim_client
                .get_simulation_status(pb::GetSimulationStatusRequest {})
                .await
                .context("get simulation status RPC")?
                .into_inner();
            print_status(&status, json_output)
        }
        SimCommand::Scenes { command } => run_scenes(command, &opts, json_output).await,
        SimCommand::Room { command } => run_room(command, &opts, json_output).await,
        SimCommand::Catalog(catalog_args) => {
            let mut sim_client = connect_client(&opts).await?;
            let response = sim_client
                .search_hub_assets(pb::SearchHubAssetsRequest {
                    asset_type: pb::HubAssetType::from(catalog_args.asset_type) as i32,
                    query: catalog_args.query,
                    cursor: catalog_args.cursor,
                    tag: catalog_args.tag,
                    limit: catalog_args.limit,
                })
                .await
                .context("search hub assets RPC")?
                .into_inner();
            print_catalog(&response, json_output)
        }
        SimCommand::Start(start_args) => {
            let mut sim_client = connect_client(&opts).await?;
            let status = sim_client
                .start_simulation(pb::StartSimulationRequest {
                    scene_id: start_args.scene,
                })
                .await
                .context("start simulation RPC")?
                .into_inner();
            print_status(&status, json_output)
        }
        SimCommand::Stop => {
            let mut sim_client = connect_client(&opts).await?;
            let status = sim_client
                .stop_simulation(pb::StopSimulationRequest {})
                .await
                .context("stop simulation RPC")?
                .into_inner();
            print_status(&status, json_output)
        }
        SimCommand::Reset => {
            let mut sim_client = connect_client(&opts).await?;
            let status = sim_client
                .reset_simulation(pb::ResetSimulationRequest {})
                .await
                .context("reset simulation RPC")?
                .into_inner();
            print_status(&status, json_output)
        }
    }
}

async fn connect_client(opts: &ClientOpts) -> anyhow::Result<SimulationClient> {
    let paths = osdl_server::paths::Paths::discover().map_err(|error| anyhow!("paths: {error}"))?;
    let resolved = client::resolve_with_default_tcp(opts, &paths, client::DEFAULT_SIM_ENDPOINT)?;
    client::connect_simulation(&resolved, opts).await
}

async fn run_scenes(
    command: ScenesCommand,
    opts: &ClientOpts,
    json_output: bool,
) -> anyhow::Result<()> {
    let mut sim_client = connect_client(opts).await?;
    match command {
        ScenesCommand::List => {
            let response = sim_client
                .list_scenes(pb::ListScenesRequest {})
                .await
                .context("list scenes RPC")?
                .into_inner();
            if json_output {
                let payload = SceneListJson {
                    active_scene_id: response.active_scene_id,
                    scenes: response.scenes.iter().map(scene_summary_to_json).collect(),
                };
                println!("{}", serde_json::to_string_pretty(&payload)?);
            } else {
                for scene in &response.scenes {
                    let marker = if scene.id == response.active_scene_id {
                        "*"
                    } else {
                        " "
                    };
                    println!(
                        "{marker} {}  {}  rev={}  instruments={}  room={}",
                        scene.id, scene.name, scene.revision, scene.instrument_count, scene.room
                    );
                }
            }
            Ok(())
        }
        ScenesCommand::Get { scene_id } => {
            let view = sim_client
                .get_scene(pb::GetSceneRequest {
                    scene_id: Some(scene_id),
                })
                .await
                .context("get scene RPC")?
                .into_inner();
            print_scene_view(&view, json_output)
        }
        ScenesCommand::Create(create_args) => {
            let created = sim_client
                .create_scene(pb::CreateSceneRequest {
                    name: create_args.name,
                    description: create_args.description,
                    room: create_args.room,
                    clone_from_scene_id: None,
                })
                .await
                .context("create scene RPC")?
                .into_inner();
            let simulation = if create_args.select {
                Some(
                    sim_client
                        .select_scene(pb::SelectSceneRequest {
                            scene_id: created.id.clone(),
                        })
                        .await
                        .context("select scene RPC")?
                        .into_inner(),
                )
            } else {
                None
            };
            if json_output {
                let payload = CreateSceneOutputJson {
                    scene: scene_archive_to_json(&created),
                    simulation: simulation.as_ref().map(status_to_json),
                };
                println!("{}", serde_json::to_string_pretty(&payload)?);
            } else {
                println!(
                    "created scene {} ({}) rev={} room={}",
                    created.id, created.name, created.revision, created.room
                );
                if let Some(status) = simulation {
                    println!(
                        "selected active scene: {} (state={})",
                        status.active_scene_id,
                        state_label(status.state)
                    );
                }
            }
            Ok(())
        }
        ScenesCommand::Select { scene_id } => {
            let status = sim_client
                .select_scene(pb::SelectSceneRequest { scene_id })
                .await
                .context("select scene RPC")?
                .into_inner();
            print_status(&status, json_output)
        }
        ScenesCommand::Update(update_args) => {
            if update_args.name.is_none()
                && update_args.description.is_none()
                && update_args.room.is_none()
            {
                bail!("specify at least one of --name, --description, or --room");
            }
            let current = sim_client
                .get_scene(pb::GetSceneRequest {
                    scene_id: Some(update_args.scene_id.clone()),
                })
                .await
                .context("get scene RPC before update")?
                .into_inner();
            let expected_revision = current
                .scene
                .as_ref()
                .map(|scene| scene.revision)
                .ok_or_else(|| {
                    anyhow!("server returned empty scene for {}", update_args.scene_id)
                })?;
            let updated = sim_client
                .update_scene(pb::UpdateSceneRequest {
                    scene_id: Some(update_args.scene_id),
                    expected_revision,
                    change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                        name: update_args.name,
                        description: update_args.description,
                        room: update_args.room,
                        instruments: None,
                    })),
                })
                .await
                .context("update scene RPC")?
                .into_inner();
            print_scene_view(&updated, json_output)
        }
        ScenesCommand::Delete { scene_id } => {
            sim_client
                .delete_scene(pb::DeleteSceneRequest {
                    scene_id: scene_id.clone(),
                })
                .await
                .context("delete scene RPC")?;
            if json_output {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&DeleteSceneOutputJson {
                        deleted: true,
                        scene_id,
                    })?
                );
            } else {
                println!("deleted scene {scene_id}");
            }
            Ok(())
        }
    }
}

async fn run_room(
    command: RoomCommand,
    opts: &ClientOpts,
    json_output: bool,
) -> anyhow::Result<()> {
    match command {
        RoomCommand::Resolve { reference } => {
            let mut sim_client = connect_client(opts).await?;
            let resolved = sim_client
                .resolve_scene_room(pb::ResolveSceneRoomRequest { room: reference })
                .await
                .context("resolve scene room RPC")?
                .into_inner();
            let layout: serde_json::Value =
                serde_json::from_str(&resolved.layout_json).context("parse room layout JSON")?;
            if json_output {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&ResolvedRoomJson {
                        room_ref: resolved.room_ref,
                        manifest_digest: resolved.manifest_digest,
                        preview_digest: resolved.preview_digest,
                        layout,
                    })?
                );
            } else {
                println!("room:            {}", resolved.room_ref);
                println!("manifest_digest: {}", resolved.manifest_digest);
                println!("preview_digest:  {}", resolved.preview_digest);
                println!("layout:          {}", resolved.layout_json);
            }
            Ok(())
        }
        RoomCommand::Import(import_args) => run_room_import(import_args, opts, json_output).await,
        RoomCommand::InspectBlend(inspect_args) => tokio::task::spawn_blocking(move || {
            blend_room::run_inspect_blend(inspect_args, json_output)
        })
        .await
        .context("Blender room inspection task failed")?,
        RoomCommand::ConvertBlend(convert_args) => tokio::task::spawn_blocking(move || {
            blend_room::run_convert_blend(*convert_args, json_output)
        })
        .await
        .context("Blender room conversion task failed")?,
    }
}
