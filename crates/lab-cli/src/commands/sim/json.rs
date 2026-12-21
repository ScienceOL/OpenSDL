use std::collections::BTreeMap;

use anyhow::Context;
use osdl_proto::v1 as pb;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SimulationStatusJson {
    state: String,
    active_scene_id: String,
    running_scene_id: String,
    scene_revision: u64,
    device_count: u32,
    #[serde(skip_serializing_if = "String::is_empty")]
    error_message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SceneSummaryJson {
    id: String,
    name: String,
    description: String,
    room: String,
    instrument_count: u32,
    revision: u64,
    created_at_unix: i64,
    updated_at_unix: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Vec3Json {
    x: f64,
    y: f64,
    z: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SceneInstrumentJson {
    id: String,
    asset: String,
    version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<Vec3Json>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rotation: Option<Vec3Json>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SceneArchiveJson {
    id: String,
    name: String,
    description: String,
    room: String,
    instruments: Vec<SceneInstrumentJson>,
    revision: u64,
    created_at_unix: i64,
    updated_at_unix: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SceneListJson {
    pub(super) active_scene_id: String,
    pub(super) scenes: Vec<SceneSummaryJson>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SceneViewJson {
    #[serde(skip_serializing_if = "Option::is_none")]
    scene: Option<SceneArchiveJson>,
    previews: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    room_layout: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    simulation: Option<SimulationStatusJson>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CreateSceneOutputJson {
    pub(super) scene: SceneArchiveJson,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) simulation: Option<SimulationStatusJson>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DeleteSceneOutputJson {
    pub(super) deleted: bool,
    pub(super) scene_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ResolvedRoomJson {
    pub(super) room_ref: String,
    pub(super) manifest_digest: String,
    pub(super) preview_digest: String,
    pub(super) layout: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ImportedRoomJson {
    pub(super) reference: String,
    pub(super) manifest_digest: String,
    pub(super) preview_digest: String,
    pub(super) display_name: String,
    pub(super) description: String,
    pub(super) tags: Vec<String>,
    pub(super) layout: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) scene: Option<SceneArchiveJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) simulation: Option<SimulationStatusJson>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CatalogAssetJson {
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CatalogResponseJson {
    assets: Vec<CatalogAssetJson>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
}

pub(super) fn state_label(raw_state: i32) -> &'static str {
    pb::simulation_status::State::try_from(raw_state)
        .map(|state| state.as_str_name())
        .unwrap_or("STATE_UNSPECIFIED")
}

pub(super) fn status_to_json(status: &pb::SimulationStatus) -> SimulationStatusJson {
    SimulationStatusJson {
        state: state_label(status.state).to_owned(),
        active_scene_id: status.active_scene_id.clone(),
        running_scene_id: status.running_scene_id.clone(),
        scene_revision: status.scene_revision,
        device_count: status.device_count,
        error_message: status.error_message.clone(),
    }
}

pub(super) fn scene_summary_to_json(summary: &pb::SceneArchiveSummary) -> SceneSummaryJson {
    SceneSummaryJson {
        id: summary.id.clone(),
        name: summary.name.clone(),
        description: summary.description.clone(),
        room: summary.room.clone(),
        instrument_count: summary.instrument_count,
        revision: summary.revision,
        created_at_unix: summary.created_at_unix,
        updated_at_unix: summary.updated_at_unix,
    }
}

fn vec3_to_json(vector: &pb::Vec3) -> Vec3Json {
    Vec3Json {
        x: vector.x,
        y: vector.y,
        z: vector.z,
    }
}

pub(super) fn scene_archive_to_json(archive: &pb::SceneArchive) -> SceneArchiveJson {
    SceneArchiveJson {
        id: archive.id.clone(),
        name: archive.name.clone(),
        description: archive.description.clone(),
        room: archive.room.clone(),
        instruments: archive
            .instruments
            .iter()
            .map(|instrument| SceneInstrumentJson {
                id: instrument.id.clone(),
                asset: instrument.asset.clone(),
                version: instrument.version.clone(),
                position: instrument.position.as_ref().map(vec3_to_json),
                rotation: instrument.rotation.as_ref().map(vec3_to_json),
                parent: instrument.parent.clone(),
            })
            .collect(),
        revision: archive.revision,
        created_at_unix: archive.created_at_unix,
        updated_at_unix: archive.updated_at_unix,
    }
}

pub(super) fn print_status(status: &pb::SimulationStatus, json_output: bool) -> anyhow::Result<()> {
    if json_output {
        println!("{}", serde_json::to_string_pretty(&status_to_json(status))?);
        return Ok(());
    }
    println!("state:            {}", state_label(status.state));
    println!("active_scene_id:  {}", status.active_scene_id);
    if !status.running_scene_id.is_empty() {
        println!("running_scene_id: {}", status.running_scene_id);
    }
    println!("scene_revision:   {}", status.scene_revision);
    println!("device_count:     {}", status.device_count);
    if !status.error_message.is_empty() {
        println!("error:            {}", status.error_message);
    }
    Ok(())
}

pub(super) fn print_scene_view(view: &pb::SceneView, json_output: bool) -> anyhow::Result<()> {
    let room_layout = view
        .room_layout_json
        .as_deref()
        .map(serde_json::from_str::<serde_json::Value>)
        .transpose()
        .context("parse scene room_layout_json")?;
    if json_output {
        let previews = view
            .previews
            .iter()
            .map(|(manifest, preview)| (manifest.clone(), preview.clone()))
            .collect();
        let payload = SceneViewJson {
            scene: view.scene.as_ref().map(scene_archive_to_json),
            previews,
            room_layout,
            simulation: view.simulation.as_ref().map(status_to_json),
        };
        println!("{}", serde_json::to_string_pretty(&payload)?);
        return Ok(());
    }
    if let Some(scene) = &view.scene {
        println!("id:          {}", scene.id);
        println!("name:        {}", scene.name);
        if !scene.description.is_empty() {
            println!("description: {}", scene.description);
        }
        println!("room:        {}", scene.room);
        println!("revision:    {}", scene.revision);
        println!("instruments: {}", scene.instruments.len());
    }
    if let Some(status) = &view.simulation {
        println!("state:       {}", state_label(status.state));
    }
    Ok(())
}

pub(super) fn print_catalog(
    response: &pb::SearchHubAssetsResponse,
    json_output: bool,
) -> anyhow::Result<()> {
    if json_output {
        let payload = CatalogResponseJson {
            assets: response
                .assets
                .iter()
                .map(|asset| CatalogAssetJson {
                    namespace: asset.namespace.clone(),
                    name: asset.name.clone(),
                    display_name: asset.display_name.clone(),
                    description: asset.description.clone(),
                    asset_type: asset.asset_type.clone(),
                    category: asset.category.clone(),
                    version: asset.version.clone(),
                    reference: asset.reference.clone(),
                    manifest_digest: asset.manifest_digest.clone(),
                    preview_digest: asset.preview_digest.clone(),
                    preview_url: asset.preview_url.clone(),
                    thumbnail_url: asset.thumbnail_url.clone(),
                    tags: asset.tags.clone(),
                })
                .collect(),
            next_cursor: response.next_cursor.clone(),
        };
        println!("{}", serde_json::to_string_pretty(&payload)?);
        return Ok(());
    }
    if response.assets.is_empty() {
        println!("(no matching assets)");
        return Ok(());
    }
    for asset in &response.assets {
        let tags = asset.tags.join(",");
        println!(
            "{}/{} {} [{}] {} tags=[{}]",
            asset.namespace, asset.name, asset.version, asset.asset_type, asset.reference, tags
        );
    }
    if let Some(cursor) = &response.next_cursor {
        println!("next_cursor: {cursor}");
    }
    Ok(())
}
