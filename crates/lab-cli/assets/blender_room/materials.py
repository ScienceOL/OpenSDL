import math
import os
from pathlib import Path

import bmesh
import bpy

from constants import PROCEDURAL_NODE_TYPES, slugify

def inspect_material_stats(scene):
    used_materials = set()
    for obj in scene.objects:
        if obj.type == "MESH" and obj.data:
            for mat in obj.data.materials:
                if mat is not None:
                    used_materials.add(mat)
    procedural_count = 0
    image_textured_count = 0
    dual_output_count = 0
    for mat in used_materials:
        node_tree = getattr(mat, "node_tree", None)
        if not node_tree:
            continue
        node_types = {node.type for node in node_tree.nodes}
        if node_types & PROCEDURAL_NODE_TYPES:
            procedural_count += 1
        if "TEX_IMAGE" in node_types:
            image_textured_count += 1
        outputs = [node for node in node_tree.nodes if node.type == "OUTPUT_MATERIAL"]
        if len(outputs) >= 2:
            dual_output_count += 1
    return {
        "totalUsed": len(used_materials),
        "withProceduralNodes": procedural_count,
        "withImageTextures": image_textured_count,
        "withDualOutputs": dual_output_count,
    }




def eval_socket_color(socket, depth=0):
    if depth > 8:
        return (0.5, 0.5, 0.5, 1.0)
    if not socket.is_linked:
        val = socket.default_value
        if hasattr(val, "__len__") and len(val) >= 3:
            alpha = float(val[3]) if len(val) >= 4 else 1.0
            return (float(val[0]), float(val[1]), float(val[2]), alpha)
        scalar = float(val)
        return (scalar, scalar, scalar, 1.0)

    src_node = socket.links[0].from_node
    ntype = src_node.type
    if ntype == "RGB":
        col = src_node.outputs[0].default_value
        return (float(col[0]), float(col[1]), float(col[2]), 1.0)
    if ntype == "AMBIENT_OCCLUSION":
        return eval_socket_color(src_node.inputs["Color"], depth + 1)
    if ntype == "VALTORGB":
        elements = src_node.color_ramp.elements
        if not elements:
            return (0.5, 0.5, 0.5, 1.0)
        mid = elements[len(elements) // 2].color
        return (float(mid[0]), float(mid[1]), float(mid[2]), float(mid[3]))
    if ntype == "MIX_RGB":
        fac = min(1.0, max(0.0, eval_socket_scalar(src_node.inputs[0], depth + 1)))
        col_a = eval_socket_color(src_node.inputs[1], depth + 1)
        col_b = eval_socket_color(src_node.inputs[2], depth + 1)
        if src_node.blend_type == "MULTIPLY":
            return tuple(
                col_a[idx] * (1.0 - fac) + (col_a[idx] * col_b[idx]) * fac for idx in range(4)
            )
        return tuple(col_a[idx] * (1.0 - fac) + col_b[idx] * fac for idx in range(4))
    if ntype == "MIX" and getattr(src_node, "data_type", "") == "RGBA":
        fac = min(1.0, max(0.0, eval_socket_scalar(src_node.inputs[0], depth + 1)))
        col_a = eval_socket_color(src_node.inputs[6], depth + 1)
        col_b = eval_socket_color(src_node.inputs[7], depth + 1)
        return tuple(col_a[idx] * (1.0 - fac) + col_b[idx] * fac for idx in range(4))
    if ntype == "HUE_SAT":
        return eval_socket_color(src_node.inputs["Color"], depth + 1)
    if ntype == "BRIGHTCONTRAST":
        return eval_socket_color(src_node.inputs["Color"], depth + 1)
    if ntype == "GAMMA":
        return eval_socket_color(src_node.inputs["Color"], depth + 1)
    return (0.5, 0.5, 0.5, 1.0)


def eval_socket_scalar(socket, depth=0):
    if depth > 8:
        return 0.5
    if not socket.is_linked:
        val = socket.default_value
        if hasattr(val, "__len__"):
            return float(val[0])
        return float(val)
    src_node = socket.links[0].from_node
    ntype = src_node.type
    if ntype == "VALUE":
        return float(src_node.outputs[0].default_value)
    if ntype == "MAP_RANGE":
        to_min = eval_socket_scalar(src_node.inputs["To Min"], depth + 1)
        to_max = eval_socket_scalar(src_node.inputs["To Max"], depth + 1)
        return 0.5 * (to_min + to_max)
    if ntype == "VALTORGB":
        col = eval_socket_color(socket, depth + 1)
        return 0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2]
    if ntype == "MATH":
        val_a = eval_socket_scalar(src_node.inputs[0], depth + 1)
        val_b = eval_socket_scalar(src_node.inputs[1], depth + 1) if len(src_node.inputs) > 1 else 0.0
        if src_node.operation == "ADD":
            return val_a + val_b
        if src_node.operation == "MULTIPLY":
            return val_a * val_b
        return val_a
    return 0.5


def find_material_output_bsdf(node_tree, preferred_target):
    outputs = [node for node in node_tree.nodes if node.type == "OUTPUT_MATERIAL"]
    chosen = None
    for out_node in outputs:
        if out_node.target == preferred_target and out_node.inputs["Surface"].is_linked:
            chosen = out_node
            break
    if chosen is None:
        for out_node in outputs:
            if out_node.inputs["Surface"].is_linked:
                chosen = out_node
                break
    if chosen is None:
        return (None, None)
    surf_node = chosen.inputs["Surface"].links[0].from_node
    return (chosen, surf_node if surf_node.type == "BSDF_PRINCIPLED" else None)


def socket_is_procedural(socket):
    if not socket or not socket.is_linked:
        return False
    visited = set()
    stack = [socket.links[0].from_node]
    while stack:
        node = stack.pop()
        if node in visited:
            continue
        visited.add(node)
        if node.type == "TEX_IMAGE":
            return False
        if node.type in PROCEDURAL_NODE_TYPES or node.type == "BUMP":
            return True
        for inp in node.inputs:
            for link in inp.links:
                stack.append(link.from_node)
    return False


def clamp_bsdf_scalars(bsdf):
    unit_sockets = (
        "Metallic",
        "Roughness",
        "Alpha",
        "Coat Weight",
        "Coat Roughness",
        "Transmission Weight",
        "Specular IOR Level",
    )
    for sock_name in unit_sockets:
        sock = bsdf.inputs.get(sock_name)
        if sock is not None and not sock.is_linked:
            sock.default_value = min(1.0, max(0.0, float(sock.default_value)))
    ior_sock = bsdf.inputs.get("IOR")
    if ior_sock is not None and not ior_sock.is_linked:
        ior_sock.default_value = max(1.0, float(ior_sock.default_value))


def generate_box_uvs_for_mesh(mesh_data, scale=1.0):
    if not mesh_data or len(mesh_data.uv_layers) > 0 or not mesh_data.polygons:
        return
    bm = bmesh.new()
    bm.from_mesh(mesh_data)
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        normal = face.normal
        abs_x = abs(normal.x)
        abs_y = abs(normal.y)
        abs_z = abs(normal.z)
        for loop in face.loops:
            co = loop.vert.co
            if abs_z >= abs_x and abs_z >= abs_y:
                uv = (co.x * scale, co.y * scale)
            elif abs_x >= abs_y:
                uv = (co.y * scale, co.z * scale)
            else:
                uv = (co.x * scale, co.z * scale)
            loop[uv_layer].uv = uv
    bm.to_mesh(mesh_data)
    bm.free()
    mesh_data.update()


def bake_procedural_material_swatches(scene, materials_to_bake, temp_dir):
    if not materials_to_bake:
        return set()

    prev_engine = scene.render.engine
    prev_samples = scene.cycles.samples
    prev_denoise = scene.cycles.use_denoising
    prev_device = scene.cycles.device
    prev_selected = list(bpy.context.selected_objects)
    prev_active = bpy.context.view_layer.objects.active

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 4
    scene.render.bake.use_clear = True

    bake_mesh = bpy.data.meshes.new("_opensdl_bake_quad_mesh")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        for loop in face.loops:
            loop[uv_layer].uv = (loop.vert.co.x + 0.5, loop.vert.co.y + 0.5)
    bm.to_mesh(bake_mesh)
    bm.free()
    bake_obj = bpy.data.objects.new("_opensdl_bake_quad", bake_mesh)
    scene.collection.objects.link(bake_obj)

    baked_materials = set()
    swatch_res = 256
    try:
        for obj in list(bpy.context.selected_objects):
            obj.select_set(False)
        bake_obj.select_set(True)
        bpy.context.view_layer.objects.active = bake_obj

        for mat, cycles_out, cycles_bsdf, all_out, all_bsdf in materials_to_bake:
            node_tree = mat.node_tree
            bake_obj.data.materials.clear()
            bake_obj.data.materials.append(mat)

            for out_node in node_tree.nodes:
                if out_node.type == "OUTPUT_MATERIAL":
                    out_node.is_active_output = out_node == cycles_out

            color_img = None
            rough_img = None
            slug = slugify(mat.name)[:40]

            if socket_is_procedural(cycles_bsdf.inputs.get("Base Color")):
                img_name = f"_baked_col_{slug}"
                color_img = bpy.data.images.new(img_name, width=swatch_res, height=swatch_res, alpha=False)
                img_node = node_tree.nodes.new("ShaderNodeTexImage")
                img_node.image = color_img
                node_tree.nodes.active = img_node
                scene.render.bake.use_pass_direct = False
                scene.render.bake.use_pass_indirect = False
                scene.render.bake.use_pass_color = True
                bpy.ops.object.bake(type="DIFFUSE")
                img_path = os.path.join(temp_dir, f"{img_name}.png")
                color_img.filepath_raw = img_path
                color_img.file_format = "PNG"
                color_img.save()
                color_img.pack()
                node_tree.nodes.remove(img_node)

            if socket_is_procedural(cycles_bsdf.inputs.get("Roughness")):
                img_name = f"_baked_rough_{slug}"
                rough_img = bpy.data.images.new(img_name, width=swatch_res, height=swatch_res, alpha=False)
                rough_img.colorspace_settings.name = "Non-Color"
                img_node = node_tree.nodes.new("ShaderNodeTexImage")
                img_node.image = rough_img
                node_tree.nodes.active = img_node
                bpy.ops.object.bake(type="ROUGHNESS")
                img_path = os.path.join(temp_dir, f"{img_name}.png")
                rough_img.filepath_raw = img_path
                rough_img.file_format = "PNG"
                rough_img.save()
                rough_img.pack()
                node_tree.nodes.remove(img_node)

            target_bsdf = all_bsdf if all_bsdf is not None else cycles_bsdf
            target_out = all_out if all_out is not None else cycles_out
            target_out.target = "ALL"
            for out_node in node_tree.nodes:
                if out_node.type == "OUTPUT_MATERIAL":
                    out_node.is_active_output = out_node == target_out

            if color_img is not None:
                tex_col = node_tree.nodes.new("ShaderNodeTexImage")
                tex_col.image = color_img
                for link in list(target_bsdf.inputs["Base Color"].links):
                    node_tree.links.remove(link)
                node_tree.links.new(tex_col.outputs["Color"], target_bsdf.inputs["Base Color"])

            if rough_img is not None:
                tex_rough = node_tree.nodes.new("ShaderNodeTexImage")
                tex_rough.image = rough_img
                for link in list(target_bsdf.inputs["Roughness"].links):
                    node_tree.links.remove(link)
                node_tree.links.new(tex_rough.outputs["Color"], target_bsdf.inputs["Roughness"])

            if target_bsdf.inputs.get("Normal") and socket_is_procedural(target_bsdf.inputs["Normal"]):
                for link in list(target_bsdf.inputs["Normal"].links):
                    node_tree.links.remove(link)

            clamp_bsdf_scalars(target_bsdf)
            baked_materials.add(mat)
    finally:
        scene.collection.objects.unlink(bake_obj)
        bpy.data.objects.remove(bake_obj, do_unlink=True)
        bpy.data.meshes.remove(bake_mesh, do_unlink=True)
        for obj in list(bpy.context.selected_objects):
            obj.select_set(False)
        for obj in prev_selected:
            if obj.name in bpy.data.objects:
                obj.select_set(True)
        if prev_active and prev_active.name in bpy.data.objects:
            bpy.context.view_layer.objects.active = prev_active
        scene.render.engine = prev_engine
        scene.cycles.samples = prev_samples
        scene.cycles.use_denoising = prev_denoise
        scene.cycles.device = prev_device

    return baked_materials


def prepare_materials_for_gltf(scene, bake_procedural, temp_dir):
    used_materials = set()
    meshes_by_material = {}
    for obj in scene.objects:
        if obj.type != "MESH" or not obj.data or obj.hide_viewport:
            continue
        for mat in obj.data.materials:
            if mat is None:
                continue
            used_materials.add(mat)
            meshes_by_material.setdefault(mat, set()).add(obj.data)

    materials_to_bake = []
    textured_materials = set()

    for mat in used_materials:
        node_tree = getattr(mat, "node_tree", None)
        if not node_tree:
            continue
        all_out, all_bsdf = find_material_output_bsdf(node_tree, "ALL")
        cycles_out, cycles_bsdf = find_material_output_bsdf(node_tree, "CYCLES")

        if all_out is None and cycles_out is not None:
            cycles_out.target = "ALL"
            all_out, all_bsdf = cycles_out, cycles_bsdf

        if all_out is None or all_bsdf is None:
            continue

        for out_node in node_tree.nodes:
            if out_node.type == "OUTPUT_MATERIAL":
                out_node.is_active_output = out_node == all_out

        probe_bsdf = cycles_bsdf if cycles_bsdf is not None else all_bsdf
        probe_out = cycles_out if cycles_out is not None else all_out
        has_procedural_pbr = socket_is_procedural(probe_bsdf.inputs.get("Base Color")) or socket_is_procedural(
            probe_bsdf.inputs.get("Roughness")
        )
        is_transmissive = (
            probe_bsdf.inputs.get("Transmission Weight") is not None
            and not probe_bsdf.inputs["Transmission Weight"].is_linked
            and float(probe_bsdf.inputs["Transmission Weight"].default_value) > 0.1
        ) or (
            all_bsdf.inputs.get("Alpha") is not None
            and not all_bsdf.inputs["Alpha"].is_linked
            and float(all_bsdf.inputs["Alpha"].default_value) < 0.95
        )

        if bake_procedural and has_procedural_pbr and not is_transmissive:
            materials_to_bake.append((mat, probe_out, probe_bsdf, all_out, all_bsdf))
            continue

        base_sock = all_bsdf.inputs.get("Base Color")
        if socket_is_procedural(base_sock):
            evaluated_color = eval_socket_color(base_sock)
            for link in list(base_sock.links):
                node_tree.links.remove(link)
            base_sock.default_value = evaluated_color

        rough_sock = all_bsdf.inputs.get("Roughness")
        if socket_is_procedural(rough_sock):
            evaluated_rough = min(1.0, max(0.04, eval_socket_scalar(rough_sock)))
            for link in list(rough_sock.links):
                node_tree.links.remove(link)
            rough_sock.default_value = evaluated_rough

        metal_sock = all_bsdf.inputs.get("Metallic")
        if socket_is_procedural(metal_sock):
            evaluated_metal = min(1.0, max(0.0, eval_socket_scalar(metal_sock)))
            for link in list(metal_sock.links):
                node_tree.links.remove(link)
            metal_sock.default_value = evaluated_metal

        normal_sock = all_bsdf.inputs.get("Normal")
        if socket_is_procedural(normal_sock):
            for link in list(normal_sock.links):
                node_tree.links.remove(link)

        clamp_bsdf_scalars(all_bsdf)
        if any(node.type == "TEX_IMAGE" for node in node_tree.nodes):
            textured_materials.add(mat)

    if bake_procedural and materials_to_bake:
        baked = bake_procedural_material_swatches(scene, materials_to_bake, temp_dir)
        textured_materials.update(baked)

    for mat in textured_materials:
        for mesh_data in meshes_by_material.get(mat, ()):
            if len(mesh_data.uv_layers) == 0:
                generate_box_uvs_for_mesh(mesh_data, scale=1.0)

    return len(materials_to_bake) if bake_procedural else 0


