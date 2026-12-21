import json
import math
import os
import shutil
import subprocess
from pathlib import Path

import bmesh
import bpy

from constants import slugify
from glb_packaging import parse_glb_bytes
from scene_analysis import count_mesh_triangles

def exclude_collections_from_scene(scene, excluded_col_names):
    if not excluded_col_names:
        return 0
    removed_objects = set()
    for col_name in list(excluded_col_names):
        top_col = scene.collection.children.get(col_name)
        if top_col is None:
            continue
        for obj in list(top_col.all_objects):
            removed_objects.add(obj)
        scene.collection.children.unlink(top_col)
    for obj in removed_objects:
        if obj.name in bpy.data.objects and obj.users == 0:
            bpy.data.objects.remove(obj, do_unlink=True)
        else:
            obj.hide_viewport = True
            obj.hide_render = True
    return len(removed_objects)




def build_cutaway_groups_in_scene(scene, cutaway_collections):
    cutaway_objects_by_group = {}
    created_group_names = []

    for group_name, col_names in cutaway_collections.items():
        if not col_names:
            continue
        group_objects = []
        group_object_set = set()
        for col_name in col_names:
            top_col = scene.collection.children.get(col_name)
            if top_col is None:
                continue
            for obj in top_col.all_objects:
                if obj.hide_viewport or obj.type in ("CAMERA", "LIGHT"):
                    continue
                if obj.name not in group_object_set:
                    group_object_set.add(obj.name)
                    group_objects.append(obj)
        if not group_objects:
            continue

        empty_obj = bpy.data.objects.new(group_name, None)
        empty_obj.empty_display_type = "PLAIN_AXES"
        empty_obj.location = (0.0, 0.0, 0.0)
        scene.collection.objects.link(empty_obj)

        bpy.context.view_layer.update()
        inv_parent = empty_obj.matrix_world.inverted()
        for obj in group_objects:
            if obj.parent is not None and obj.parent.name in group_object_set:
                continue
            saved_world = obj.matrix_world.copy()
            obj.parent = empty_obj
            obj.matrix_parent_inverse = inv_parent.copy()
            obj.matrix_world = saved_world

        cutaway_objects_by_group[group_name] = group_objects
        created_group_names.append(group_name)

    bpy.context.view_layer.update()
    return created_group_names, cutaway_objects_by_group


def decimate_dense_meshes(scene, protected_objects, tri_threshold, target_tris_per_mesh, min_ratio=0.18):
    decimated_count = 0
    saved_tris = 0
    processed_meshes = set()

    for obj in scene.objects:
        if obj.type != "MESH" or not obj.data or obj.hide_viewport:
            continue
        if obj.name in protected_objects:
            continue
        mesh_data = obj.data
        if mesh_data.name in processed_meshes:
            continue
        processed_meshes.add(mesh_data.name)

        tri_count = count_mesh_triangles(mesh_data)
        if tri_count <= tri_threshold:
            continue

        ratio = max(min_ratio, min(0.85, float(target_tris_per_mesh) / float(tri_count)))
        modifier = obj.modifiers.new(name="_opensdl_decimate", type="DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = ratio
        modifier.use_collapse_triangulate = False

        depsgraph = bpy.context.evaluated_depsgraph_get()
        eval_obj = obj.evaluated_get(depsgraph)
        temp_mesh = bpy.data.meshes.new_from_object(eval_obj)
        obj.modifiers.remove(modifier)

        bm = bmesh.new()
        bm.from_mesh(temp_mesh)
        bm.to_mesh(mesh_data)
        bm.free()
        mesh_data.update()
        bpy.data.meshes.remove(temp_mesh, do_unlink=True)

        new_tris = count_mesh_triangles(mesh_data)
        saved_tris += max(0, tri_count - new_tris)
        decimated_count += 1

    return decimated_count, saved_tris


def join_mesh_bucket(scene, objects, merged_name):
    mesh_objects = [
        obj
        for obj in objects
        if obj.name in bpy.data.objects
        and obj.type == "MESH"
        and obj.data is not None
        and len(obj.data.polygons) > 0
        and not obj.hide_viewport
    ]
    if not mesh_objects:
        return None

    bucket_materials = []
    mat_to_slot = {}
    has_any_uv = False
    depsgraph = bpy.context.evaluated_depsgraph_get()

    for obj in mesh_objects:
        if len(obj.data.uv_layers) > 0:
            has_any_uv = True
        for mat in obj.data.materials:
            if mat not in mat_to_slot:
                mat_to_slot[mat] = len(bucket_materials)
                bucket_materials.append(mat)

    if not bucket_materials:
        mat_to_slot[None] = 0
        bucket_materials.append(None)

    dest_bm = bmesh.new()
    if has_any_uv:
        dest_bm.loops.layers.uv.new("UVMap")
    scratch_mesh = bpy.data.meshes.new(f"_scratch_{merged_name}")

    try:
        for obj in mesh_objects:
            temp_eval_mesh = None
            if obj.modifiers:
                eval_obj = obj.evaluated_get(depsgraph)
                temp_eval_mesh = bpy.data.meshes.new_from_object(eval_obj)
                src_mesh = temp_eval_mesh
            else:
                src_mesh = obj.data

            src_bm = bmesh.new()
            try:
                src_bm.from_mesh(src_mesh)
                if len(src_bm.faces) == 0:
                    continue

                uv_layers = src_bm.loops.layers.uv
                if has_any_uv:
                    if len(uv_layers) == 0:
                        uv_layers.new("UVMap")
                    else:
                        active_uv = uv_layers.active or uv_layers[0]
                        if active_uv.name != "UVMap":
                            target_uv = uv_layers.get("UVMap") or uv_layers.new("UVMap")
                            for face in src_bm.faces:
                                for loop in face.loops:
                                    loop[target_uv].uv = loop[active_uv].uv
                            active_uv = target_uv
                        for layer in list(uv_layers):
                            if layer != active_uv:
                                uv_layers.remove(layer)

                src_mats = list(src_mesh.materials)
                if src_mats:
                    slot_remap = [mat_to_slot.get(mat, 0) for mat in src_mats]
                    remap_len = len(slot_remap)
                    for face in src_bm.faces:
                        idx = face.material_index
                        face.material_index = slot_remap[idx] if 0 <= idx < remap_len else slot_remap[0]
                else:
                    default_slot = mat_to_slot.get(None, 0)
                    for face in src_bm.faces:
                        face.material_index = default_slot

                world_matrix = obj.matrix_world
                src_bm.transform(world_matrix)
                if world_matrix.determinant() < 0.0:
                    bmesh.ops.reverse_faces(src_bm, faces=list(src_bm.faces))

                src_bm.to_mesh(scratch_mesh)
                dest_bm.from_mesh(scratch_mesh)
            finally:
                src_bm.free()
                if temp_eval_mesh is not None:
                    bpy.data.meshes.remove(temp_eval_mesh, do_unlink=True)

        merged_mesh = bpy.data.meshes.new(f"{merged_name}_mesh")
        dest_bm.to_mesh(merged_mesh)
        for mat in bucket_materials:
            merged_mesh.materials.append(mat)
        merged_mesh.update()
    finally:
        dest_bm.free()
        bpy.data.meshes.remove(scratch_mesh, do_unlink=True)

    merged_obj = bpy.data.objects.new(merged_name, merged_mesh)
    scene.collection.objects.link(merged_obj)

    for obj in mesh_objects:
        if obj.name in bpy.data.objects:
            bpy.data.objects.remove(obj, do_unlink=True)

    return merged_obj


def merge_static_scene_buckets(scene, cutaway_objects_by_group, cutaway_names):
    cutaway_name_set = set(cutaway_names)
    cutaway_member_names = set()
    for objs in cutaway_objects_by_group.values():
        for obj in objs:
            cutaway_member_names.add(obj.name)

    final_cutaway_names = []
    for group_name in cutaway_names:
        objs = cutaway_objects_by_group.get(group_name, [])
        old_empty = bpy.data.objects.get(group_name)
        if old_empty is not None and old_empty.type == "EMPTY":
            old_empty.name = f"_old_{group_name}"
        merged = join_mesh_bucket(scene, objs, group_name)
        if old_empty is not None and old_empty.name in bpy.data.objects:
            bpy.data.objects.remove(old_empty, do_unlink=True)
        if merged is not None:
            final_cutaway_names.append(group_name)

    assigned_interior = set(cutaway_member_names)
    interior_buckets = []
    for top_col in list(scene.collection.children):
        bucket_objs = [
            obj
            for obj in top_col.all_objects
            if obj.name not in assigned_interior
            and obj.type == "MESH"
            and obj.data is not None
            and not obj.hide_viewport
        ]
        if bucket_objs:
            for obj in bucket_objs:
                assigned_interior.add(obj.name)
            bucket_label = f"Room_{slugify(top_col.name)}"
            interior_buckets.append((bucket_label, bucket_objs))

    loose_objs = [
        obj
        for obj in scene.objects
        if obj.name not in assigned_interior
        and obj.name not in cutaway_name_set
        and obj.type == "MESH"
        and obj.data is not None
        and not obj.hide_viewport
    ]
    if loose_objs:
        interior_buckets.append(("Room_Interior", loose_objs))

    for bucket_label, bucket_objs in interior_buckets:
        join_mesh_bucket(scene, bucket_objs, bucket_label)

    for obj in list(scene.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)

    bpy.context.view_layer.update()
    return final_cutaway_names


def export_scene_glb(filepath, use_meshopt):
    available_props = {prop.identifier for prop in bpy.ops.export_scene.gltf.get_rna_type().properties}
    kwargs = {
        "filepath": str(filepath),
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": True,
        "export_materials": "EXPORT",
        "export_cameras": False,
        "export_lights": False,
        "export_animations": False,
        "use_selection": False,
        "use_visible": True,
        "use_active_scene": True,
    }
    if "export_image_format" in available_props:
        img_prop = bpy.ops.export_scene.gltf.get_rna_type().properties["export_image_format"]
        valid_formats = {item.identifier for item in img_prop.enum_items}
        kwargs["export_image_format"] = "WEBP" if "WEBP" in valid_formats else "AUTO"
    if "export_image_quality" in available_props:
        kwargs["export_image_quality"] = 85
    elif "export_jpeg_quality" in available_props:
        kwargs["export_jpeg_quality"] = 85

    used_native_meshopt = False
    if use_meshopt and "export_meshopt_compression_enable" in available_props:
        kwargs["export_meshopt_compression_enable"] = True
        if "export_meshopt_extension" in available_props:
            kwargs["export_meshopt_extension"] = "EXT_meshopt_compression"
        used_native_meshopt = True

    filtered_kwargs = {key: val for key, val in kwargs.items() if key in available_props}
    bpy.ops.export_scene.gltf(**filtered_kwargs)

    used_gltfpack = False
    if use_meshopt and not used_native_meshopt:
        gltfpack_bin = shutil.which("gltfpack")
        if gltfpack_bin:
            packed_path = f"{filepath}.packed.glb"
            subprocess.run(
                [gltfpack_bin, "-i", str(filepath), "-o", packed_path, "-cc", "-kn"],
                check=True,
            )
            os.replace(packed_path, filepath)
            used_gltfpack = True

    return used_native_meshopt or used_gltfpack




def write_gltf_separate_source(raw_glb_path, source_dir):
    source_dir.mkdir(parents=True, exist_ok=True)
    raw_bytes = Path(raw_glb_path).read_bytes()
    gltf, bin_data = parse_glb_bytes(raw_bytes)
    bin_file = source_dir / "room.bin"
    bin_file.write_bytes(bytes(bin_data))
    if gltf.get("buffers"):
        gltf["buffers"][0]["uri"] = "room.bin"
        gltf["buffers"][0]["byteLength"] = len(bin_data)
    gltf_file = source_dir / "room.gltf"
    gltf_file.write_text(json.dumps(gltf, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return "gltf", "source/room.gltf"


def export_usd_source(source_dir):
    source_dir.mkdir(parents=True, exist_ok=True)
    usd_path = source_dir / "room.usda"
    available_props = {prop.identifier for prop in bpy.ops.wm.usd_export.get_rna_type().properties}
    kwargs = {
        "filepath": str(usd_path),
        "selected_objects_only": False,
        "export_animation": False,
        "export_materials": True,
        "export_normals": True,
        "export_uvmaps": True,
    }
    filtered = {key: val for key, val in kwargs.items() if key in available_props}
    bpy.ops.wm.usd_export(**filtered)
    return "openusd", "source/room.usda"


