use std::path::Path;
use std::process::ExitStatus;

use anyhow::anyhow;

const MAX_ERROR_TAIL_LINES: usize = 40;
const MAX_ERROR_TAIL_CHARS: usize = 4096;

pub(super) fn format_blender_failure(
    blender_bin: &Path,
    status: ExitStatus,
    stdout: &[u8],
    stderr: &[u8],
) -> anyhow::Error {
    let mut message = format!("Blender exited with {status} ({})", blender_bin.display());
    append_process_output_tails(&mut message, stdout, stderr);
    anyhow!(message)
}

pub(super) fn format_missing_report_failure(
    blender_bin: &Path,
    stdout: &[u8],
    stderr: &[u8],
) -> anyhow::Error {
    let mut message = format!(
        "Blender exited cleanly but did not produce a JSON report ({})",
        blender_bin.display()
    );
    append_process_output_tails(&mut message, stdout, stderr);
    anyhow!(message)
}

fn append_process_output_tails(message: &mut String, stdout: &[u8], stderr: &[u8]) {
    let stderr_tail = format_output_tail(stderr);
    if !stderr_tail.is_empty() {
        message.push_str("\n--- Blender stderr tail ---\n");
        message.push_str(&stderr_tail);
    }
    let stdout_tail = format_output_tail(stdout);
    if !stdout_tail.is_empty() {
        message.push_str("\n--- Blender stdout tail ---\n");
        message.push_str(&stdout_tail);
    }
}

pub(super) fn format_output_tail(raw_bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw_bytes);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lines: Vec<&str> = trimmed.lines().collect();
    let start_line = lines.len().saturating_sub(MAX_ERROR_TAIL_LINES);
    let joined = lines[start_line..].join("\n");
    let total_chars = joined.chars().count();
    if total_chars <= MAX_ERROR_TAIL_CHARS {
        return joined;
    }
    let keep_from = total_chars - MAX_ERROR_TAIL_CHARS;
    let byte_offset = joined
        .char_indices()
        .nth(keep_from)
        .map(|(offset, _)| offset)
        .unwrap_or(0);
    format!("... {}", &joined[byte_offset..])
}

pub(super) fn print_inspect_summary(
    blender_bin: &Path,
    report: &serde_json::Value,
    json_out: Option<&Path>,
) {
    let blender_version = report
        .get("blenderVersion")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("unknown");
    let blend_path = report
        .get("blendPath")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let selected_scene = report
        .get("selectedScene")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let scene_count = json_array_len(report.get("scenes"));
    let collections = report
        .get("collections")
        .and_then(serde_json::Value::as_array);
    let collection_count = collections.map(Vec::len).unwrap_or(0);
    let excluded_count = collections
        .map(|items| {
            items
                .iter()
                .filter(|item| {
                    item.get("excluded")
                        .and_then(serde_json::Value::as_bool)
                        .unwrap_or(false)
                })
                .count()
        })
        .unwrap_or(0);
    let bench_count = json_array_len(report.get("benchesGltf"));
    let cutaway_nodes: Vec<&str> = report
        .get("cutawayCandidates")
        .and_then(serde_json::Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("node").and_then(serde_json::Value::as_str))
                .collect()
        })
        .unwrap_or_default();
    let lights_count = report
        .get("lightsCount")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let cameras_count = report
        .get("camerasCount")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let floor_y = report
        .get("floorY")
        .and_then(serde_json::Value::as_f64)
        .unwrap_or(0.0);
    let materials = report.get("materials");
    let total_materials = materials
        .and_then(|value| value.get("totalUsed"))
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let procedural_materials = materials
        .and_then(|value| value.get("withProceduralNodes"))
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let image_materials = materials
        .and_then(|value| value.get("withImageTextures"))
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);

    println!(
        "blender:     {} ({})",
        blender_bin.display(),
        blender_version
    );
    println!("blend:       {blend_path}");
    println!("scene:       {selected_scene} ({scene_count} scene(s))");
    println!("floor_y:     {floor_y}");
    println!("collections: {collection_count} ({excluded_count} excluded)");
    println!("benches:     {bench_count}");
    if cutaway_nodes.is_empty() {
        println!("cutaways:    0");
    } else {
        println!(
            "cutaways:    {} ({})",
            cutaway_nodes.len(),
            cutaway_nodes.join(", ")
        );
    }
    println!("lights:      {lights_count}");
    println!("cameras:     {cameras_count}");
    println!(
        "materials:   {total_materials} ({procedural_materials} procedural, {image_materials} image-textured)"
    );
    if let Some(json_out_path) = json_out {
        println!("json_out:    {}", json_out_path.display());
    }
}

pub(super) fn print_convert_summary(
    blender_bin: &Path,
    report: &serde_json::Value,
    json_out: Option<&Path>,
) {
    let status = report
        .get("status")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("ok");
    let output_dir = report
        .get("outputDir")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let scene_name = report
        .get("sceneName")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let tris_before = report
        .get("trianglesBefore")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let tris_after = report
        .get("trianglesAfter")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let decimated = report
        .get("decimatedMeshes")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let preview_bytes = report
        .get("previewGlbBytes")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let preview_mib = report
        .get("previewGlbMiB")
        .and_then(serde_json::Value::as_f64)
        .unwrap_or(0.0);
    let meshopt = report
        .get("meshoptCompressed")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let exr_bytes = report
        .get("exrBytes")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let thumbnail_bytes = report
        .get("thumbnailBytes")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let source_format = report
        .get("sourceFormat")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let source_root = report
        .get("sourceRoot")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let layout = report.get("layout");
    let bench_count = json_array_len(layout.and_then(|value| value.get("benches")));
    let cutaway_count = json_array_len(layout.and_then(|value| value.get("cutawayGroups")));
    let topology = layout
        .and_then(|value| value.get("topology"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("unknown");

    println!("status:      {status}");
    println!("blender:     {}", blender_bin.display());
    println!("output_dir:  {output_dir}");
    println!("scene:       {scene_name}");
    println!("triangles:   {tris_before} -> {tris_after} ({decimated} decimated)");
    println!("preview_glb: {preview_mib:.3} MiB ({preview_bytes} bytes, meshopt={meshopt})");
    println!("exr_ibl:     {exr_bytes} bytes");
    println!("thumbnail:   {thumbnail_bytes} bytes");
    println!("source:      {source_format} ({source_root})");
    println!("benches:     {bench_count}");
    println!("cutaways:    {cutaway_count} (topology={topology})");
    if let Some(json_out_path) = json_out {
        println!("json_out:    {}", json_out_path.display());
    }
}

fn json_array_len(value: Option<&serde_json::Value>) -> usize {
    value
        .and_then(serde_json::Value::as_array)
        .map(Vec::len)
        .unwrap_or(0)
}
