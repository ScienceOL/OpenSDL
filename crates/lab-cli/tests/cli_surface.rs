use std::process::Command;

#[test]
fn help_identifies_lab_as_the_user_facing_cli() {
    let output = Command::new(env!("CARGO_BIN_EXE_lab"))
        .arg("--help")
        .output()
        .expect("run lab --help");

    assert!(output.status.success());
    let stdout = String::from_utf8(output.stdout).expect("help output is UTF-8");
    assert!(stdout.contains("OpenSDL command-line interface"));
    assert!(stdout.contains("Usage: lab"));
    assert!(stdout.contains("validate"));
    assert!(stdout.contains("pack"));
    assert!(stdout.contains("inspect"));
    assert!(stdout.contains("push"));
    assert!(stdout.contains("pull"));
    assert!(stdout.contains("daemon"));
    assert!(stdout.contains("build"));
    assert!(stdout.contains("split"));
    assert!(stdout.contains("sim"));
}

#[test]
fn account_membership_mutation_requires_the_explicit_local_instance() {
    let lab = || {
        let mut command = Command::new(env!("CARGO_BIN_EXE_lab"));
        for option in ["OSDL_INSTANCE", "OSDL_ENDPOINT", "OSDL_AUTH_TOKEN"] {
            command.env_remove(option);
        }
        command.args(["auth", "account", "grant", "member", "--role", "viewer"]);
        command
    };
    let missing = lab().output().expect("run account grant");
    assert!(!missing.status.success());
    assert!(String::from_utf8_lossy(&missing.stderr).contains("requires --instance"));

    let remote = lab()
        .args([
            "--instance",
            "lab",
            "--endpoint",
            "http://198.51.100.1:50051",
        ])
        .output()
        .expect("run account grant with endpoint");
    assert!(!remote.status.success());
    assert!(String::from_utf8_lossy(&remote.stderr).contains("on the laboratory host"));
}

#[test]
fn sim_room_blend_subcommands_expose_expected_cli_surface() {
    let room_help = Command::new(env!("CARGO_BIN_EXE_lab"))
        .args(["sim", "room", "--help"])
        .output()
        .expect("run lab sim room --help");
    assert!(room_help.status.success());
    let room_stdout = String::from_utf8(room_help.stdout).expect("UTF-8 help");
    assert!(room_stdout.contains("resolve"));
    assert!(room_stdout.contains("import"));
    assert!(room_stdout.contains("inspect-blend"));
    assert!(room_stdout.contains("convert-blend"));

    let inspect_help = Command::new(env!("CARGO_BIN_EXE_lab"))
        .args(["sim", "room", "inspect-blend", "--help"])
        .output()
        .expect("run lab sim room inspect-blend --help");
    assert!(inspect_help.status.success());
    let inspect_stdout = String::from_utf8(inspect_help.stdout).expect("UTF-8 help");
    for expected_flag in [
        "--scene",
        "--exclude-collections",
        "--blender",
        "--json-out",
        "--json",
    ] {
        assert!(
            inspect_stdout.contains(expected_flag),
            "inspect-blend help missing {expected_flag}: {inspect_stdout}"
        );
    }

    let convert_help = Command::new(env!("CARGO_BIN_EXE_lab"))
        .args(["sim", "room", "convert-blend", "--help"])
        .output()
        .expect("run lab sim room convert-blend --help");
    assert!(convert_help.status.success());
    let convert_stdout = String::from_utf8(convert_help.stdout).expect("UTF-8 help");
    for expected_flag in [
        "--output",
        "--name",
        "--display-name",
        "--version",
        "--scene",
        "--exclude-collections",
        "--bake-procedural",
        "--no-cutaway-auto",
        "--target-max-mb",
        "--ibl-samples",
        "--thumbnail-samples",
        "--exposure-stops",
        "--benches-json",
        "--export-usd",
        "--blender",
        "--json-out",
        "--json",
    ] {
        assert!(
            convert_stdout.contains(expected_flag),
            "convert-blend help missing {expected_flag}: {convert_stdout}"
        );
    }
}

#[test]
fn sim_room_blend_commands_fail_locally_without_requiring_grpc_server() {
    let temp_dir = tempfile::tempdir().expect("tempdir");
    let missing_blend = temp_dir.path().join("missing.blend");
    let dummy_blend = temp_dir.path().join("dummy.blend");
    std::fs::write(&dummy_blend, b"dummy").expect("write dummy blend");
    let missing_blender = temp_dir.path().join("no-such-blender.exe");

    let missing_file_output = Command::new(env!("CARGO_BIN_EXE_lab"))
        .env_remove("OSDL_ENDPOINT")
        .env_remove("OSDL_INSTANCE")
        .env_remove("OSDL_AUTH_TOKEN")
        .args([
            "sim",
            "room",
            "inspect-blend",
            missing_blend.to_str().unwrap(),
            "--json",
        ])
        .output()
        .expect("run inspect-blend with missing file");
    assert!(!missing_file_output.status.success());
    let missing_stderr = String::from_utf8_lossy(&missing_file_output.stderr);
    assert!(
        missing_stderr.contains("Blender scene file does not exist"),
        "unexpected stderr: {missing_stderr}"
    );

    let bad_blender_output = Command::new(env!("CARGO_BIN_EXE_lab"))
        .env_remove("OSDL_ENDPOINT")
        .env_remove("OSDL_INSTANCE")
        .env_remove("OSDL_AUTH_TOKEN")
        .args([
            "sim",
            "room",
            "convert-blend",
            dummy_blend.to_str().unwrap(),
            "--output",
            temp_dir.path().join("out").to_str().unwrap(),
            "--name",
            "lab-516",
            "--display-name",
            "Lab 516",
            "--blender",
            missing_blender.to_str().unwrap(),
            "--json",
        ])
        .output()
        .expect("run convert-blend with invalid --blender");
    assert!(!bad_blender_output.status.success());
    let bad_blender_stderr = String::from_utf8_lossy(&bad_blender_output.stderr);
    assert!(
        bad_blender_stderr.contains("explicit --blender executable does not exist"),
        "unexpected stderr: {bad_blender_stderr}"
    );
}
