use super::{validate, validate_bytes, MAX_GLB_BYTES};

fn glb(json: &str, binary: &[u8]) -> Vec<u8> {
    let mut json = json.as_bytes().to_vec();
    while !json.len().is_multiple_of(4) {
        json.push(b' ');
    }
    let mut binary = binary.to_vec();
    while !binary.len().is_multiple_of(4) {
        binary.push(0);
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&0x4654_6c67u32.to_le_bytes());
    bytes.extend_from_slice(&2u32.to_le_bytes());
    bytes.extend_from_slice(&((28 + json.len() + binary.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&(json.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&0x4e4f_534au32.to_le_bytes());
    bytes.extend_from_slice(&json);
    bytes.extend_from_slice(&(binary.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&0x004e_4942u32.to_le_bytes());
    bytes.extend_from_slice(&binary);
    bytes
}

#[test]
fn rejects_an_out_of_bounds_accessor() {
    let bytes = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":4}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":4}],"accessors":[{"bufferView":0,"componentType":5126,"count":2,"type":"SCALAR"}]}"##,
        &[0; 4],
    );
    let error = validate_bytes(&bytes).unwrap_err().to_string();
    assert!(error.contains("accessors[0]"), "{error}");
}

#[test]
fn rejects_external_buffer_dependencies() {
    let bytes = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":4,"uri":"buffer.bin"}]}"##,
        &[0; 4],
    );
    let error = validate_bytes(&bytes).unwrap_err().to_string();
    assert!(error.contains("not portable"), "{error}");
}

#[test]
fn rejects_multiple_uri_less_buffers_sharing_the_bin_chunk() {
    let bytes = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":4},{"byteLength":4}]}"##,
        &[0; 8],
    );
    let error = validate_bytes(&bytes).unwrap_err().to_string();
    assert!(error.contains("exactly one BIN-backed buffer"), "{error}");
}

#[test]
fn accepts_a_minimal_self_contained_mesh() {
    let bytes = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":12}],"bufferViews":[{"buffer":0,"byteLength":12}],"accessors":[{"bufferView":0,"componentType":5126,"count":1,"type":"VEC3"}],"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}]}"##,
        &[0; 12],
    );
    validate_bytes(&bytes).unwrap();
}

#[test]
fn rejects_non_array_hierarchy_fields() {
    for suffix in [
        r#","scenes":{}"#,
        r#","scenes":[{"nodes":{}}]"#,
        r#","nodes":[{"children":{}}]"#,
    ] {
        let json = format!(r#"{{"asset":{{"version":"2.0"}}{suffix}}}"#);
        assert!(validate_bytes(&glb(&json, &[])).is_err(), "{json}");
    }
}

#[test]
fn rejects_unaligned_chunks() {
    let mut bytes = glb(r#"{"asset":{"version":"2.0"}}"#, &[]);
    let json_length = u32::from_le_bytes(bytes[12..16].try_into().unwrap());
    bytes[12..16].copy_from_slice(&(json_length + 1).to_le_bytes());
    let error = validate_bytes(&bytes).unwrap_err().to_string();
    assert!(error.contains("not aligned"), "{error}");
}

#[test]
fn validates_padded_matrix_storage_and_alignment() {
    for (kind, component_type, size) in [
        ("MAT2", 5121, 8),
        ("MAT2", 5123, 8),
        ("MAT3", 5121, 12),
        ("MAT3", 5123, 24),
    ] {
        for view_size in [size - 1, size] {
            let json = format!(
                r#"{{"asset":{{"version":"2.0"}},"buffers":[{{"byteLength":{size}}}],"bufferViews":[{{"buffer":0,"byteLength":{view_size},"byteStride":{size}}}],"accessors":[{{"bufferView":0,"componentType":{component_type},"count":1,"type":"{kind}"}}]}}"#
            );
            let result = validate_bytes(&glb(&json, &vec![0; size]));
            assert_eq!(result.is_ok(), view_size == size, "{kind}: {result:?}");
        }
    }

    let unaligned = r#"{"asset":{"version":"2.0"},"buffers":[{"byteLength":4}],"bufferViews":[{"buffer":0,"byteLength":4,"byteStride":2}],"accessors":[{"bufferView":0,"componentType":5123,"count":1,"type":"SCALAR"}]}"#;
    assert!(validate_bytes(&glb(unaligned, &[0; 4]))
        .unwrap_err()
        .to_string()
        .contains("four bytes"));
    let offset = r#"{"asset":{"version":"2.0"},"buffers":[{"byteLength":4}],"bufferViews":[{"buffer":0,"byteOffset":1,"byteLength":2}],"accessors":[{"bufferView":0,"componentType":5123,"count":1,"type":"SCALAR"}]}"#;
    assert!(validate_bytes(&glb(offset, &[0; 4]))
        .unwrap_err()
        .to_string()
        .contains("component-aligned"));
}

#[test]
fn rejects_empty_accessors_and_invalid_material_references() {
    for suffix in [
        r#","buffers":[{"byteLength":1}],"bufferViews":[{"buffer":0,"byteLength":1}],"accessors":[{"bufferView":0,"componentType":5121,"count":0,"type":"SCALAR"}]"#,
        r#","materials":[null]"#,
        r#","textures":[{"source":0}]"#,
        r#","images":[{"bufferView":0}],"buffers":[{"byteLength":1}],"bufferViews":[{"buffer":0,"byteLength":1}]"#,
        r#","textures":[{}],"images":[null]"#,
        r#","materials":[{"normalTexture":{"index":0}}]"#,
    ] {
        let json = format!(r#"{{"asset":{{"version":"2.0"}}{suffix}}}"#);
        assert!(validate_bytes(&glb(&json, &[0; 4])).is_err(), "{json}");
    }
}

#[test]
fn validates_a_deep_hierarchy_in_linear_time() {
    let mut nodes = String::new();
    for index in 0..4096 {
        if index > 0 {
            nodes.push(',');
        }
        nodes.push_str(&format!(r#"{{"children":[{}]}}"#, index + 1));
    }
    nodes.push_str(",{}");
    let json = format!(r#"{{"asset":{{"version":"2.0"}},"nodes":[{nodes}]}}"#);
    validate_bytes(&glb(&json, &[])).unwrap();
}

#[test]
fn rejects_an_oversized_file_before_reading_it() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("oversized.glb");
    let file = std::fs::File::create(&path).unwrap();
    file.set_len(MAX_GLB_BYTES as u64 + 1).unwrap();
    let error = validate(&path).unwrap_err().to_string();
    assert!(error.contains("256 MiB"), "{error}");
}

fn pbr_fixture(material_json: &str, attributes_json: &str, extensions_json: &str) -> Vec<u8> {
    let json = format!(
        r##"{{"asset":{{"version":"2.0"}}{extensions_json},"buffers":[{{"byteLength":24}}],"bufferViews":[{{"buffer":0,"byteOffset":0,"byteLength":12}},{{"buffer":0,"byteOffset":12,"byteLength":8}},{{"buffer":0,"byteOffset":20,"byteLength":4}}],"accessors":[{{"bufferView":0,"componentType":5126,"count":1,"type":"VEC3"}},{{"bufferView":1,"componentType":5126,"count":1,"type":"VEC2"}}],"images":[{{"bufferView":2,"mimeType":"image/png"}}],"textures":[{{"source":0}}],"materials":[{material_json}],"meshes":[{{"primitives":[{{"attributes":{{{attributes_json}}},"material":0}}]}}]}}"##
    );
    glb(&json, &[0; 24])
}

#[test]
fn accepts_valid_pbr_material_with_clearcoat_ior_and_dual_uv_occlusion() {
    let bytes = pbr_fixture(
        r##"{"pbrMetallicRoughness":{"metallicFactor":0.04,"roughnessFactor":0.34,"metallicRoughnessTexture":{"index":0,"texCoord":0}},"normalTexture":{"index":0,"scale":0.18},"occlusionTexture":{"index":0,"texCoord":1,"strength":0.78},"extensions":{"KHR_materials_clearcoat":{"clearcoatFactor":0.40,"clearcoatRoughnessFactor":0.16,"clearcoatTexture":{"index":0},"clearcoatRoughnessTexture":{"index":0},"clearcoatNormalTexture":{"index":0,"scale":0.5}},"KHR_materials_ior":{"ior":1.52},"KHR_materials_transmission":{"transmissionFactor":0.0,"transmissionTexture":{"index":0}},"KHR_materials_specular":{"specularFactor":0.9,"specularTexture":{"index":0},"specularColorTexture":{"index":0}}}}"##,
        r##""POSITION":0,"TEXCOORD_0":1,"TEXCOORD_1":1"##,
        r##","extensionsUsed":["KHR_materials_clearcoat","KHR_materials_ior","KHR_materials_transmission","KHR_materials_specular"],"extensionsRequired":["KHR_materials_clearcoat"]"##,
    );
    validate_bytes(&bytes).unwrap();
}

#[test]
fn rejects_extensions_required_not_listed_in_extensions_used() {
    let bytes = glb(
        r##"{"asset":{"version":"2.0"},"extensionsUsed":["KHR_materials_ior"],"extensionsRequired":["KHR_materials_clearcoat"]}"##,
        &[],
    );
    let error = validate_bytes(&bytes).unwrap_err().to_string();
    assert!(error.contains("KHR_materials_clearcoat"), "{error}");
    assert!(error.contains("extensionsUsed"), "{error}");
}

#[test]
fn rejects_out_of_range_pbr_and_extension_scalars() {
    for (material, expected) in [
        (
            r#"{"pbrMetallicRoughness":{"metallicFactor":1.2}}"#,
            "metallicFactor",
        ),
        (
            r#"{"pbrMetallicRoughness":{"roughnessFactor":-0.1}}"#,
            "roughnessFactor",
        ),
        (
            r#"{"occlusionTexture":{"index":0,"strength":1.5}}"#,
            "strength",
        ),
        (r#"{"normalTexture":{"index":0,"scale":"bad"}}"#, "scale"),
        (
            r#"{"extensions":{"KHR_materials_clearcoat":{"clearcoatFactor":1.1}}}"#,
            "clearcoatFactor",
        ),
        (
            r#"{"extensions":{"KHR_materials_clearcoat":{"clearcoatRoughnessFactor":-0.01}}}"#,
            "clearcoatRoughnessFactor",
        ),
        (
            r#"{"extensions":{"KHR_materials_clearcoat":{"clearcoatNormalTexture":{"index":0,"scale":true}}}}"#,
            "clearcoatNormalTexture.scale",
        ),
        (
            r#"{"extensions":{"KHR_materials_ior":{"ior":0.95}}}"#,
            "KHR_materials_ior.ior",
        ),
        (
            r#"{"extensions":{"KHR_materials_transmission":{"transmissionFactor":1.05}}}"#,
            "transmissionFactor",
        ),
        (
            r#"{"extensions":{"KHR_materials_specular":{"specularFactor":-0.2}}}"#,
            "specularFactor",
        ),
    ] {
        let bytes = pbr_fixture(material, r#""POSITION":0,"TEXCOORD_0":1"#, "");
        let error = validate_bytes(&bytes).unwrap_err().to_string();
        assert!(error.contains(expected), "{material} -> {error}");
    }
}

#[test]
fn rejects_missing_texcoord_required_by_material_or_texture_transform() {
    let missing_uv1 = pbr_fixture(
        r#"{"occlusionTexture":{"index":0,"texCoord":1,"strength":0.8}}"#,
        r#""POSITION":0,"TEXCOORD_0":1"#,
        "",
    );
    let error = validate_bytes(&missing_uv1).unwrap_err().to_string();
    assert!(error.contains("TEXCOORD_1"), "{error}");

    let missing_uv0 = pbr_fixture(
        r#"{"pbrMetallicRoughness":{"metallicRoughnessTexture":{"index":0}}}"#,
        r#""POSITION":0"#,
        "",
    );
    let error = validate_bytes(&missing_uv0).unwrap_err().to_string();
    assert!(error.contains("TEXCOORD_0"), "{error}");

    let negative_tex_coord = pbr_fixture(
        r#"{"normalTexture":{"index":0,"texCoord":-1}}"#,
        r#""POSITION":0,"TEXCOORD_0":1"#,
        "",
    );
    let error = validate_bytes(&negative_tex_coord).unwrap_err().to_string();
    assert!(error.contains("texCoord"), "{error}");

    let missing_transform_uv1 = pbr_fixture(
        r#"{"normalTexture":{"index":0,"extensions":{"KHR_texture_transform":{"texCoord":1}}}}"#,
        r#""POSITION":0,"TEXCOORD_0":1"#,
        r#","extensionsUsed":["KHR_texture_transform"]"#,
    );
    let error = validate_bytes(&missing_transform_uv1)
        .unwrap_err()
        .to_string();
    assert!(error.contains("TEXCOORD_1"), "{error}");

    let valid_transform_uv1 = pbr_fixture(
        r#"{"normalTexture":{"index":0,"extensions":{"KHR_texture_transform":{"texCoord":1}}}}"#,
        r#""POSITION":0,"TEXCOORD_0":1,"TEXCOORD_1":1"#,
        r#","extensionsUsed":["KHR_texture_transform"]"#,
    );
    validate_bytes(&valid_transform_uv1).unwrap();
}

#[test]
fn rejects_invalid_extension_texture_indices() {
    for (material, expected) in [
        (
            r#"{"extensions":{"KHR_materials_clearcoat":{"clearcoatTexture":{"index":1}}}}"#,
            "clearcoatTexture.index",
        ),
        (
            r#"{"extensions":{"KHR_materials_clearcoat":{"clearcoatRoughnessTexture":{"index":2}}}}"#,
            "clearcoatRoughnessTexture.index",
        ),
        (
            r#"{"extensions":{"KHR_materials_clearcoat":{"clearcoatNormalTexture":{"index":1}}}}"#,
            "clearcoatNormalTexture.index",
        ),
        (
            r#"{"extensions":{"KHR_materials_transmission":{"transmissionTexture":{"index":1}}}}"#,
            "transmissionTexture.index",
        ),
        (
            r#"{"extensions":{"KHR_materials_specular":{"specularTexture":{"index":1}}}}"#,
            "specularTexture.index",
        ),
        (
            r#"{"extensions":{"KHR_materials_specular":{"specularColorTexture":{"index":1}}}}"#,
            "specularColorTexture.index",
        ),
    ] {
        let bytes = pbr_fixture(material, r#""POSITION":0,"TEXCOORD_0":1"#, "");
        let error = validate_bytes(&bytes).unwrap_err().to_string();
        assert!(error.contains(expected), "{material} -> {error}");
    }
}

#[test]
fn accepts_meshopt_compression_and_webp_textures() {
    let valid = glb(
        r##"{
            "asset":{"version":"2.0"},
            "extensionsUsed":["EXT_meshopt_compression","EXT_texture_webp"],
            "extensionsRequired":["EXT_meshopt_compression"],
            "buffers":[
                {"byteLength":28},
                {"byteLength":36,"extensions":{"EXT_meshopt_compression":{"fallback":true}}}
            ],
            "bufferViews":[
                {"buffer":1,"byteOffset":0,"byteLength":36,"byteStride":12,"extensions":{"EXT_meshopt_compression":{"buffer":0,"byteOffset":0,"byteLength":16,"byteStride":12,"count":3,"mode":"ATTRIBUTES","filter":"OCTAHEDRAL"}}},
                {"buffer":0,"byteOffset":16,"byteLength":12}
            ],
            "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}],
            "images":[{"bufferView":1,"mimeType":"image/webp"}],
            "textures":[{"extensions":{"EXT_texture_webp":{"source":0}}}],
            "materials":[{"pbrMetallicRoughness":{"baseColorTexture":{"index":0}}}],
            "meshes":[{"primitives":[{"attributes":{"POSITION":0,"TEXCOORD_0":0},"material":0}]}]
        }"##,
        &[0; 28],
    );
    validate_bytes(&valid).unwrap();
}

#[test]
fn rejects_invalid_meshopt_and_webp_cases() {
    let fallback_with_uri = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":8},{"byteLength":12,"uri":"fallback.bin","extensions":{"EXT_meshopt_compression":{"fallback":true}}}]}"##,
        &[0; 8],
    );
    assert!(validate_bytes(&fallback_with_uri)
        .unwrap_err()
        .to_string()
        .contains("not portable"));

    let missing_view_extension = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":8},{"byteLength":12,"extensions":{"EXT_meshopt_compression":{"fallback":true}}}],"bufferViews":[{"buffer":1,"byteLength":12}]}"##,
        &[0; 8],
    );
    assert!(validate_bytes(&missing_view_extension)
        .unwrap_err()
        .to_string()
        .contains("EXT_meshopt_compression"));

    let out_of_bounds_compressed = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":8},{"byteLength":12,"extensions":{"EXT_meshopt_compression":{"fallback":true}}}],"bufferViews":[{"buffer":1,"byteLength":12,"extensions":{"EXT_meshopt_compression":{"buffer":0,"byteOffset":4,"byteLength":8,"byteStride":12,"count":1,"mode":"ATTRIBUTES"}}}]}"##,
        &[0; 8],
    );
    assert!(validate_bytes(&out_of_bounds_compressed)
        .unwrap_err()
        .to_string()
        .contains("exceeds buffer 0"));

    let bad_mode = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":8},{"byteLength":12,"extensions":{"EXT_meshopt_compression":{"fallback":true}}}],"bufferViews":[{"buffer":1,"byteLength":12,"extensions":{"EXT_meshopt_compression":{"buffer":0,"byteLength":8,"byteStride":12,"count":1,"mode":"UNKNOWN"}}}]}"##,
        &[0; 8],
    );
    assert!(validate_bytes(&bad_mode)
        .unwrap_err()
        .to_string()
        .contains("mode"));

    let bad_filter = glb(
        r##"{"asset":{"version":"2.0"},"buffers":[{"byteLength":8},{"byteLength":12,"extensions":{"EXT_meshopt_compression":{"fallback":true}}}],"bufferViews":[{"buffer":1,"byteLength":12,"extensions":{"EXT_meshopt_compression":{"buffer":0,"byteLength":8,"byteStride":12,"count":1,"mode":"ATTRIBUTES","filter":"BAD"}}}]}"##,
        &[0; 8],
    );
    assert!(validate_bytes(&bad_filter)
        .unwrap_err()
        .to_string()
        .contains("filter"));

    let webp_with_uri = glb(
        r##"{"asset":{"version":"2.0"},"images":[{"uri":"tex.webp","mimeType":"image/webp"}]}"##,
        &[],
    );
    assert!(validate_bytes(&webp_with_uri)
        .unwrap_err()
        .to_string()
        .contains("not portable"));
}
