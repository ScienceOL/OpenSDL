mod discovery;
mod output;
#[cfg(test)]
mod tests;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{bail, Context};
use clap::{Args, ValueEnum};

pub use self::discovery::resolve_blender_binary;
use self::output::{
    format_blender_failure, format_missing_report_failure, print_convert_summary,
    print_inspect_summary,
};

const BLENDER_ROOM_MODULES: &[(&str, &str)] = &[
    (
        "constants.py",
        include_str!("../../../assets/blender_room/constants.py"),
    ),
    (
        "scene_analysis.py",
        include_str!("../../../assets/blender_room/scene_analysis.py"),
    ),
    (
        "materials.py",
        include_str!("../../../assets/blender_room/materials.py"),
    ),
    (
        "lighting.py",
        include_str!("../../../assets/blender_room/lighting.py"),
    ),
    (
        "geometry.py",
        include_str!("../../../assets/blender_room/geometry.py"),
    ),
    (
        "glb_packaging.py",
        include_str!("../../../assets/blender_room/glb_packaging.py"),
    ),
    (
        "entry.py",
        include_str!("../../../assets/blender_room/entry.py"),
    ),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum RoomTopologyArg {
    Enclosed,
    Cutaway,
}

impl RoomTopologyArg {
    fn as_cli_value(self) -> &'static str {
        match self {
            RoomTopologyArg::Enclosed => "enclosed",
            RoomTopologyArg::Cutaway => "cutaway",
        }
    }
}

#[derive(Debug, Args)]
pub struct InspectBlendArgs {
    /// Path to the input Blender (.blend) scene file.
    pub blend_file: PathBuf,
    /// Explicit Blender scene name to inspect.
    #[arg(long)]
    pub scene: Option<String>,
    /// Comma-separated top-level collection names or prefixes to exclude.
    #[arg(long)]
    pub exclude_collections: Option<String>,
    /// Explicit path to the Blender 4.2+ / 5.x executable (overrides auto-discovery).
    #[arg(long)]
    pub blender: Option<PathBuf>,
    /// Optional path to write the inspect JSON report.
    #[arg(long)]
    pub json_out: Option<PathBuf>,
}

#[derive(Debug, Args)]
pub struct ConvertBlendArgs {
    /// Path to the input Blender (.blend) scene file.
    pub blend_file: PathBuf,
    /// Output directory for the generated OpenSDL v2 simulation-room package.
    #[arg(long)]
    pub output: PathBuf,
    /// Lowercase DNS slug for metadata.name.
    #[arg(long)]
    pub name: String,
    /// Human-readable room title.
    #[arg(long)]
    pub display_name: String,
    /// Optional package description for asset.yaml.
    #[arg(long)]
    pub description: Option<String>,
    /// Semantic version without leading 'v'.
    #[arg(long, default_value = "1.0.0")]
    pub version: String,
    /// Optional SPDX license expression for asset.yaml.
    #[arg(long)]
    pub license_spdx: Option<String>,
    /// Explicit Blender scene name to convert.
    #[arg(long)]
    pub scene: Option<String>,
    /// Comma-separated top-level collection names or prefixes to exclude.
    #[arg(long)]
    pub exclude_collections: Option<String>,
    /// Bake compact tileable PBR maps for procedural Cycles materials.
    #[arg(long)]
    pub bake_procedural: bool,
    /// Enable automatic exterior wall and ceiling cutaway grouping (enabled by default).
    #[arg(long, conflicts_with = "no_cutaway_auto")]
    pub cutaway_auto: bool,
    /// Disable automatic exterior wall and ceiling cutaway grouping.
    #[arg(long)]
    pub no_cutaway_auto: bool,
    /// Explicit RoomLayout topology override.
    #[arg(long, value_enum)]
    pub topology: Option<RoomTopologyArg>,
    /// Target maximum preview.glb size in MiB (in (0, 32]).
    #[arg(long)]
    pub target_max_mb: Option<f64>,
    /// Cycles render samples for interior equirectangular EXR IBL.
    #[arg(long)]
    pub ibl_samples: Option<u32>,
    /// Cycles render samples for cutaway hero thumbnail.png.
    #[arg(long)]
    pub thumbnail_samples: Option<u32>,
    /// Explicit exposureStops override.
    #[arg(long, allow_hyphen_values = true)]
    pub exposure_stops: Option<f64>,
    /// Optional JSON file overriding detected glTF Y-up bench descriptors.
    #[arg(long)]
    pub benches_json: Option<PathBuf>,
    /// Export source/room.usda (OpenUSD) as spec.source instead of source/room.gltf.
    #[arg(long)]
    pub export_usd: bool,
    /// Disable EXT_meshopt_compression during GLB export.
    #[arg(long)]
    pub no_meshopt: bool,
    /// Explicit path to the Blender 4.2+ / 5.x executable (overrides auto-discovery).
    #[arg(long)]
    pub blender: Option<PathBuf>,
    /// Optional path to write the conversion JSON report.
    #[arg(long)]
    pub json_out: Option<PathBuf>,
}

pub fn run_inspect_blend(args: InspectBlendArgs, json_output: bool) -> anyhow::Result<()> {
    validate_existing_file(&args.blend_file, "Blender scene file")?;
    let blender_bin = resolve_blender_binary(args.blender.as_deref())?;

    let (_script_dir, script_path) = write_temp_converter_package()?;
    let report_dir = tempfile::Builder::new()
        .prefix("opensdl-blend-inspect-")
        .tempdir()
        .context("create temporary directory for Blender inspect report")?;
    let temp_report_path = report_dir.path().join("inspect.json");

    let blender_args = build_inspect_blender_args(&args, &script_path, &temp_report_path);
    let report = execute_blender_report(
        &blender_bin,
        &blender_args,
        &temp_report_path,
        args.json_out.as_deref(),
    )?;

    if json_output {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        print_inspect_summary(&blender_bin, &report, args.json_out.as_deref());
    }
    Ok(())
}

pub fn run_convert_blend(args: ConvertBlendArgs, json_output: bool) -> anyhow::Result<()> {
    validate_existing_file(&args.blend_file, "Blender scene file")?;
    if let Some(benches_path) = args.benches_json.as_deref() {
        validate_existing_file(benches_path, "--benches-json file")?;
    }
    let blender_bin = resolve_blender_binary(args.blender.as_deref())?;

    let (_script_dir, script_path) = write_temp_converter_package()?;
    let report_dir = tempfile::Builder::new()
        .prefix("opensdl-blend-convert-")
        .tempdir()
        .context("create temporary directory for Blender convert report")?;
    let temp_report_path = report_dir.path().join("convert.json");

    let blender_args = build_convert_blender_args(&args, &script_path, &temp_report_path);
    let report = execute_blender_report(
        &blender_bin,
        &blender_args,
        &temp_report_path,
        args.json_out.as_deref(),
    )?;

    if json_output {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        print_convert_summary(&blender_bin, &report, args.json_out.as_deref());
    }
    Ok(())
}

fn build_inspect_blender_args(
    args: &InspectBlendArgs,
    script_path: &Path,
    json_out_path: &Path,
) -> Vec<OsString> {
    let mut command_args = build_blender_base_args(&args.blend_file, script_path);
    command_args.push(OsString::from("--inspect"));
    command_args.push(OsString::from("--json-out"));
    command_args.push(json_out_path.as_os_str().to_os_string());
    if let Some(scene_name) = args.scene.as_deref() {
        command_args.push(OsString::from("--scene"));
        command_args.push(OsString::from(scene_name));
    }
    if let Some(excluded) = args.exclude_collections.as_deref() {
        command_args.push(OsString::from("--exclude-collections"));
        command_args.push(OsString::from(excluded));
    }
    command_args
}

fn build_convert_blender_args(
    args: &ConvertBlendArgs,
    script_path: &Path,
    json_out_path: &Path,
) -> Vec<OsString> {
    let mut command_args = build_blender_base_args(&args.blend_file, script_path);
    command_args.push(OsString::from("--convert"));
    command_args.push(OsString::from("--output"));
    command_args.push(args.output.as_os_str().to_os_string());
    command_args.push(OsString::from("--name"));
    command_args.push(OsString::from(&args.name));
    command_args.push(OsString::from("--display-name"));
    command_args.push(OsString::from(&args.display_name));
    command_args.push(OsString::from("--version"));
    command_args.push(OsString::from(&args.version));
    command_args.push(OsString::from("--json-out"));
    command_args.push(json_out_path.as_os_str().to_os_string());

    if let Some(description) = args.description.as_deref() {
        command_args.push(OsString::from("--description"));
        command_args.push(OsString::from(description));
    }
    if let Some(license_spdx) = args.license_spdx.as_deref() {
        command_args.push(OsString::from("--license-spdx"));
        command_args.push(OsString::from(license_spdx));
    }
    if let Some(scene_name) = args.scene.as_deref() {
        command_args.push(OsString::from("--scene"));
        command_args.push(OsString::from(scene_name));
    }
    if let Some(excluded) = args.exclude_collections.as_deref() {
        command_args.push(OsString::from("--exclude-collections"));
        command_args.push(OsString::from(excluded));
    }
    if args.bake_procedural {
        command_args.push(OsString::from("--bake-procedural"));
    }
    if args.no_cutaway_auto {
        command_args.push(OsString::from("--no-cutaway-auto"));
    } else {
        command_args.push(OsString::from("--cutaway-auto"));
    }
    if let Some(topology) = args.topology {
        command_args.push(OsString::from("--topology"));
        command_args.push(OsString::from(topology.as_cli_value()));
    }
    if let Some(target_max_mb) = args.target_max_mb {
        command_args.push(OsString::from("--target-max-mb"));
        command_args.push(OsString::from(target_max_mb.to_string()));
    }
    if let Some(ibl_samples) = args.ibl_samples {
        command_args.push(OsString::from("--ibl-samples"));
        command_args.push(OsString::from(ibl_samples.to_string()));
    }
    if let Some(thumbnail_samples) = args.thumbnail_samples {
        command_args.push(OsString::from("--thumbnail-samples"));
        command_args.push(OsString::from(thumbnail_samples.to_string()));
    }
    if let Some(exposure_stops) = args.exposure_stops {
        command_args.push(OsString::from("--exposure-stops"));
        command_args.push(OsString::from(exposure_stops.to_string()));
    }
    if let Some(benches_path) = args.benches_json.as_deref() {
        command_args.push(OsString::from("--benches-json"));
        command_args.push(benches_path.as_os_str().to_os_string());
    }
    if args.export_usd {
        command_args.push(OsString::from("--export-usd"));
    }
    if args.no_meshopt {
        command_args.push(OsString::from("--no-meshopt"));
    }
    command_args
}

fn build_blender_base_args(blend_file: &Path, script_path: &Path) -> Vec<OsString> {
    vec![
        OsString::from("--background"),
        blend_file.as_os_str().to_os_string(),
        OsString::from("--python-exit-code"),
        OsString::from("1"),
        OsString::from("--python"),
        script_path.as_os_str().to_os_string(),
        OsString::from("--"),
    ]
}

fn write_temp_converter_package() -> anyhow::Result<(tempfile::TempDir, PathBuf)> {
    let script_dir = tempfile::Builder::new()
        .prefix("opensdl-blend-room-")
        .tempdir()
        .context("create temporary Blender converter directory")?;
    for (filename, contents) in BLENDER_ROOM_MODULES {
        std::fs::write(script_dir.path().join(filename), contents.as_bytes())
            .with_context(|| format!("write temporary Blender converter module {filename}"))?;
    }
    let entry_path = script_dir.path().join("entry.py");
    Ok((script_dir, entry_path))
}

fn execute_blender_report(
    blender_bin: &Path,
    blender_args: &[OsString],
    temp_report_path: &Path,
    user_json_out: Option<&Path>,
) -> anyhow::Result<serde_json::Value> {
    let output = Command::new(blender_bin)
        .args(blender_args)
        .output()
        .with_context(|| format!("failed to launch Blender at {}", blender_bin.display()))?;

    if !output.status.success() {
        return Err(format_blender_failure(
            blender_bin,
            output.status,
            &output.stdout,
            &output.stderr,
        ));
    }

    if !temp_report_path.is_file() {
        return Err(format_missing_report_failure(
            blender_bin,
            &output.stdout,
            &output.stderr,
        ));
    }

    let raw_report = std::fs::read_to_string(temp_report_path).with_context(|| {
        format!(
            "read Blender JSON report from {}",
            temp_report_path.display()
        )
    })?;
    let report: serde_json::Value =
        serde_json::from_str(&raw_report).context("parse Blender JSON report")?;

    if let Some(json_out_path) = user_json_out {
        if let Some(parent_dir) = json_out_path.parent() {
            if !parent_dir.as_os_str().is_empty() {
                std::fs::create_dir_all(parent_dir).with_context(|| {
                    format!(
                        "create parent directory for --json-out {}",
                        json_out_path.display()
                    )
                })?;
            }
        }
        let formatted = serde_json::to_string_pretty(&report)?;
        std::fs::write(json_out_path, format!("{formatted}\n"))
            .with_context(|| format!("write --json-out report to {}", json_out_path.display()))?;
    }

    Ok(report)
}

fn validate_existing_file(path: &Path, label: &str) -> anyhow::Result<()> {
    if !path.exists() {
        bail!("{label} does not exist: {}", path.display());
    }
    if !path.is_file() {
        bail!("{label} is not a file: {}", path.display());
    }
    Ok(())
}
