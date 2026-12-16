use super::*;

fn update(name: &str, description: &str, revision: &str) -> pb::UpdateLabProfileRequest {
    update_with_icon(name, description, revision, "")
}

fn update_with_icon(
    name: &str,
    description: &str,
    revision: &str,
    icon: &str,
) -> pb::UpdateLabProfileRequest {
    pb::UpdateLabProfileRequest {
        name: name.into(),
        description: description.into(),
        revision: revision.into(),
        icon: icon.into(),
    }
}

fn encode_data_url(mime: &str, bytes: &[u8]) -> String {
    format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

fn sample_png(total_bytes: usize) -> Vec<u8> {
    let mut bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    bytes.resize(total_bytes, 0x42);
    bytes
}

fn sample_webp(total_bytes: usize) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(total_bytes);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&[0x24, 0x00, 0x00, 0x00]);
    bytes.extend_from_slice(b"WEBP");
    bytes.resize(total_bytes, 0x2A);
    bytes
}

fn sample_jpeg(total_bytes: usize) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE0];
    bytes.resize(total_bytes, 0x11);
    bytes
}

#[tokio::test]
async fn concurrent_writes_allow_one_revision_then_reload_the_winner() {
    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let original = store.snapshot(true);
    let other = Store::open(data.path(), "another", Some("Optics Lab"))
        .unwrap()
        .snapshot(true);
    assert_ne!(original.revision, other.revision);
    assert_eq!(
        store
            .clone()
            .update(update("Wrong lab", "", &other.revision), None)
            .await
            .unwrap_err()
            .code(),
        tonic::Code::Aborted
    );
    let (first, second) = tokio::join!(
        store.clone().update(
            update(" Optics North ", "Imaging\nand spectra", &original.revision),
            None
        ),
        store.clone().update(
            update("Optics South", "Microscopy", &original.revision),
            None
        ),
    );
    let winner = match (first, second) {
        (Ok((saved, _)), Err(error)) | (Err(error), Ok((saved, _))) => {
            assert_eq!(error.code(), tonic::Code::Aborted);
            saved
        }
        _ => panic!("exactly one competing writer must succeed"),
    };
    assert_ne!(winner.revision, original.revision);
    assert_eq!(store.snapshot(true), winner);
    drop(store);

    let restarted = Arc::new(Store::open(data.path(), "optics", Some("New startup name")).unwrap());
    assert_eq!(restarted.snapshot(true), winner);
    assert_eq!(
        restarted
            .clone()
            .update(
                update(&winner.name, &winner.description, &winner.revision),
                None
            )
            .await
            .unwrap()
            .0,
        winner
    );
    let (replaced, _) = restarted
        .clone()
        .update(
            pb::UpdateLabProfileRequest {
                name: " Optics East ".into(),
                description: "Laser\nimaging".into(),
                revision: winner.revision.clone(),
                icon: "microscope".into(),
            },
            None,
        )
        .await
        .unwrap();
    assert_eq!(replaced.name, "Optics East");
    assert_eq!(replaced.description, "Laser\nimaging");
    assert_eq!(replaced.icon, "microscope");
    assert_ne!(replaced.revision, winner.revision);
    drop(restarted);
    assert_eq!(
        Store::open(data.path(), "optics", None)
            .unwrap()
            .snapshot(true),
        replaced
    );
}

#[tokio::test]
async fn text_limits_count_unicode_characters_and_reject_control_characters() {
    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let original = store.snapshot(true);
    for (name, description) in [
        (" ".to_owned(), String::new()),
        ("Lab\u{2028}name".to_owned(), String::new()),
        ("镜".repeat(129), String::new()),
        ("Lab".to_owned(), "镜".repeat(501)),
        ("Lab".to_owned(), "bad\0description".to_owned()),
    ] {
        let error = store
            .clone()
            .update(update(&name, &description, &original.revision), None)
            .await
            .unwrap_err();
        assert_eq!(error.code(), tonic::Code::InvalidArgument);
    }
    assert_eq!(store.snapshot(true), original);
    let bad_icon = store
        .clone()
        .update(
            pb::UpdateLabProfileRequest {
                name: "Lab".into(),
                description: String::new(),
                revision: original.revision.clone(),
                icon: "unknown-icon".into(),
            },
            None,
        )
        .await
        .unwrap_err();
    assert_eq!(bad_icon.code(), tonic::Code::InvalidArgument);
    let name = "镜".repeat(128);
    let description = format!("{}\n", "镜".repeat(499));
    let (saved, _) = store
        .update(update(&name, &description, &original.revision), None)
        .await
        .unwrap();
    assert_eq!(saved.name, name);
    assert_eq!(saved.description, description);
}

#[tokio::test]
async fn failure_before_publication_keeps_the_cached_revision() {
    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let original = store.snapshot(true);
    std::fs::create_dir(&store.path).unwrap();
    let error = store
        .clone()
        .update(update("Changed", "", &original.revision), None)
        .await
        .unwrap_err();
    assert_eq!(error.code(), tonic::Code::Internal);
    assert_eq!(store.snapshot(true), original);
}

#[test]
fn one_live_owner_per_profile_even_for_an_aliased_directory() {
    let data = tempfile::tempdir().unwrap();
    let live = Store::open(data.path(), "optics", Some("Live")).unwrap();
    assert!(Store::open(&data.path().join("."), "optics", Some("Other")).is_err());
    drop(live);
    assert!(Store::open(data.path(), "optics", Some("Restarted")).is_ok());
}

#[tokio::test]
async fn differently_cased_instances_keep_separate_saved_profiles() {
    let data = tempfile::tempdir().unwrap();
    let upper = Arc::new(Store::open(data.path(), "OPTICS", Some("Upper")).unwrap());
    let initial = upper.snapshot(true);
    upper
        .update(update("Upper saved", "", &initial.revision), None)
        .await
        .unwrap();
    let lower = Store::open(data.path(), "optics", Some("Lower")).unwrap();
    assert_eq!(lower.snapshot(true).name, "Lower");
}

#[test]
fn derived_name_keeps_the_host_prefix_within_the_display_limit() {
    assert_eq!(
        hostname_display_name(&"镜".repeat(200), "instrument"),
        "镜".repeat(128)
    );
    assert_eq!(
        hostname_display_name("host.example", "instrument"),
        "host.example"
    );
    assert_eq!(hostname_display_name("", "instrument"), "instrument");
}

#[tokio::test]
async fn a_queued_edit_holds_its_resource_and_checks_its_authority_before_publication() {
    use crate::authorization::lease::Lease;

    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let original = store.snapshot(true);
    let writer = store.writer.lock().await;
    let lease = Lease::grant(osdl_auth::now() + 300);
    let edit = store.clone().update(
        update("Delayed", "", &original.revision),
        Some(lease.resource().unwrap()),
    );
    tokio::pin!(edit);
    tokio::select! {
        biased;
        _ = &mut edit => panic!("edit finished while the writer was held"),
        _ = async {} => {}
    }
    assert!(!lease.is_drained());
    assert!(lease.revoke());
    drop(writer);
    let error = edit.await.unwrap_err();
    assert_eq!(error.code(), tonic::Code::Unauthenticated);
    assert_eq!(store.snapshot(true), original);
    assert!(lease.is_drained());
}

#[tokio::test]
async fn custom_raster_icons_persist_across_restarts_and_revert_to_preset_or_empty() {
    let data = tempfile::tempdir().unwrap();
    let png_icon = encode_data_url("image/png", &sample_png(64));
    let webp_icon = encode_data_url("image/webp", &sample_webp(MAX_CUSTOM_ICON_BYTES));
    let jpeg_icon = encode_data_url("image/jpeg", &sample_jpeg(48));

    assert!(webp_icon.len() <= MAX_CUSTOM_ICON_DATA_URL_BYTES);

    let mut store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let mut current = store.snapshot(true);

    for expected_icon in [
        png_icon.as_str(),
        webp_icon.as_str(),
        jpeg_icon.as_str(),
        "flask",
        png_icon.as_str(),
        "",
    ] {
        let (saved, _) = store
            .clone()
            .update(
                update_with_icon(
                    &current.name,
                    &current.description,
                    &current.revision,
                    expected_icon,
                ),
                None,
            )
            .await
            .unwrap();
        assert_eq!(saved.icon, expected_icon);
        assert_ne!(saved.revision, current.revision);
        assert_eq!(store.snapshot(true), saved);
        drop(store);

        store = Arc::new(Store::open(data.path(), "optics", None).unwrap());
        let reloaded = store.snapshot(true);
        assert_eq!(reloaded, saved);
        current = reloaded;
    }
}

#[tokio::test]
async fn custom_icon_validation_rejects_svg_oversized_mismatched_and_malformed_inputs() {
    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let original = store.snapshot(true);

    let png_bytes = sample_png(16);
    let webp_bytes = sample_webp(16);
    let jpeg_bytes = sample_jpeg(16);
    let valid_png_b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    let valid_png_url = format!("data:image/png;base64,{valid_png_b64}");

    let oversized_decoded = encode_data_url("image/png", &sample_png(MAX_CUSTOM_ICON_BYTES + 1));
    assert!(oversized_decoded.len() <= MAX_CUSTOM_ICON_DATA_URL_BYTES);

    let oversized_data_url = encode_data_url("image/png", &sample_png(MAX_CUSTOM_ICON_BYTES + 16));
    assert!(oversized_data_url.len() > MAX_CUSTOM_ICON_DATA_URL_BYTES);

    let unpadded_png = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD_NO_PAD.encode(sample_png(10))
    );

    let encoded_ten_byte_png = base64::engine::general_purpose::STANDARD.encode(sample_png(10));
    assert!(encoded_ten_byte_png.ends_with("g=="));
    let non_zero_trailing_bits = format!(
        "data:image/png;base64,{}h==",
        &encoded_ten_byte_png[..encoded_ten_byte_png.len() - 3]
    );

    let mut url_safe_png_bytes = sample_png(9);
    url_safe_png_bytes.extend_from_slice(&[0xFB, 0xEF, 0xFF]);
    let url_safe_b64 = base64::engine::general_purpose::URL_SAFE.encode(&url_safe_png_bytes);
    assert!(url_safe_b64.contains('-') && url_safe_b64.contains('_'));
    let url_safe_png = format!("data:image/png;base64,{url_safe_b64}");

    let mut wrong_riff = Vec::from(*b"RIFF\x00\x00\x00\x00AVI ");
    wrong_riff.extend_from_slice(&[0u8; 8]);

    let invalid_icons = [
        " flask".to_owned(),
        "flask ".to_owned(),
        "\nflask".to_owned(),
        "flask\n".to_owned(),
        "\r\nflask".to_owned(),
        "flask\r\n".to_owned(),
        "\tflask".to_owned(),
        "flask\t".to_owned(),
        "\u{3000}flask".to_owned(),
        "flask\u{3000}".to_owned(),
        "   ".to_owned(),
        format!(" {valid_png_url}"),
        format!("{valid_png_url} "),
        format!("\n{valid_png_url}"),
        format!("{valid_png_url}\n"),
        format!("\r\n{valid_png_url}"),
        format!("{valid_png_url}\r\n"),
        format!("\t{valid_png_url}"),
        format!("{valid_png_url}\t"),
        format!("\u{3000}{valid_png_url}"),
        format!("{valid_png_url}\u{3000}"),
        encode_data_url(
            "image/svg+xml",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
        ),
        format!("DATA:image/png;base64,{valid_png_b64}"),
        format!("data:image/PNG;base64,{valid_png_b64}"),
        format!("data:image/png;charset=utf-8;base64,{valid_png_b64}"),
        encode_data_url("image/jpg", &jpeg_bytes),
        encode_data_url("image/gif", b"GIF89a\x01\x00\x01\x00"),
        "data:image/png;base64,".to_owned(),
        oversized_decoded,
        oversized_data_url,
        encode_data_url("image/webp", &png_bytes),
        encode_data_url("image/jpeg", &png_bytes),
        encode_data_url("image/png", &jpeg_bytes),
        encode_data_url("image/webp", &jpeg_bytes),
        encode_data_url("image/png", &webp_bytes),
        encode_data_url("image/jpeg", &webp_bytes),
        encode_data_url("image/png", &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A]),
        encode_data_url("image/jpeg", &[0xFF, 0xD8]),
        encode_data_url("image/webp", b"RIFF\x00\x00\x00\x00WEB"),
        encode_data_url("image/webp", &wrong_riff),
        format!(
            "data:image/png;base64,{} {}",
            &valid_png_b64[..4],
            &valid_png_b64[4..]
        ),
        format!(
            "data:image/png;base64,{}\n{}",
            &valid_png_b64[..4],
            &valid_png_b64[4..]
        ),
        format!(
            "data:image/png;base64,{}\r\n{}",
            &valid_png_b64[..4],
            &valid_png_b64[4..]
        ),
        format!(
            "data:image/png;base64,{}\t{}",
            &valid_png_b64[..4],
            &valid_png_b64[4..]
        ),
        unpadded_png,
        non_zero_trailing_bits,
        format!(
            "data:image/png;base64,{}=={}",
            &valid_png_b64[..4],
            &valid_png_b64[6..]
        ),
        format!("data:image/png;base64,{valid_png_b64}=="),
        "data:image/png;base64,iVBORw0KGgo===".to_owned(),
        url_safe_png,
        "data:image/png;base64,not!valid@base64==".to_owned(),
        "data:image/png;base64,A".to_owned(),
        format!(
            "data:image/png;base64,{}镜{}",
            &valid_png_b64[..4],
            &valid_png_b64[4..]
        ),
    ];

    for invalid_icon in invalid_icons {
        let error = store
            .clone()
            .update(
                update_with_icon(
                    &original.name,
                    &original.description,
                    &original.revision,
                    &invalid_icon,
                ),
                None,
            )
            .await
            .unwrap_err();
        assert_eq!(
            error.code(),
            tonic::Code::InvalidArgument,
            "expected rejection for icon {invalid_icon:?}"
        );
    }
    assert_eq!(store.snapshot(true), original);

    let profile_path = store.path.clone();
    drop(store);

    let svg_profile = Profile {
        name: original.name.clone(),
        description: String::new(),
        icon: encode_data_url("image/svg+xml", b"<svg/>"),
        revision: original.revision.clone(),
    };
    std::fs::write(&profile_path, serde_json::to_vec(&svg_profile).unwrap()).unwrap();
    assert!(Store::open(data.path(), "optics", None).is_err());

    std::fs::write(&profile_path, vec![b' '; (MAX_PROFILE_BYTES as usize) + 1]).unwrap();
    assert!(Store::open(data.path(), "optics", None).is_err());
}

#[tokio::test]
async fn worst_case_unicode_profile_with_max_custom_icon_persists_across_restart() {
    let data = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(data.path(), "optics", Some("Optics Lab")).unwrap());
    let original = store.snapshot(true);
    let profile_path = store.path.clone();

    let max_name = "🧪".repeat(MAX_NAME_CHARS);
    let max_description = "🔬".repeat(500);
    let max_icon = encode_data_url("image/webp", &sample_webp(MAX_CUSTOM_ICON_BYTES));
    assert_eq!(max_name.len(), MAX_NAME_CHARS * 4);
    assert_eq!(max_description.len(), 500 * 4);

    let (saved, _) = store
        .clone()
        .update(
            update_with_icon(&max_name, &max_description, &original.revision, &max_icon),
            None,
        )
        .await
        .unwrap();
    assert_eq!(saved.name, max_name);
    assert_eq!(saved.description, max_description);
    assert_eq!(saved.icon, max_icon);
    let persisted_len = std::fs::metadata(&profile_path).unwrap().len();
    assert!(persisted_len <= MAX_PROFILE_BYTES);
    drop(store);

    let reloaded = Store::open(data.path(), "optics", None)
        .unwrap()
        .snapshot(true);
    assert_eq!(reloaded, saved);
}
