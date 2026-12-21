use std::collections::BTreeSet;

use anyhow::{anyhow, bail, Result};
use serde_json::Value;

use super::{array, index_value, object, optional_usize, required_usize, ValidatedBuffer};

pub(super) fn parse_meshopt_buffer_fallback(
    buffer: &serde_json::Map<String, Value>,
    label: &str,
) -> Result<bool> {
    let Some(extensions) = buffer.get("extensions") else {
        return Ok(false);
    };
    let ext_label = format!("{label}.extensions");
    let extensions = object(extensions, &ext_label)?;
    let Some(meshopt) = extensions.get("EXT_meshopt_compression") else {
        return Ok(false);
    };
    let meshopt_label = format!("{ext_label}.EXT_meshopt_compression");
    let meshopt = object(meshopt, &meshopt_label)?;
    match meshopt.get("fallback") {
        None => Ok(false),
        Some(value) => value
            .as_bool()
            .ok_or_else(|| anyhow!("{meshopt_label}.fallback must be a boolean")),
    }
}

pub(super) fn validate_meshopt_buffer_view_extension(
    value: &Value,
    buffers: &[ValidatedBuffer],
    label: &str,
) -> Result<()> {
    let meshopt = object(value, label)?;
    let compressed_buffer = index_value(
        meshopt
            .get("buffer")
            .ok_or_else(|| anyhow!("{label}.buffer is required"))?,
        buffers.len(),
        &format!("{label}.buffer"),
    )?;
    if compressed_buffer != 0 || buffers[compressed_buffer].is_fallback {
        bail!("{label}.buffer must reference BIN-backed buffer 0");
    }
    let byte_offset = optional_usize(meshopt, "byteOffset")?;
    let byte_length = required_usize(meshopt, "byteLength", label)?;
    if byte_length == 0 {
        bail!("{label}.byteLength must be greater than zero");
    }
    let byte_end = byte_offset
        .checked_add(byte_length)
        .ok_or_else(|| anyhow!("{label} byte range overflow"))?;
    if byte_end > buffers[compressed_buffer].byte_length {
        bail!(
            "{label} range {byte_offset}..{byte_end} exceeds buffer {compressed_buffer} length {}",
            buffers[compressed_buffer].byte_length
        );
    }
    let byte_stride = required_usize(meshopt, "byteStride", label)?;
    if byte_stride == 0 {
        bail!("{label}.byteStride must be greater than zero");
    }
    let count = required_usize(meshopt, "count", label)?;
    if count == 0 {
        bail!("{label}.count must be greater than zero");
    }
    let mode = meshopt
        .get("mode")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("{label}.mode must be a string"))?;
    if !matches!(mode, "ATTRIBUTES" | "TRIANGLES" | "INDICES") {
        bail!("{label}.mode must be ATTRIBUTES, TRIANGLES, or INDICES");
    }
    if let Some(filter_value) = meshopt.get("filter") {
        let filter = filter_value
            .as_str()
            .ok_or_else(|| anyhow!("{label}.filter must be a string"))?;
        if !matches!(filter, "NONE" | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL") {
            bail!("{label}.filter must be NONE, OCTAHEDRAL, QUATERNION, or EXPONENTIAL");
        }
    }
    Ok(())
}

/// Validates accessor addressing. Sparse accessors and implementation-defined
/// component encodings are rejected rather than silently receiving incomplete
/// bounds checks; the portable asset contract only needs dense glTF accessors.
pub(super) fn validate_materials(
    document: &Value,
    required_extensions: &BTreeSet<String>,
) -> Result<Vec<BTreeSet<usize>>> {
    let images = array(document, "images")?;
    let samplers = array(document, "samplers")?;
    let textures = array(document, "textures")?;
    for (index, texture) in textures.iter().enumerate() {
        let texture = object(texture, &format!("textures[{index}]"))?;
        if let Some(sampler) = texture.get("sampler") {
            index_value(
                sampler,
                samplers.len(),
                &format!("textures[{index}].sampler"),
            )?;
        }
        let mut has_source = false;
        if let Some(source) = texture.get("source") {
            index_value(source, images.len(), &format!("textures[{index}].source"))?;
            has_source = true;
        }
        if let Some(extensions) = texture.get("extensions") {
            let ext_label = format!("textures[{index}].extensions");
            let extensions = object(extensions, &ext_label)?;
            if let Some(webp) = extensions.get("EXT_texture_webp") {
                let webp_label = format!("{ext_label}.EXT_texture_webp");
                let webp = object(webp, &webp_label)?;
                index_value(
                    webp.get("source")
                        .ok_or_else(|| anyhow!("{webp_label}.source is required"))?,
                    images.len(),
                    &format!("{webp_label}.source"),
                )?;
                has_source = true;
            }
        }
        if !has_source {
            bail!("textures[{index}].source is required");
        }
    }
    let materials = array(document, "materials")?;
    let mut material_tex_coords = Vec::with_capacity(materials.len());
    for (index, material) in materials.iter().enumerate() {
        let mat_label = format!("materials[{index}]");
        let material = object(material, &mat_label)?;
        let mut tex_coords = BTreeSet::new();

        if let Some(reference) = material.get("normalTexture") {
            let label = format!("{mat_label}.normalTexture");
            let normal = validate_texture_reference(
                reference,
                textures.len(),
                required_extensions,
                &mut tex_coords,
                &label,
            )?;
            optional_finite_f64(normal, "scale", &label)?;
        }
        if let Some(reference) = material.get("occlusionTexture") {
            let label = format!("{mat_label}.occlusionTexture");
            let occlusion = validate_texture_reference(
                reference,
                textures.len(),
                required_extensions,
                &mut tex_coords,
                &label,
            )?;
            optional_unit_f64(occlusion, "strength", &label)?;
        }
        if let Some(reference) = material.get("emissiveTexture") {
            let label = format!("{mat_label}.emissiveTexture");
            validate_texture_reference(
                reference,
                textures.len(),
                required_extensions,
                &mut tex_coords,
                &label,
            )?;
        }
        if let Some(pbr) = material.get("pbrMetallicRoughness") {
            let pbr_label = format!("{mat_label}.pbrMetallicRoughness");
            let pbr = object(pbr, &pbr_label)?;
            optional_unit_f64(pbr, "metallicFactor", &pbr_label)?;
            optional_unit_f64(pbr, "roughnessFactor", &pbr_label)?;
            for key in ["baseColorTexture", "metallicRoughnessTexture"] {
                if let Some(reference) = pbr.get(key) {
                    validate_texture_reference(
                        reference,
                        textures.len(),
                        required_extensions,
                        &mut tex_coords,
                        &format!("{pbr_label}.{key}"),
                    )?;
                }
            }
        }
        if let Some(extensions) = material.get("extensions") {
            validate_material_extensions(
                extensions,
                textures.len(),
                required_extensions,
                &mut tex_coords,
                &format!("{mat_label}.extensions"),
            )?;
        }
        material_tex_coords.push(tex_coords);
    }
    Ok(material_tex_coords)
}

fn validate_material_extensions(
    value: &Value,
    textures: usize,
    required_extensions: &BTreeSet<String>,
    tex_coords: &mut BTreeSet<usize>,
    label: &str,
) -> Result<()> {
    let extensions = object(value, label)?;
    if let Some(clearcoat) = extensions.get("KHR_materials_clearcoat") {
        let ext_label = format!("{label}.KHR_materials_clearcoat");
        let clearcoat = object(clearcoat, &ext_label)?;
        optional_unit_f64(clearcoat, "clearcoatFactor", &ext_label)?;
        optional_unit_f64(clearcoat, "clearcoatRoughnessFactor", &ext_label)?;
        for key in ["clearcoatTexture", "clearcoatRoughnessTexture"] {
            if let Some(reference) = clearcoat.get(key) {
                validate_texture_reference(
                    reference,
                    textures,
                    required_extensions,
                    tex_coords,
                    &format!("{ext_label}.{key}"),
                )?;
            }
        }
        if let Some(reference) = clearcoat.get("clearcoatNormalTexture") {
            let tex_label = format!("{ext_label}.clearcoatNormalTexture");
            let normal = validate_texture_reference(
                reference,
                textures,
                required_extensions,
                tex_coords,
                &tex_label,
            )?;
            optional_finite_f64(normal, "scale", &tex_label)?;
        }
    }
    if let Some(ior) = extensions.get("KHR_materials_ior") {
        let ext_label = format!("{label}.KHR_materials_ior");
        let ior = object(ior, &ext_label)?;
        optional_min_f64(ior, "ior", 1.0, &ext_label)?;
    }
    if let Some(transmission) = extensions.get("KHR_materials_transmission") {
        let ext_label = format!("{label}.KHR_materials_transmission");
        let transmission = object(transmission, &ext_label)?;
        optional_unit_f64(transmission, "transmissionFactor", &ext_label)?;
        if let Some(reference) = transmission.get("transmissionTexture") {
            validate_texture_reference(
                reference,
                textures,
                required_extensions,
                tex_coords,
                &format!("{ext_label}.transmissionTexture"),
            )?;
        }
    }
    if let Some(specular) = extensions.get("KHR_materials_specular") {
        let ext_label = format!("{label}.KHR_materials_specular");
        let specular = object(specular, &ext_label)?;
        optional_unit_f64(specular, "specularFactor", &ext_label)?;
        for key in ["specularTexture", "specularColorTexture"] {
            if let Some(reference) = specular.get(key) {
                validate_texture_reference(
                    reference,
                    textures,
                    required_extensions,
                    tex_coords,
                    &format!("{ext_label}.{key}"),
                )?;
            }
        }
    }
    Ok(())
}

fn validate_texture_reference<'a>(
    value: &'a Value,
    textures: usize,
    required_extensions: &BTreeSet<String>,
    tex_coords: &mut BTreeSet<usize>,
    label: &str,
) -> Result<&'a serde_json::Map<String, Value>> {
    let reference = object(value, label)?;
    index_value(
        reference
            .get("index")
            .ok_or_else(|| anyhow!("{label}.index is required"))?,
        textures,
        &format!("{label}.index"),
    )?;
    let explicit_tex_coord = optional_tex_coord(reference, &format!("{label}.texCoord"))?;
    let mut transform_tex_coord = None;
    if let Some(extensions) = reference.get("extensions") {
        let ext_label = format!("{label}.extensions");
        let extensions = object(extensions, &ext_label)?;
        if let Some(transform) = extensions.get("KHR_texture_transform") {
            let transform_label = format!("{ext_label}.KHR_texture_transform");
            let transform = object(transform, &transform_label)?;
            transform_tex_coord =
                optional_tex_coord(transform, &format!("{transform_label}.texCoord"))?;
        }
    }
    if let Some(override_coord) = transform_tex_coord {
        tex_coords.insert(override_coord);
        if let Some(base_coord) = explicit_tex_coord {
            tex_coords.insert(base_coord);
        } else if !required_extensions.contains("KHR_texture_transform") {
            tex_coords.insert(0);
        }
    } else {
        tex_coords.insert(explicit_tex_coord.unwrap_or(0));
    }
    Ok(reference)
}

fn optional_tex_coord(map: &serde_json::Map<String, Value>, label: &str) -> Result<Option<usize>> {
    match map.get("texCoord") {
        None => Ok(None),
        Some(value) => value
            .as_u64()
            .and_then(|raw| usize::try_from(raw).ok())
            .map(Some)
            .ok_or_else(|| anyhow!("{label} must be a non-negative integer")),
    }
}

fn optional_finite_f64(
    map: &serde_json::Map<String, Value>,
    key: &str,
    label: &str,
) -> Result<Option<f64>> {
    match map.get(key) {
        None => Ok(None),
        Some(value) => value
            .as_f64()
            .filter(|number| number.is_finite())
            .map(Some)
            .ok_or_else(|| anyhow!("{label}.{key} must be a finite number")),
    }
}

fn optional_unit_f64(map: &serde_json::Map<String, Value>, key: &str, label: &str) -> Result<()> {
    if let Some(number) = optional_finite_f64(map, key, label)? {
        if !(0.0..=1.0).contains(&number) {
            bail!("{label}.{key} ({number}) must be within 0.0..=1.0");
        }
    }
    Ok(())
}

fn optional_min_f64(
    map: &serde_json::Map<String, Value>,
    key: &str,
    minimum: f64,
    label: &str,
) -> Result<()> {
    if let Some(number) = optional_finite_f64(map, key, label)? {
        if number < minimum {
            bail!("{label}.{key} ({number}) must be >= {minimum}");
        }
    }
    Ok(())
}
