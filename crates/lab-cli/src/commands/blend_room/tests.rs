use super::discovery::{
    parse_blender_dir_version, path_blender_executable_names, resolve_blender_binary_with_env,
    BlenderDiscoveryEnv, BlenderVersionKey,
};
use super::output::format_output_tail;
use super::*;
use crate::commands::sim::{RoomCommand, SimCommand};
use clap::Parser;

fn create_dummy_executable(path: &Path) {
    if let Some(parent_dir) = path.parent() {
        std::fs::create_dir_all(parent_dir).expect("create parent directories");
    }
    std::fs::write(path, b"dummy").expect("write dummy executable");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(path).expect("metadata").permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(path, perms).expect("set executable bit");
    }
}

fn strings_from_os(values: &[OsString]) -> Vec<String> {
    values
        .iter()
        .map(|value| value.to_string_lossy().into_owned())
        .collect()
}

#[test]
fn blender_version_parsing_and_numeric_sorting() {
    let mut parsed: Vec<BlenderVersionKey> = [
        "Blender",
        "Blender 4.2",
        "Blender 4.10",
        "Blender 5.3 Beta",
        "Blender 5.3",
        "Blender 5.3.1",
        "BlenderManual",
        "NotBlender 9.0",
    ]
    .into_iter()
    .filter_map(parse_blender_dir_version)
    .collect();

    parsed.sort();
    let ordered_names: Vec<&str> = parsed.iter().map(|key| key.raw_name.as_str()).collect();
    assert_eq!(
        ordered_names,
        vec![
            "Blender",
            "Blender 4.2",
            "Blender 4.10",
            "Blender 5.3 Beta",
            "Blender 5.3",
            "Blender 5.3.1",
        ]
    );
}

#[test]
fn windows_discovery_prefers_highest_numeric_blender_version() {
    let temp_dir = tempfile::tempdir().expect("tempdir");
    let root_primary = temp_dir
        .path()
        .join("ProgramFiles")
        .join("Blender Foundation");
    let root_secondary = temp_dir
        .path()
        .join("LocalAppData")
        .join("Programs")
        .join("Blender Foundation");

    let blender_42 = root_primary.join("Blender 4.2").join("blender.exe");
    let blender_410 = root_secondary.join("Blender 4.10").join("blender.exe");
    let blender_53 = root_primary.join("Blender 5.3").join("blender.exe");
    let empty_60 = root_primary.join("Blender 6.0");

    create_dummy_executable(&blender_42);
    create_dummy_executable(&blender_410);
    create_dummy_executable(&blender_53);
    std::fs::create_dir_all(&empty_60).expect("create empty version dir");

    let env = BlenderDiscoveryEnv {
        windows_roots: vec![root_primary, root_secondary],
        ..BlenderDiscoveryEnv::default()
    };

    let resolved = resolve_blender_binary_with_env(None, &env).expect("resolve windows install");
    assert_eq!(resolved, blender_53);
}

#[test]
fn macos_and_linux_standard_candidates_resolve_cleanly() {
    let temp_dir = tempfile::tempdir().expect("tempdir");
    let mac_apps = temp_dir.path().join("Applications");
    let mac_v42 = mac_apps.join("Blender 4.2.app/Contents/MacOS/Blender");
    let mac_v53 = mac_apps.join("Blender 5.3.app/Contents/MacOS/Blender");
    create_dummy_executable(&mac_v42);
    create_dummy_executable(&mac_v53);

    let mac_env = BlenderDiscoveryEnv {
        macos_app_roots: vec![mac_apps],
        ..BlenderDiscoveryEnv::default()
    };
    assert_eq!(
        resolve_blender_binary_with_env(None, &mac_env).expect("resolve macos bundle"),
        mac_v53
    );

    let linux_snap = temp_dir.path().join("snap/bin/blender");
    create_dummy_executable(&linux_snap);
    let linux_env = BlenderDiscoveryEnv {
        linux_candidates: vec![temp_dir.path().join("usr/bin/blender"), linux_snap.clone()],
        ..BlenderDiscoveryEnv::default()
    };
    assert_eq!(
        resolve_blender_binary_with_env(None, &linux_env).expect("resolve linux candidate"),
        linux_snap
    );
}

#[test]
fn discovery_precedence_respects_explicit_env_path_and_standard_dirs() {
    let temp_dir = tempfile::tempdir().expect("tempdir");
    let explicit_bin = temp_dir.path().join("explicit").join("blender.exe");
    let env_bin = temp_dir.path().join("env").join("blender.exe");
    let path_dir = temp_dir.path().join("on-path");
    let path_bin = path_dir.join(path_blender_executable_names()[0]);
    let windows_root = temp_dir.path().join("Blender Foundation");
    let standard_bin = windows_root.join("Blender 5.3").join("blender.exe");

    create_dummy_executable(&explicit_bin);
    create_dummy_executable(&env_bin);
    create_dummy_executable(&path_bin);
    create_dummy_executable(&standard_bin);

    let joined_path = std::env::join_paths([&path_dir]).expect("join PATH");
    let full_env = BlenderDiscoveryEnv {
        blender_bin: Some(env_bin.as_os_str().to_os_string()),
        path_var: Some(joined_path.clone()),
        windows_roots: vec![windows_root.clone()],
        ..BlenderDiscoveryEnv::default()
    };

    assert_eq!(
        resolve_blender_binary_with_env(Some(&explicit_bin), &full_env).unwrap(),
        explicit_bin
    );
    assert_eq!(
        resolve_blender_binary_with_env(None, &full_env).unwrap(),
        env_bin
    );

    let path_env = BlenderDiscoveryEnv {
        blender_bin: Some(OsString::from("   ")),
        path_var: Some(joined_path),
        windows_roots: vec![windows_root.clone()],
        ..BlenderDiscoveryEnv::default()
    };
    assert_eq!(
        resolve_blender_binary_with_env(None, &path_env).unwrap(),
        path_bin
    );

    let standard_env = BlenderDiscoveryEnv {
        windows_roots: vec![windows_root],
        ..BlenderDiscoveryEnv::default()
    };
    assert_eq!(
        resolve_blender_binary_with_env(None, &standard_env).unwrap(),
        standard_bin
    );

    let missing_explicit = temp_dir.path().join("does-not-exist");
    let explicit_error =
        resolve_blender_binary_with_env(Some(&missing_explicit), &full_env).unwrap_err();
    assert!(explicit_error.to_string().contains("--blender"));

    let missing_env = BlenderDiscoveryEnv {
        blender_bin: Some(missing_explicit.as_os_str().to_os_string()),
        ..BlenderDiscoveryEnv::default()
    };
    let env_error = resolve_blender_binary_with_env(None, &missing_env).unwrap_err();
    assert!(env_error.to_string().contains("BLENDER_BIN"));

    let empty_env = BlenderDiscoveryEnv::default();
    let not_found = resolve_blender_binary_with_env(None, &empty_env).unwrap_err();
    let not_found_text = not_found.to_string();
    assert!(not_found_text.contains("Blender 4.2+"));
    assert!(not_found_text.contains("--blender"));
    assert!(not_found_text.contains("BLENDER_BIN"));
}

#[test]
fn inspect_blend_argument_construction_matches_script_contract() {
    let args = InspectBlendArgs {
        blend_file: PathBuf::from("scene/lab.blend"),
        scene: Some("Lab 516".to_owned()),
        exclude_collections: Some("Studio,Helper".to_owned()),
        blender: None,
        json_out: Some(PathBuf::from("out/inspect.json")),
    };
    let built = build_inspect_blender_args(
        &args,
        Path::new("tmp/converter.py"),
        Path::new("tmp/report.json"),
    );
    assert_eq!(
        strings_from_os(&built),
        vec![
            "--background",
            "scene/lab.blend",
            "--python-exit-code",
            "1",
            "--python",
            "tmp/converter.py",
            "--",
            "--inspect",
            "--json-out",
            "tmp/report.json",
            "--scene",
            "Lab 516",
            "--exclude-collections",
            "Studio,Helper",
        ]
    );
}

#[test]
fn convert_blend_argument_construction_handles_defaults_and_all_flags() {
    let default_args = ConvertBlendArgs {
        blend_file: PathBuf::from("scene/lab.blend"),
        output: PathBuf::from("out/pkg"),
        name: "lab-516".to_owned(),
        display_name: "Lab 516".to_owned(),
        description: None,
        version: "1.0.0".to_owned(),
        license_spdx: None,
        scene: None,
        exclude_collections: None,
        bake_procedural: false,
        cutaway_auto: false,
        no_cutaway_auto: false,
        topology: None,
        target_max_mb: None,
        ibl_samples: None,
        thumbnail_samples: None,
        exposure_stops: None,
        benches_json: None,
        export_usd: false,
        no_meshopt: false,
        blender: None,
        json_out: None,
    };
    let built_default = build_convert_blender_args(
        &default_args,
        Path::new("tmp/converter.py"),
        Path::new("tmp/convert.json"),
    );
    assert_eq!(
        strings_from_os(&built_default),
        vec![
            "--background",
            "scene/lab.blend",
            "--python-exit-code",
            "1",
            "--python",
            "tmp/converter.py",
            "--",
            "--convert",
            "--output",
            "out/pkg",
            "--name",
            "lab-516",
            "--display-name",
            "Lab 516",
            "--version",
            "1.0.0",
            "--json-out",
            "tmp/convert.json",
            "--cutaway-auto",
        ]
    );

    let full_args = ConvertBlendArgs {
        blend_file: PathBuf::from("scene/lab.blend"),
        output: PathBuf::from("out/pkg"),
        name: "lab-516".to_owned(),
        display_name: "Lab 516".to_owned(),
        description: Some("Wet chemistry suite".to_owned()),
        version: "2.1.0".to_owned(),
        license_spdx: Some("MIT".to_owned()),
        scene: Some("Lab 516".to_owned()),
        exclude_collections: Some("Studio,Cameras".to_owned()),
        bake_procedural: true,
        cutaway_auto: false,
        no_cutaway_auto: true,
        topology: Some(RoomTopologyArg::Cutaway),
        target_max_mb: Some(18.5),
        ibl_samples: Some(48),
        thumbnail_samples: Some(16),
        exposure_stops: Some(-1.25),
        benches_json: Some(PathBuf::from("benches.json")),
        export_usd: true,
        no_meshopt: true,
        blender: Some(PathBuf::from("/opt/blender")),
        json_out: Some(PathBuf::from("report.json")),
    };
    let built_full = build_convert_blender_args(
        &full_args,
        Path::new("tmp/converter.py"),
        Path::new("tmp/convert.json"),
    );
    assert_eq!(
        strings_from_os(&built_full),
        vec![
            "--background",
            "scene/lab.blend",
            "--python-exit-code",
            "1",
            "--python",
            "tmp/converter.py",
            "--",
            "--convert",
            "--output",
            "out/pkg",
            "--name",
            "lab-516",
            "--display-name",
            "Lab 516",
            "--version",
            "2.1.0",
            "--json-out",
            "tmp/convert.json",
            "--description",
            "Wet chemistry suite",
            "--license-spdx",
            "MIT",
            "--scene",
            "Lab 516",
            "--exclude-collections",
            "Studio,Cameras",
            "--bake-procedural",
            "--no-cutaway-auto",
            "--topology",
            "cutaway",
            "--target-max-mb",
            "18.5",
            "--ibl-samples",
            "48",
            "--thumbnail-samples",
            "16",
            "--exposure-stops",
            "-1.25",
            "--benches-json",
            "benches.json",
            "--export-usd",
            "--no-meshopt",
        ]
    );
}

#[test]
fn cli_parses_inspect_and_convert_blend_flags_including_global_json() {
    let parsed_inspect = crate::Cli::try_parse_from([
        "lab",
        "sim",
        "room",
        "inspect-blend",
        "room.blend",
        "--scene",
        "Lab 516",
        "--exclude-collections",
        "Studio,Lights",
        "--blender",
        "C:/Blender/blender.exe",
        "--json-out",
        "inspect.json",
        "--json",
    ])
    .expect("parse inspect-blend");
    match parsed_inspect.command {
        crate::Command::Sim(sim_args) => {
            assert!(sim_args.json);
            match sim_args.command {
                SimCommand::Room {
                    command: RoomCommand::InspectBlend(inspect_args),
                } => {
                    assert_eq!(inspect_args.blend_file, PathBuf::from("room.blend"));
                    assert_eq!(inspect_args.scene.as_deref(), Some("Lab 516"));
                    assert_eq!(
                        inspect_args.exclude_collections.as_deref(),
                        Some("Studio,Lights")
                    );
                    assert_eq!(
                        inspect_args.blender,
                        Some(PathBuf::from("C:/Blender/blender.exe"))
                    );
                    assert_eq!(inspect_args.json_out, Some(PathBuf::from("inspect.json")));
                }
                other => panic!("unexpected sim command parsed: {other:?}"),
            }
        }
        _ => panic!("expected Sim command"),
    }

    let parsed_convert = crate::Cli::try_parse_from([
        "lab",
        "sim",
        "--json",
        "room",
        "convert-blend",
        "room.blend",
        "--output",
        "./pkg",
        "--name",
        "lab-516",
        "--display-name",
        "Lab 516",
        "--version",
        "1.2.3",
        "--scene",
        "Lab 516",
        "--exclude-collections",
        "Studio",
        "--bake-procedural",
        "--no-cutaway-auto",
        "--target-max-mb",
        "20.5",
        "--ibl-samples",
        "64",
        "--thumbnail-samples",
        "32",
        "--exposure-stops",
        "-0.75",
        "--benches-json",
        "benches.json",
        "--export-usd",
        "--blender",
        "/usr/bin/blender",
        "--json-out",
        "convert.json",
    ])
    .expect("parse convert-blend");
    match parsed_convert.command {
        crate::Command::Sim(sim_args) => {
            assert!(sim_args.json);
            match sim_args.command {
                SimCommand::Room {
                    command: RoomCommand::ConvertBlend(convert_args),
                } => {
                    assert_eq!(convert_args.blend_file, PathBuf::from("room.blend"));
                    assert_eq!(convert_args.output, PathBuf::from("./pkg"));
                    assert_eq!(convert_args.name, "lab-516");
                    assert_eq!(convert_args.display_name, "Lab 516");
                    assert_eq!(convert_args.version, "1.2.3");
                    assert_eq!(convert_args.scene.as_deref(), Some("Lab 516"));
                    assert_eq!(convert_args.exclude_collections.as_deref(), Some("Studio"));
                    assert!(convert_args.bake_procedural);
                    assert!(convert_args.no_cutaway_auto);
                    assert_eq!(convert_args.target_max_mb, Some(20.5));
                    assert_eq!(convert_args.ibl_samples, Some(64));
                    assert_eq!(convert_args.thumbnail_samples, Some(32));
                    assert_eq!(convert_args.exposure_stops, Some(-0.75));
                    assert_eq!(
                        convert_args.benches_json,
                        Some(PathBuf::from("benches.json"))
                    );
                    assert!(convert_args.export_usd);
                    assert_eq!(
                        convert_args.blender,
                        Some(PathBuf::from("/usr/bin/blender"))
                    );
                    assert_eq!(convert_args.json_out, Some(PathBuf::from("convert.json")));
                }
                other => panic!("unexpected sim command parsed: {other:?}"),
            }
        }
        _ => panic!("expected Sim command"),
    }
}

#[test]
fn output_tail_retains_final_diagnostic_lines() {
    let lines: Vec<String> = (1..=60)
        .map(|line_num| format!("line-{line_num}"))
        .collect();
    let joined = lines.join("\n");
    let tail = format_output_tail(joined.as_bytes());
    assert!(!tail.contains("line-1\n"));
    assert!(tail.contains("line-21"));
    assert!(tail.ends_with("line-60"));
}
