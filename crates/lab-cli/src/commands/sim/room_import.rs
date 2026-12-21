use std::path::{Path, PathBuf};

use anyhow::{anyhow, bail, Context};
use osdl_proto::v1 as pb;
use tokio::io::AsyncReadExt;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

use crate::client::ClientOpts;

use super::json::{scene_archive_to_json, state_label, status_to_json, ImportedRoomJson};
use super::{connect_client, ImportRoomArgs};

const IMPORT_CHUNK_BYTES: usize = 256 * 1024;

pub(super) async fn run_room_import(
    import_args: ImportRoomArgs,
    opts: &ClientOpts,
    json_output: bool,
) -> anyhow::Result<()> {
    if import_args.select && import_args.scene.is_none() && import_args.create_scene.is_none() {
        bail!("--select requires either --scene <id> or --create-scene <name>");
    }
    let package_dir = import_args.package_dir.clone();
    let prepared = tokio::task::spawn_blocking(move || prepare_room_import(&package_dir))
        .await
        .context("room package validation task failed")??;

    let mut sim_client = connect_client(opts).await?;
    let (chunk_tx, chunk_rx) = mpsc::channel::<pb::ImportLocalRoomChunk>(4);
    let stream_task = tokio::spawn(stream_room_import_chunks(prepared, chunk_tx));
    let imported = sim_client
        .import_local_room(ReceiverStream::new(chunk_rx))
        .await
        .context("import local room RPC")?
        .into_inner();
    stream_task
        .await
        .context("room import streamer panicked")??;

    let mut target_scene: Option<pb::SceneArchive> = None;
    if let Some(scene_name) = import_args.create_scene {
        let created = sim_client
            .create_scene(pb::CreateSceneRequest {
                name: scene_name,
                description: imported.description.clone(),
                room: imported.reference.clone(),
                clone_from_scene_id: None,
            })
            .await
            .context("create scene with imported room RPC")?
            .into_inner();
        target_scene = Some(created);
    } else if let Some(scene_id) = import_args.scene {
        let current = sim_client
            .get_scene(pb::GetSceneRequest {
                scene_id: Some(scene_id.clone()),
            })
            .await
            .context("get scene before applying imported room")?
            .into_inner();
        let expected_revision = current
            .scene
            .as_ref()
            .map(|scene| scene.revision)
            .ok_or_else(|| anyhow!("server returned empty scene for {scene_id}"))?;
        let updated = sim_client
            .update_scene(pb::UpdateSceneRequest {
                scene_id: Some(scene_id),
                expected_revision,
                change: Some(pb::update_scene_request::Change::Patch(pb::ScenePatch {
                    name: None,
                    description: None,
                    room: Some(imported.reference.clone()),
                    instruments: None,
                })),
            })
            .await
            .context("update scene room RPC")?
            .into_inner();
        target_scene = updated.scene;
    }

    let simulation = if import_args.select {
        let selected_id = target_scene
            .as_ref()
            .map(|scene| scene.id.clone())
            .ok_or_else(|| anyhow!("imported room did not produce a scene to select"))?;
        Some(
            sim_client
                .select_scene(pb::SelectSceneRequest {
                    scene_id: selected_id,
                })
                .await
                .context("select scene RPC")?
                .into_inner(),
        )
    } else {
        None
    };

    let layout: serde_json::Value =
        serde_json::from_str(&imported.layout_json).context("parse imported layout JSON")?;
    if json_output {
        println!(
            "{}",
            serde_json::to_string_pretty(&ImportedRoomJson {
                reference: imported.reference,
                manifest_digest: imported.manifest_digest,
                preview_digest: imported.preview_digest,
                display_name: imported.display_name,
                description: imported.description,
                tags: imported.tags,
                layout,
                scene: target_scene.as_ref().map(scene_archive_to_json),
                simulation: simulation.as_ref().map(status_to_json),
            })?
        );
    } else {
        println!("imported room:   {}", imported.reference);
        println!("manifest_digest: {}", imported.manifest_digest);
        println!("preview_digest:  {}", imported.preview_digest);
        if let Some(scene) = target_scene {
            println!(
                "scene:           {} ({}) rev={}",
                scene.id, scene.name, scene.revision
            );
        }
        if let Some(status) = simulation {
            println!(
                "active scene:    {} (state={})",
                status.active_scene_id,
                state_label(status.state)
            );
        }
    }
    Ok(())
}

struct PreparedRoomImport {
    header: pb::ImportLocalRoomHeader,
    preview_path: PathBuf,
    thumbnail_path: PathBuf,
    source_archive: Vec<u8>,
}

fn prepare_room_import(package_dir: &Path) -> anyhow::Result<PreparedRoomImport> {
    if let Err(issues) = opensdl_assets::validate_simulation_room_package(package_dir) {
        let details = issues
            .iter()
            .map(|issue| format!("[{}] {}", issue.code, issue.message))
            .collect::<Vec<_>>()
            .join("; ");
        bail!("simulation-room validation failed: {details}");
    }
    let validated = opensdl_assets::VirtualAssetManifest::load(package_dir)
        .context("load validated room asset")?;
    let config_json =
        serde_json::to_vec(&validated.manifest).context("serialize asset manifest JSON")?;
    let preview_size = std::fs::metadata(&validated.paths.preview_model)
        .with_context(|| format!("stat {}", validated.paths.preview_model.display()))?
        .len();
    let thumbnail_size = std::fs::metadata(&validated.paths.thumbnail)
        .with_context(|| format!("stat {}", validated.paths.thumbnail.display()))?
        .len();
    let thumbnail_media_type = opensdl_assets::thumbnail_media_type(&validated.paths.thumbnail)
        .context("determine thumbnail media type")?
        .to_owned();
    let source_archive =
        opensdl_assets::build_source_archive(&validated).context("build source archive")?;
    let header = pb::ImportLocalRoomHeader {
        config_json,
        thumbnail_media_type,
        preview_size,
        thumbnail_size,
        source_size: source_archive.len() as u64,
    };
    Ok(PreparedRoomImport {
        header,
        preview_path: validated.paths.preview_model,
        thumbnail_path: validated.paths.thumbnail,
        source_archive,
    })
}

async fn stream_room_import_chunks(
    prepared: PreparedRoomImport,
    sender: mpsc::Sender<pb::ImportLocalRoomChunk>,
) -> anyhow::Result<()> {
    if sender
        .send(pb::ImportLocalRoomChunk {
            payload: Some(pb::import_local_room_chunk::Payload::Header(
                prepared.header,
            )),
        })
        .await
        .is_err()
    {
        return Ok(());
    }
    stream_file_chunks(
        &prepared.preview_path,
        &sender,
        pb::import_local_room_chunk::Payload::PreviewGlb,
    )
    .await?;
    stream_file_chunks(
        &prepared.thumbnail_path,
        &sender,
        pb::import_local_room_chunk::Payload::Thumbnail,
    )
    .await?;
    for slice in prepared.source_archive.chunks(IMPORT_CHUNK_BYTES) {
        if sender
            .send(pb::ImportLocalRoomChunk {
                payload: Some(pb::import_local_room_chunk::Payload::SourceArchive(
                    slice.to_vec(),
                )),
            })
            .await
            .is_err()
        {
            return Ok(());
        }
    }
    Ok(())
}

async fn stream_file_chunks<F>(
    path: &Path,
    sender: &mpsc::Sender<pb::ImportLocalRoomChunk>,
    wrap: F,
) -> anyhow::Result<()>
where
    F: Fn(Vec<u8>) -> pb::import_local_room_chunk::Payload,
{
    let mut file = tokio::fs::File::open(path)
        .await
        .with_context(|| format!("open {}", path.display()))?;
    let mut buffer = vec![0_u8; IMPORT_CHUNK_BYTES];
    loop {
        let read_bytes = file
            .read(&mut buffer)
            .await
            .with_context(|| format!("read {}", path.display()))?;
        if read_bytes == 0 {
            break;
        }
        if sender
            .send(pb::ImportLocalRoomChunk {
                payload: Some(wrap(buffer[..read_bytes].to_vec())),
            })
            .await
            .is_err()
        {
            break;
        }
    }
    Ok(())
}
