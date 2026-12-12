"""OpenSDL Hub PBR Asset Standard (v2): deterministic micro-PBR maps, dual UVs, and Cycles AO baking."""

from collections import defaultdict
from contextlib import contextmanager
import json
import math

import bpy
from mathutils import Vector
import numpy as np

MICRO_TEXTURE_SIZE = 128
AO_TEXTURE_SIZE = 512
TRIPLANAR_REPEATS_PER_M = 6.0
AO_STRENGTH = 0.78
AO_FLOOR = 0.25
AO_SAMPLES = 64
AO_MARGIN_PX = 6
UV0_NAME = "UVMap"
UV1_NAME = "AO_UV"
GLTF_OUTPUT_GROUP = "glTF Material Output"

FINISH_SPECS = {
    "powder_coat": {
        "seed": 104729,
        "roughness_range": (212, 255),
        "normal_strength": 0.16,
        "bump_scale": 0.16,
    },
    "brushed_steel": {
        "seed": 209717,
        "roughness_range": (195, 255),
        "normal_strength": 0.24,
        "bump_scale": 0.20,
    },
    "bead_blast": {
        "seed": 314159,
        "roughness_range": (208, 255),
        "normal_strength": 0.20,
        "bump_scale": 0.18,
    },
    "ceramic": {
        "seed": 419431,
        "roughness_range": (228, 255),
        "normal_strength": 0.08,
        "bump_scale": 0.14,
    },
    "elastomer": {
        "seed": 524287,
        "roughness_range": (224, 255),
        "normal_strength": None,
        "bump_scale": 0.0,
    },
}


def configure_cycles_device(scene):
    """Select OPTIX or CUDA GPU when present, falling back cleanly to CPU."""
    scene.render.engine = "CYCLES"
    addon = bpy.context.preferences.addons.get("cycles")
    if addon is not None:
        prefs = addon.preferences
        for backend in ("OPTIX", "CUDA", "METAL", "HIP"):
            try:
                prefs.compute_device_type = backend
                prefs.refresh_devices()
                matched = [device for device in prefs.devices if device.type == backend]
                if matched:
                    for device in prefs.devices:
                        device.use = device.type == backend
                    scene.cycles.device = "GPU"
                    return backend
            except Exception:
                continue
    scene.cycles.device = "CPU"
    return "CPU"


def _normalize_signed(field):
    std = float(np.std(field))
    if std < 1e-12:
        return np.zeros_like(field, dtype=np.float64)
    return np.clip(field / (2.5 * std), -1.0, 1.0)


def _periodic_heightfield(finish, size=MICRO_TEXTURE_SIZE):
    spec = FINISH_SPECS[finish]
    rng = np.random.default_rng(spec["seed"])
    white = rng.standard_normal((size, size))
    spectrum = np.fft.rfft2(white)
    fy = np.fft.fftfreq(size)[:, None] * size
    fx = np.fft.rfftfreq(size)[None, :] * size
    radius = np.hypot(fx, fy)
    dc_mask = radius > 0.0

    if finish == "powder_coat":
        fine_dimple = np.exp(-0.5 * ((radius - 46.0) / 14.0) ** 2)
        micro_grain = np.exp(-0.5 * ((radius - 60.0) / 10.0) ** 2)
        weight = (0.65 * fine_dimple + 0.35 * micro_grain) * dc_mask
    elif finish == "brushed_steel":
        streak_x = np.exp(-0.5 * (fx / 1.4) ** 2)
        streak_y = (1.0 - np.exp(-0.5 * (fy / 24.0) ** 2)) * np.exp(-0.5 * (fy / 56.0) ** 2)
        fine_satin = np.exp(-0.5 * ((radius - 50.0) / 12.0) ** 2)
        weight = (0.90 * streak_x * streak_y + 0.10 * fine_satin) * dc_mask
    elif finish == "bead_blast":
        stipple = np.exp(-0.5 * ((radius - 52.0) / 12.0) ** 2)
        matte_mid = np.exp(-0.5 * ((radius - 34.0) / 10.0) ** 2)
        weight = (0.80 * stipple + 0.20 * matte_mid) * dc_mask
    elif finish == "ceramic":
        satin = np.exp(-0.5 * ((radius - 30.0) / 10.0) ** 2)
        micro = np.exp(-0.5 * ((radius - 50.0) / 12.0) ** 2)
        weight = (0.75 * satin + 0.25 * micro) * dc_mask
    elif finish == "elastomer":
        weight = np.exp(-0.5 * ((radius - 46.0) / 14.0) ** 2) * dc_mask
    else:
        raise ValueError(f"Unknown PBR finish: {finish}")

    filtered = np.fft.irfft2(spectrum * weight, s=(size, size))
    return _normalize_signed(filtered)


def _pack_rgba_image(name, rgba_u8):
    existing = bpy.data.images.get(name)
    if existing is not None:
        return existing
    height, width, _ = rgba_u8.shape
    image = bpy.data.images.new(name, width=width, height=height, alpha=True)
    image.colorspace_settings.name = "Non-Color"
    pixels = (rgba_u8.astype(np.float32) / 255.0).ravel()
    image.pixels.foreach_set(pixels)
    image.update()
    image.pack()
    return image


def _finish_images(finish):
    spec = FINISH_SPECS[finish]
    mr_name = f"pbr_{finish}_mr"
    nm_name = f"pbr_{finish}_normal"
    has_normal = spec["normal_strength"] is not None

    mr_image = bpy.data.images.get(mr_name)
    nm_image = bpy.data.images.get(nm_name) if has_normal else None
    if mr_image is not None and (not has_normal or nm_image is not None):
        return mr_image, nm_image

    height = _periodic_heightfield(finish)
    low_u8, high_u8 = spec["roughness_range"]
    unit = 0.5 * (height + 1.0)
    mr_rgba = np.full((MICRO_TEXTURE_SIZE, MICRO_TEXTURE_SIZE, 4), 255, dtype=np.uint8)
    mr_rgba[:, :, 1] = np.clip(
        np.round(low_u8 + unit * (high_u8 - low_u8)), low_u8, high_u8
    ).astype(np.uint8)
    mr_image = _pack_rgba_image(mr_name, mr_rgba)

    if has_normal:
        bump = spec["bump_scale"]
        dh_dx = 0.5 * (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1))
        dh_dy = 0.5 * (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0))
        nx = -dh_dx * bump
        ny = -dh_dy * bump
        nz = np.ones_like(height)
        inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
        nm_rgba = np.empty((MICRO_TEXTURE_SIZE, MICRO_TEXTURE_SIZE, 4), dtype=np.uint8)
        nm_rgba[:, :, 0] = np.clip(np.round((0.5 * nx * inv_len + 0.5) * 255.0), 0, 255)
        nm_rgba[:, :, 1] = np.clip(np.round((0.5 * ny * inv_len + 0.5) * 255.0), 0, 255)
        nm_rgba[:, :, 2] = np.clip(np.round((0.5 * nz * inv_len + 0.5) * 255.0), 0, 255)
        nm_rgba[:, :, 3] = 255
        nm_image = _pack_rgba_image(nm_name, nm_rgba)

    return mr_image, nm_image


def attach_finish(material, finish, roughness, metallic):
    """Wire deterministic packed micro-PBR metallicRoughness and normal maps on UVMap."""
    if finish not in FINISH_SPECS:
        raise ValueError(f"Unsupported PBR finish preset: {finish}")
    spec = FINISH_SPECS[finish]
    mr_image, nm_image = _finish_images(finish)
    node_tree = material.node_tree
    bsdf = node_tree.nodes.get("Principled BSDF")

    uv_node = node_tree.nodes.new("ShaderNodeUVMap")
    uv_node.name = "PBR Micro UV"
    uv_node.uv_map = UV0_NAME

    tex_mr = node_tree.nodes.new("ShaderNodeTexImage")
    tex_mr.name = "PBR MetallicRoughness"
    tex_mr.image = mr_image
    node_tree.links.new(uv_node.outputs["UV"], tex_mr.inputs["Vector"])

    separate = node_tree.nodes.new("ShaderNodeSeparateColor")
    separate.name = "PBR Separate MR"
    node_tree.links.new(tex_mr.outputs["Color"], separate.inputs["Color"])

    mul_rough = node_tree.nodes.new("ShaderNodeMath")
    mul_rough.name = "PBR Roughness Factor"
    mul_rough.operation = "MULTIPLY"
    mul_rough.inputs[1].default_value = roughness
    node_tree.links.new(separate.outputs["Green"], mul_rough.inputs[0])
    node_tree.links.new(mul_rough.outputs["Value"], bsdf.inputs["Roughness"])

    if metallic > 0.0:
        mul_metal = node_tree.nodes.new("ShaderNodeMath")
        mul_metal.name = "PBR Metallic Factor"
        mul_metal.operation = "MULTIPLY"
        mul_metal.inputs[1].default_value = metallic
        node_tree.links.new(separate.outputs["Blue"], mul_metal.inputs[0])
        node_tree.links.new(mul_metal.outputs["Value"], bsdf.inputs["Metallic"])

    if nm_image is not None:
        tex_nm = node_tree.nodes.new("ShaderNodeTexImage")
        tex_nm.name = "PBR Normal Map Image"
        tex_nm.image = nm_image
        node_tree.links.new(uv_node.outputs["UV"], tex_nm.inputs["Vector"])

        normal_map = node_tree.nodes.new("ShaderNodeNormalMap")
        normal_map.name = "PBR Normal Map"
        normal_map.inputs["Strength"].default_value = spec["normal_strength"]
        node_tree.links.new(tex_nm.outputs["Color"], normal_map.inputs["Color"])
        node_tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])

    material["opensdlPbrFinish"] = finish
    return material


def _is_transmissive(material):
    if material is None or not material.use_nodes:
        return False
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        return False
    return bsdf.inputs["Transmission Weight"].default_value > 0.01


def _material_has_textures(material):
    if material is None or not material.use_nodes:
        return False
    return any(node.type == "TEX_IMAGE" for node in material.node_tree.nodes)


def _display_glass_material():
    existing = bpy.data.materials.get("Display glass")
    if existing is not None:
        return existing
    mat = bpy.data.materials.new("Display glass")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.008, 0.015, 0.020, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.08
    bsdf.inputs["Coat Weight"].default_value = 0.90
    bsdf.inputs["Coat Roughness"].default_value = 0.05
    bsdf.inputs["IOR"].default_value = 1.52
    return mat


def _etched_ink_material(source_material):
    if not _material_has_textures(source_material):
        return source_material
    bsdf = source_material.node_tree.nodes.get("Principled BSDF")
    color = (
        tuple(bsdf.inputs["Base Color"].default_value[:3])
        if bsdf is not None
        else (0.032, 0.040, 0.046)
    )
    luminance = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]
    key = "".join(f"{int(round(max(0.0, min(1.0, c)) * 255)):02x}" for c in color)
    base_name = "Etched light ink" if luminance >= 0.35 else "Etched ink"
    existing = bpy.data.materials.get(base_name)
    if existing is not None:
        existing_color = tuple(
            existing.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value[:3]
        )
        if all(abs(a - b) < 1e-3 for a, b in zip(existing_color, color)):
            return existing
        base_name = f"{base_name} {key}"
        existing = bpy.data.materials.get(base_name)
        if existing is not None:
            return existing
    mat = bpy.data.materials.new(base_name)
    mat.use_nodes = True
    ink_bsdf = mat.node_tree.nodes.get("Principled BSDF")
    ink_bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    ink_bsdf.inputs["Metallic"].default_value = 0.0
    ink_bsdf.inputs["Roughness"].default_value = 0.52
    ink_bsdf.inputs["IOR"].default_value = 1.5
    return mat


def _ancestor_component_match(obj, target_ids):
    cursor = obj
    while cursor is not None:
        comp = cursor.get("opensdlComponent")
        if comp in target_ids:
            return comp
        cursor = cursor.parent
    return None


def _assign_triplanar_uv0(obj, repeats_per_m=TRIPLANAR_REPEATS_PER_M):
    mesh = obj.data
    if len(mesh.uv_layers) == 0:
        uv0 = mesh.uv_layers.new(name=UV0_NAME)
    else:
        uv0 = mesh.uv_layers[0]
        uv0.name = UV0_NAME
    while len(mesh.uv_layers) > 1:
        mesh.uv_layers.remove(mesh.uv_layers[-1])
    uv1 = mesh.uv_layers.new(name=UV1_NAME)

    num_verts = len(mesh.vertices)
    num_polys = len(mesh.polygons)
    num_loops = len(mesh.loops)
    if num_verts == 0 or num_polys == 0 or num_loops == 0:
        return uv0, uv1

    local_co = np.empty(num_verts * 3, dtype=np.float64)
    mesh.vertices.foreach_get("co", local_co)
    local_co = local_co.reshape(-1, 3)

    matrix = np.array(obj.matrix_world, dtype=np.float64)
    linear = matrix[:3, :3]
    translation = matrix[:3, 3]
    world_co = local_co @ linear.T + translation

    normal_matrix = np.linalg.inv(linear).T
    poly_normals = np.empty(num_polys * 3, dtype=np.float64)
    mesh.polygons.foreach_get("normal", poly_normals)
    world_normals = poly_normals.reshape(-1, 3) @ normal_matrix.T

    dominant_axis = np.argmax(np.abs(world_normals), axis=1)
    axis_signs = np.take_along_axis(world_normals, dominant_axis[:, None], axis=1)[:, 0]
    positive = axis_signs >= 0.0

    loop_totals = np.empty(num_polys, dtype=np.int32)
    mesh.polygons.foreach_get("loop_total", loop_totals)
    loop_axes = np.repeat(dominant_axis, loop_totals)
    loop_pos = np.repeat(positive, loop_totals)

    loop_verts = np.empty(num_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_verts)
    pts = world_co[loop_verts]

    uvs = np.empty((num_loops, 2), dtype=np.float32)
    x_mask = loop_axes == 0
    y_mask = loop_axes == 1
    z_mask = loop_axes == 2

    if np.any(x_mask):
        sign = np.where(loop_pos[x_mask], 1.0, -1.0)
        uvs[x_mask, 0] = sign * pts[x_mask, 1] * repeats_per_m
        uvs[x_mask, 1] = pts[x_mask, 2] * repeats_per_m
    if np.any(y_mask):
        sign = np.where(loop_pos[y_mask], -1.0, 1.0)
        uvs[y_mask, 0] = sign * pts[y_mask, 0] * repeats_per_m
        uvs[y_mask, 1] = pts[y_mask, 2] * repeats_per_m
    if np.any(z_mask):
        sign = np.where(loop_pos[z_mask], 1.0, -1.0)
        uvs[z_mask, 0] = sign * pts[z_mask, 0] * repeats_per_m
        uvs[z_mask, 1] = pts[z_mask, 1] * repeats_per_m

    uv0.data.foreach_set("uv", uvs.ravel())
    return uv0, uv1


def _gltf_output_node_group():
    existing = bpy.data.node_groups.get(GLTF_OUTPUT_GROUP)
    if existing is not None:
        return existing
    group = bpy.data.node_groups.new(GLTF_OUTPUT_GROUP, "ShaderNodeTree")
    group.interface.new_socket(
        name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat"
    )
    return group


def _wire_ao_output(material, ao_image, strength=AO_STRENGTH):
    node_tree = material.node_tree
    uv1_node = node_tree.nodes.new("ShaderNodeUVMap")
    uv1_node.name = "PBR AO UV"
    uv1_node.uv_map = UV1_NAME

    tex_ao = node_tree.nodes.new("ShaderNodeTexImage")
    tex_ao.name = "PBR Baked AO"
    tex_ao.image = ao_image
    node_tree.links.new(uv1_node.outputs["UV"], tex_ao.inputs["Vector"])

    mix_ao = node_tree.nodes.new("ShaderNodeMix")
    mix_ao.name = "PBR AO Strength"
    mix_ao.data_type = "RGBA"
    mix_ao.blend_type = "MIX"
    mix_ao.inputs["Factor"].default_value = strength
    mix_ao.inputs["A"].default_value = (1.0, 1.0, 1.0, 1.0)
    node_tree.links.new(tex_ao.outputs["Color"], mix_ao.inputs["B"])

    gltf_out = node_tree.nodes.new("ShaderNodeGroup")
    gltf_out.name = GLTF_OUTPUT_GROUP
    gltf_out.node_tree = _gltf_output_node_group()
    node_tree.links.new(mix_ao.outputs["Result"], gltf_out.inputs["Occlusion"])


def _ensure_readout_uv0(obj):
    mesh = obj.data
    if len(mesh.uv_layers) > 0:
        mesh.uv_layers[0].name = UV0_NAME
        while len(mesh.uv_layers) > 1:
            mesh.uv_layers.remove(mesh.uv_layers[-1])
        mesh.uv_layers.active = mesh.uv_layers[0]
        mesh.uv_layers[0].active_render = True


def prepare_pbr_uvs_and_bake_ao(root, graph, dimensions_m=None):
    """Build world-scale UV0, packed AO_UV (UV1), and bake self-occlusion for opaque parts."""
    bpy.context.view_layer.update()
    readout_ids = {entry["component"] for entry in graph.get("readouts", [])}
    visibility_ids = {entry["component"] for entry in graph.get("visibility", [])}
    display_glass = _display_glass_material()

    permanent_opaque = []
    visibility_groups = defaultdict(list)
    hidden_during_ao = []

    for obj in root.children_recursive:
        if obj.type in ("FONT", "CURVE"):
            for idx, mat in enumerate(obj.data.materials):
                if mat is not None:
                    obj.data.materials[idx] = _etched_ink_material(mat)
            hidden_during_ao.append(obj)
            continue
        if obj.type != "MESH":
            continue
        if _ancestor_component_match(obj, readout_ids) is not None:
            _ensure_readout_uv0(obj)
            obj.data.materials.clear()
            obj.data.materials.append(display_glass)
            hidden_during_ao.append(obj)
            continue
        if any(_is_transmissive(mat) for mat in obj.data.materials):
            hidden_during_ao.append(obj)
            continue
        vis_comp = _ancestor_component_match(obj, visibility_ids)
        if vis_comp is not None:
            visibility_groups[vis_comp].append(obj)
        else:
            permanent_opaque.append(obj)

    opaque_meshes = list(permanent_opaque)
    for comp_id in sorted(visibility_groups):
        opaque_meshes.extend(visibility_groups[comp_id])
    if not opaque_meshes:
        return

    for obj in opaque_meshes:
        _, uv1 = _assign_triplanar_uv0(obj)
        obj.data.uv_layers.active = uv1
        uv1.active_render = True

    bpy.ops.object.select_all(action="DESELECT")
    for obj in opaque_meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = opaque_meshes[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(66.0),
        island_margin=0.015,
        area_weight=0.0,
        correct_aspect=True,
        scale_to_bounds=True,
    )
    bpy.ops.object.mode_set(mode="OBJECT")

    if dimensions_m is not None:
        max_dim = max(dimensions_m)
    else:
        pts = [
            obj.matrix_world @ Vector(corner)
            for obj in opaque_meshes
            for corner in obj.bound_box
        ]
        max_dim = max(max(v[i] for v in pts) - min(v[i] for v in pts) for i in range(3))
    ao_distance = min(0.055, max_dim * 0.18)

    scene = bpy.context.scene
    configure_cycles_device(scene)
    scene.cycles.samples = AO_SAMPLES
    scene.cycles.seed = 0
    scene.cycles.use_animated_seed = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = True
    scene.world.light_settings.distance = ao_distance
    scene.render.bake.margin = AO_MARGIN_PX
    scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.use_selected_to_active = False

    ao_bake = bpy.data.images.new(
        "_osdl_ao_bake_scratch",
        width=AO_TEXTURE_SIZE,
        height=AO_TEXTURE_SIZE,
        alpha=True,
    )
    ao_bake.colorspace_settings.name = "Non-Color"
    ao_bake.pixels.foreach_set(
        np.zeros(AO_TEXTURE_SIZE * AO_TEXTURE_SIZE * 4, dtype=np.float32)
    )

    opaque_materials = []
    seen_mats = set()
    for obj in opaque_meshes:
        for mat in obj.data.materials:
            if mat is not None and mat.name not in seen_mats:
                seen_mats.add(mat.name)
                opaque_materials.append(mat)

    temp_nodes = []
    for mat in opaque_materials:
        node_tree = mat.node_tree
        bake_node = node_tree.nodes.new("ShaderNodeTexImage")
        bake_node.name = "_osdl_ao_bake_target"
        bake_node.image = ao_bake
        node_tree.nodes.active = bake_node
        temp_nodes.append((node_tree, bake_node))

    all_children = list(root.children_recursive)
    saved_hide_render = {obj: obj.hide_render for obj in all_children}
    try:
        for obj in hidden_during_ao:
            obj.hide_render = True
        for objs in visibility_groups.values():
            for obj in objs:
                obj.hide_render = True

        first_pass = True
        if permanent_opaque:
            bpy.ops.object.select_all(action="DESELECT")
            for obj in permanent_opaque:
                obj.select_set(True)
            bpy.context.view_layer.objects.active = permanent_opaque[0]
            bpy.ops.object.bake(type="AO", use_clear=True, margin=AO_MARGIN_PX)
            first_pass = False

        for comp_id in sorted(visibility_groups):
            group_objs = visibility_groups[comp_id]
            for obj in group_objs:
                obj.hide_render = False
            bpy.ops.object.select_all(action="DESELECT")
            for obj in group_objs:
                obj.select_set(True)
            bpy.context.view_layer.objects.active = group_objs[0]
            bpy.ops.object.bake(type="AO", use_clear=first_pass, margin=AO_MARGIN_PX)
            first_pass = False
            for obj in group_objs:
                obj.hide_render = True
    finally:
        for obj, prior in saved_hide_render.items():
            obj.hide_render = prior
        for node_tree, bake_node in temp_nodes:
            node_tree.nodes.remove(bake_node)

    raw_pixels = np.empty(AO_TEXTURE_SIZE * AO_TEXTURE_SIZE * 4, dtype=np.float32)
    ao_bake.pixels.foreach_get(raw_pixels)
    bpy.data.images.remove(ao_bake)
    raw_pixels = raw_pixels.reshape((AO_TEXTURE_SIZE, AO_TEXTURE_SIZE, 4))
    baked_mask = raw_pixels[:, :, 3] >= 0.5
    ao_channel = np.where(baked_mask, np.clip(raw_pixels[:, :, 0], 0.0, 1.0), 1.0)
    lifted = np.where(baked_mask, AO_FLOOR + (1.0 - AO_FLOOR) * ao_channel, 1.0)
    quantized = np.clip(np.round(lifted * 255.0), 0.0, 255.0).astype(np.float32) / 255.0
    final_pixels = np.ones_like(raw_pixels)
    final_pixels[:, :, 0] = quantized
    final_pixels[:, :, 1] = quantized
    final_pixels[:, :, 2] = quantized

    ao_image = bpy.data.images.new(
        "Baked self occlusion",
        width=AO_TEXTURE_SIZE,
        height=AO_TEXTURE_SIZE,
        alpha=False,
    )
    ao_image.colorspace_settings.name = "Non-Color"
    ao_image.pixels.foreach_set(final_pixels.ravel())
    ao_image.update()
    ao_image.pack()

    for mat in opaque_materials:
        _wire_ao_output(mat, ao_image, strength=AO_STRENGTH)

    for obj in opaque_meshes:
        uv0 = obj.data.uv_layers[UV0_NAME]
        obj.data.uv_layers.active = uv0
        uv0.active_render = True


@contextmanager
def without_image_textures_for_usd():
    """Temporarily unlink packed image maps so UsdPreviewSurface stays purely scalar."""
    saved_links = []
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        for socket_name in ("Roughness", "Metallic", "Normal"):
            socket = bsdf.inputs.get(socket_name)
            if socket is None or not socket.is_linked:
                continue
            for link in list(socket.links):
                saved_links.append((mat.node_tree, link.from_socket, link.to_socket))
                mat.node_tree.links.remove(link)
    try:
        yield
    finally:
        for node_tree, from_socket, to_socket in saved_links:
            node_tree.links.new(from_socket, to_socket)


def _remap_texture_refs(container, remap):
    if not isinstance(container, dict):
        return
    for key, value in container.items():
        if isinstance(value, dict):
            if key.endswith("Texture") and isinstance(value.get("index"), int):
                value["index"] = remap[value["index"]]
            else:
                _remap_texture_refs(value, remap)


def _deduplicate_textures(gltf):
    textures = gltf.get("textures")
    if not textures:
        return
    unique = []
    seen = {}
    remap = {}
    for old_index, tex in enumerate(textures):
        key = (
            tex.get("sampler"),
            tex.get("source"),
            json.dumps(tex.get("extensions"), sort_keys=True),
            json.dumps(tex.get("extras"), sort_keys=True),
        )
        new_index = seen.get(key)
        if new_index is None:
            new_index = len(unique)
            seen[key] = new_index
            unique.append(tex)
        remap[old_index] = new_index
    if len(unique) < len(textures):
        gltf["textures"] = unique
        for mat_dict in gltf.get("materials", []):
            _remap_texture_refs(mat_dict, remap)


def finalize_gltf(gltf):
    """Deduplicate identical glTF textures and preserve dielectric KHR_materials_ior."""
    _deduplicate_textures(gltf)
    ior_used = False
    for mat_dict in gltf.get("materials", []):
        blender_mat = bpy.data.materials.get(mat_dict.get("name", ""))
        if blender_mat is None or not blender_mat.use_nodes:
            continue
        bsdf = blender_mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        metallic = float(
            mat_dict.get("pbrMetallicRoughness", {}).get(
                "metallicFactor", bsdf.inputs["Metallic"].default_value
            )
        )
        ior = float(bsdf.inputs["IOR"].default_value)
        if metallic < 0.5 and ior >= 1.0 and abs(ior - 1.5) > 1e-4:
            extensions = mat_dict.setdefault("extensions", {})
            if "KHR_materials_ior" not in extensions:
                extensions["KHR_materials_ior"] = {"ior": round(ior, 4)}
            ior_used = True
    if ior_used:
        used = gltf.setdefault("extensionsUsed", [])
        if "KHR_materials_ior" not in used:
            used.append("KHR_materials_ior")
    return gltf
