use std::path::PathBuf;

use clap::{Args, ValueEnum};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum ValidateTarget {
    Generic,
    SimulationRoom,
}

#[derive(Debug, Args)]
pub struct ValidateArgs {
    /// Portable virtual-asset directory containing asset.yaml.
    pub directory: PathBuf,
    /// Validation target profile.
    #[arg(long, value_enum, default_value_t = ValidateTarget::Generic)]
    pub target: ValidateTarget,
    /// Emit a machine-readable validation report.
    #[arg(long)]
    pub json: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SimulationRoomValidationOutput {
    valid: bool,
    target: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    report: Option<opensdl_assets::RoomValidationReport>,
    issues: Vec<opensdl_assets::RoomValidationIssue>,
}

pub fn run(args: ValidateArgs) -> anyhow::Result<()> {
    match args.target {
        ValidateTarget::Generic => run_generic(&args),
        ValidateTarget::SimulationRoom => run_simulation_room(&args),
    }
}

fn run_generic(args: &ValidateArgs) -> anyhow::Result<()> {
    let report = osdl_server::simulation_validation::validate_directory(&args.directory)?;
    if args.json {
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(());
    }
    if let Some(dynamic) = report.dynamic {
        println!(
            "{} {} ({}): {} actions, {} observations, {:.2} simulated seconds",
            report.name,
            report.version,
            dynamic.engine,
            dynamic.actions_executed,
            dynamic.observations_checked,
            dynamic.simulated_seconds
        );
    } else if let Some(runtime) = report.runtime {
        println!(
            "{} {} ({runtime} runtime admitted; no instrument model conformance)",
            report.name, report.version
        );
    } else {
        println!(
            "{} {} (static asset; no runtime)",
            report.name, report.version
        );
    }
    Ok(())
}

fn run_simulation_room(args: &ValidateArgs) -> anyhow::Result<()> {
    match opensdl_assets::validate_simulation_room_package(&args.directory) {
        Ok(report) => {
            if args.json {
                let payload = SimulationRoomValidationOutput {
                    valid: true,
                    target: "simulation-room",
                    report: Some(report),
                    issues: Vec::new(),
                };
                println!("{}", serde_json::to_string_pretty(&payload)?);
                return Ok(());
            }
            println!(
                "{} {} (simulation-room valid: {} bytes, {} bench(es), topology={:?}, lighting={:?})",
                report.name,
                report.version,
                report.preview_bytes,
                report.layout.benches.len(),
                report.layout.topology,
                report.layout.lighting_mode
            );
            Ok(())
        }
        Err(issues) => {
            let summary = issues
                .iter()
                .map(|issue| format!("[{}] {}", issue.code, issue.message))
                .collect::<Vec<_>>()
                .join("; ");
            if args.json {
                let payload = SimulationRoomValidationOutput {
                    valid: false,
                    target: "simulation-room",
                    report: None,
                    issues,
                };
                println!("{}", serde_json::to_string_pretty(&payload)?);
                return Err(anyhow::anyhow!(
                    "simulation-room validation failed: {summary}"
                ));
            }
            Err(anyhow::anyhow!(
                "simulation-room validation failed: {summary}"
            ))
        }
    }
}
