import math
import statistics
from pathlib import Path

import bpy
from mathutils import Vector

from constants import CUTAWAY_DOT_THRESHOLD, CUTAWAY_NORMALS_GLTF
from scene_analysis import gltf_point_to_blender, object_world_bounds_zup

def pick_interior_ibl_position(scene, room_bounds_zup, floor_z):
    rmin, rmax = room_bounds_zup
    margin_x = min(0.40, (rmax[0] - rmin[0]) * 0.12)
    margin_y = min(0.40, (rmax[1] - rmin[1]) * 0.12)
    center_xy = Vector((0.5 * (rmin[0] + rmax[0]), 0.5 * (rmin[1] + rmax[1])))

    existing_panos = []
    for obj in scene.objects:
        if obj.type == "CAMERA" and obj.data and obj.data.type == "PANO":
            pos = obj.matrix_world.translation
            if (
                rmin[0] + margin_x <= pos.x <= rmax[0] - margin_x
                and rmin[1] + margin_y <= pos.y <= rmax[1] - margin_y
                and floor_z + 0.5 <= pos.z <= rmax[2] - 0.3
            ):
                dist = (Vector((pos.x, pos.y)) - center_xy).length
                existing_panos.append((dist, pos.copy()))
    if existing_panos:
        existing_panos.sort(key=lambda entry: entry[0])
        return existing_panos[0][1]

    eye_z = min(rmax[2] - 0.45, floor_z + min(1.55, 0.55 * (rmax[2] - floor_z)))
    mesh_boxes = []
    for obj in scene.objects:
        if obj.type != "MESH" or not obj.data or obj.hide_viewport or obj.hide_render:
            continue
        bounds = object_world_bounds_zup(obj)
        if bounds is None:
            continue
        if bounds[0][2] <= eye_z <= bounds[1][2]:
            dx = bounds[1][0] - bounds[0][0]
            dy = bounds[1][1] - bounds[0][1]
            if dx < (rmax[0] - rmin[0]) * 0.8 and dy < (rmax[1] - rmin[1]) * 0.8:
                mesh_boxes.append(bounds)

    best_pos = Vector((center_xy.x, center_xy.y, eye_z))
    best_score = -math.inf
    for frac_x in (0.5, 0.32, 0.68, 0.22, 0.78):
        for frac_y in (0.5, 0.32, 0.68, 0.22, 0.78):
            cand_x = rmin[0] + (rmax[0] - rmin[0]) * frac_x
            cand_y = rmin[1] + (rmax[1] - rmin[1]) * frac_y
            min_clearance = math.inf
            inside_obstacle = False
            for bmin, bmax in mesh_boxes:
                if bmin[0] <= cand_x <= bmax[0] and bmin[1] <= cand_y <= bmax[1]:
                    inside_obstacle = True
                    break
                dx = max(bmin[0] - cand_x, 0.0, cand_x - bmax[0])
                dy = max(bmin[1] - cand_y, 0.0, cand_y - bmax[1])
                min_clearance = min(min_clearance, math.hypot(dx, dy))
            if inside_obstacle:
                continue
            if not math.isfinite(min_clearance):
                min_clearance = 2.0
            dist_center = math.hypot(cand_x - center_xy.x, cand_y - center_xy.y)
            score = min(min_clearance, 1.2) * 2.0 - dist_center * 0.25
            if score > best_score:
                best_score = score
                best_pos = Vector((cand_x, cand_y, eye_z))
    return best_pos


def render_interior_exr_ibl(scene, room_bounds_zup, floor_z, samples, exr_path):
    probe_pos = pick_interior_ibl_position(scene, room_bounds_zup, floor_z)

    cam_data = bpy.data.cameras.new("_opensdl_ibl_cam_data")
    cam_data.type = "PANO"
    if hasattr(cam_data, "panorama_type"):
        cam_data.panorama_type = "EQUIRECTANGULAR"
    elif hasattr(cam_data, "cycles") and hasattr(cam_data.cycles, "panorama_type"):
        cam_data.cycles.panorama_type = "EQUIRECTANGULAR"
    cam_data.clip_start = 0.05
    cam_data.clip_end = 100.0

    cam_obj = bpy.data.objects.new("_opensdl_ibl_cam", cam_data)
    cam_obj.location = probe_pos
    cam_obj.rotation_euler = (math.pi * 0.5, 0.0, 0.0)
    scene.collection.objects.link(cam_obj)

    prev_camera = scene.camera
    prev_engine = scene.render.engine
    prev_res_x = scene.render.resolution_x
    prev_res_y = scene.render.resolution_y
    prev_pct = scene.render.resolution_percentage
    prev_filepath = scene.render.filepath
    prev_fmt = scene.render.image_settings.file_format
    prev_mode = scene.render.image_settings.color_mode
    prev_depth = scene.render.image_settings.color_depth
    prev_codec = scene.render.image_settings.exr_codec
    prev_samples = scene.cycles.samples
    prev_denoise = scene.cycles.use_denoising
    prev_clamp_dir = scene.cycles.sample_clamp_direct
    prev_clamp_ind = scene.cycles.sample_clamp_indirect

    try:
        scene.camera = cam_obj
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = max(8, int(samples))
        scene.cycles.use_denoising = True
        scene.cycles.sample_clamp_direct = 10.0
        scene.cycles.sample_clamp_indirect = 5.0
        scene.render.resolution_x = 512
        scene.render.resolution_y = 256
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "OPEN_EXR"
        scene.render.image_settings.color_mode = "RGB"
        scene.render.image_settings.color_depth = "16"
        scene.render.image_settings.exr_codec = "ZIP"
        scene.render.filepath = str(exr_path)
        bpy.ops.render.render(write_still=True)
    finally:
        scene.camera = prev_camera
        scene.render.engine = prev_engine
        scene.render.resolution_x = prev_res_x
        scene.render.resolution_y = prev_res_y
        scene.render.resolution_percentage = prev_pct
        scene.render.filepath = prev_filepath
        scene.render.image_settings.file_format = prev_fmt
        scene.render.image_settings.color_mode = prev_mode
        scene.render.image_settings.color_depth = prev_depth
        scene.render.image_settings.exr_codec = prev_codec
        scene.cycles.samples = prev_samples
        scene.cycles.use_denoising = prev_denoise
        scene.cycles.sample_clamp_direct = prev_clamp_dir
        scene.cycles.sample_clamp_indirect = prev_clamp_ind
        scene.collection.objects.unlink(cam_obj)
        bpy.data.objects.remove(cam_obj, do_unlink=True)
        bpy.data.cameras.remove(cam_data, do_unlink=True)

    return [round(float(val), 3) for val in probe_pos]


def calibrate_exposure_stops(scene, exr_path, explicit_override):
    if explicit_override is not None:
        return round(float(explicit_override), 3)

    scene_exposure = float(getattr(scene.view_settings, "exposure", 0.0))
    img = bpy.data.images.load(str(exr_path), check_existing=False)
    try:
        pixels = list(img.pixels)
        luminances = []
        step = 4 * 8
        for idx in range(0, len(pixels) - 3, step):
            lum = 0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2]
            if math.isfinite(lum) and lum > 1e-4:
                luminances.append(lum)
        if luminances:
            median_lum = statistics.median(luminances)
            auto_stops = math.log2(0.32 / max(1e-4, median_lum))
            if abs(scene_exposure) > 0.05:
                blended = 0.5 * scene_exposure + 0.5 * auto_stops
            else:
                blended = auto_stops
            return round(min(2.5, max(-4.0, blended)), 3)
    finally:
        bpy.data.images.remove(img, do_unlink=True)

    return round(min(2.5, max(-4.0, scene_exposure)), 3)


def render_cutaway_thumbnail(
    scene,
    overview_preset,
    room_bounds_gltf,
    cutaway_objects_by_group,
    samples,
    thumbnail_path,
):
    rmin = room_bounds_gltf["min"]
    rmax = room_bounds_gltf["max"]
    room_center_gltf = Vector(
        (
            0.5 * (rmin[0] + rmax[0]),
            0.5 * (rmin[1] + rmax[1]),
            0.5 * (rmin[2] + rmax[2]),
        )
    )
    cam_pos_gltf = Vector(overview_preset["position"])
    view_dir = cam_pos_gltf - room_center_gltf
    if view_dir.length_squared > 1e-12:
        view_dir.normalize()

    saved_visibility = []
    for group_name, objects in cutaway_objects_by_group.items():
        normal = Vector(CUTAWAY_NORMALS_GLTF[group_name]).normalized()
        if view_dir.dot(normal) > CUTAWAY_DOT_THRESHOLD:
            for obj in objects:
                saved_visibility.append((obj, obj.hide_render, obj.hide_viewport))
                obj.hide_render = True
                obj.hide_viewport = True

    cam_data = bpy.data.cameras.new("_opensdl_thumb_cam_data")
    cam_data.type = "PERSP"
    cam_data.sensor_fit = "VERTICAL"
    cam_data.lens_unit = "FOV"
    cam_data.angle = math.radians(float(overview_preset.get("fov", 38.0)))
    cam_data.clip_start = 0.05
    cam_data.clip_end = 200.0

    cam_obj = bpy.data.objects.new("_opensdl_thumb_cam", cam_data)
    cam_pos_blender = gltf_point_to_blender(overview_preset["position"])
    target_blender = gltf_point_to_blender(overview_preset["target"])
    direction = target_blender - cam_pos_blender
    cam_obj.location = cam_pos_blender
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_obj)

    prev_camera = scene.camera
    prev_engine = scene.render.engine
    prev_res_x = scene.render.resolution_x
    prev_res_y = scene.render.resolution_y
    prev_pct = scene.render.resolution_percentage
    prev_filepath = scene.render.filepath
    prev_fmt = scene.render.image_settings.file_format
    prev_mode = scene.render.image_settings.color_mode
    prev_depth = scene.render.image_settings.color_depth
    prev_samples = scene.cycles.samples
    prev_denoise = scene.cycles.use_denoising

    try:
        scene.camera = cam_obj
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = max(8, int(samples))
        scene.cycles.use_denoising = True
        scene.render.resolution_x = 1024
        scene.render.resolution_y = 640
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGB"
        scene.render.image_settings.color_depth = "8"
        scene.render.filepath = str(thumbnail_path)
        bpy.ops.render.render(write_still=True)
    finally:
        for obj, hide_render, hide_viewport in saved_visibility:
            obj.hide_render = hide_render
            obj.hide_viewport = hide_viewport
        scene.camera = prev_camera
        scene.render.engine = prev_engine
        scene.render.resolution_x = prev_res_x
        scene.render.resolution_y = prev_res_y
        scene.render.resolution_percentage = prev_pct
        scene.render.filepath = prev_filepath
        scene.render.image_settings.file_format = prev_fmt
        scene.render.image_settings.color_mode = prev_mode
        scene.render.image_settings.color_depth = prev_depth
        scene.cycles.samples = prev_samples
        scene.cycles.use_denoising = prev_denoise
        scene.collection.objects.unlink(cam_obj)
        bpy.data.objects.remove(cam_obj, do_unlink=True)
        bpy.data.cameras.remove(cam_data, do_unlink=True)


