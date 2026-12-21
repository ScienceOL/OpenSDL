import math
import re
import statistics

import bpy
from mathutils import Vector

from constants import (
    BENCH_PRIORITY_TOKENS,
    CUTAWAY_DOT_THRESHOLD,
    CUTAWAY_NORMALS_GLTF,
    NON_BENCH_OBJECT_TOKENS,
    slugify,
)
from materials import inspect_material_stats

def blender_point_to_gltf(point):
    return [
        round(float(point[0]), 4),
        round(float(point[2]), 4),
        round(float(-point[1]), 4),
    ]


def gltf_point_to_blender(point):
    return Vector((float(point[0]), float(-point[2]), float(point[1])))


def blender_bounds_to_gltf(bounds_min, bounds_max):
    return {
        "min": [
            round(float(bounds_min[0]), 4),
            round(float(bounds_min[2]), 4),
            round(float(-bounds_max[1]), 4),
        ],
        "max": [
            round(float(bounds_max[0]), 4),
            round(float(bounds_max[2]), 4),
            round(float(-bounds_min[1]), 4),
        ],
    }


def is_auxiliary_scene_name(scene_name):
    normalized = scene_name.strip().lower()
    return (
        normalized.startswith("detail")
        or normalized == "studio"
        or normalized.startswith("studio ")
        or normalized.startswith("preview")
    )


def count_mesh_triangles(mesh_data):
    if not mesh_data:
        return 0
    return sum(max(0, len(polygon.vertices) - 2) for polygon in mesh_data.polygons)


def select_primary_scene(explicit_name):
    if explicit_name:
        matched = bpy.data.scenes.get(explicit_name)
        if matched is None:
            available = [scene.name for scene in bpy.data.scenes]
            raise ValueError(f"Scene {explicit_name!r} not found; available scenes: {available}")
        return matched

    candidates = []
    for scene in bpy.data.scenes:
        mesh_count = sum(1 for obj in scene.objects if obj.type == "MESH" and obj.data)
        is_aux = is_auxiliary_scene_name(scene.name)
        candidates.append((not is_aux, mesh_count, scene))
    candidates.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
    if not candidates:
        raise RuntimeError("No scenes found in blend file")
    return candidates[0][2]


def object_world_bounds_zup(obj):
    if obj.type != "MESH" or not obj.data or not obj.bound_box:
        return None
    world_matrix = obj.matrix_world
    min_coord = [math.inf, math.inf, math.inf]
    max_coord = [-math.inf, -math.inf, -math.inf]
    for corner in obj.bound_box:
        world_corner = world_matrix @ Vector(corner)
        for axis in range(3):
            if world_corner[axis] < min_coord[axis]:
                min_coord[axis] = float(world_corner[axis])
            if world_corner[axis] > max_coord[axis]:
                max_coord[axis] = float(world_corner[axis])
    if not all(math.isfinite(val) for val in min_coord + max_coord):
        return None
    return (min_coord, max_coord)


def merge_bounds(bounds_list):
    valid = [entry for entry in bounds_list if entry is not None]
    if not valid:
        return None
    min_coord = [min(entry[0][axis] for entry in valid) for axis in range(3)]
    max_coord = [max(entry[1][axis] for entry in valid) for axis in range(3)]
    return (min_coord, max_coord)


def parse_excluded_tokens(raw_value):
    if not raw_value:
        return []
    return [token.strip().lower() for token in raw_value.split(",") if token.strip()]


def collection_matches_exclusion(collection_name, excluded_tokens):
    if not excluded_tokens:
        return False
    lowered = collection_name.strip().lower()
    for token in excluded_tokens:
        if lowered == token or lowered.startswith(token):
            return True
    return False


def gather_motion_collections(collection):
    found = []
    for child in collection.children:
        if child.name.lower().startswith("motion"):
            found.append(child.name)
        found.extend(gather_motion_collections(child))
    return found


def classify_collection_role(col_name, col_bounds, room_bounds):
    if col_bounds is None or room_bounds is None:
        return "studio" if "studio" in col_name.lower() else "other"

    cmin, cmax = col_bounds
    rmin, rmax = room_bounds
    span_x = max(1e-4, rmax[0] - rmin[0])
    span_y = max(1e-4, rmax[1] - rmin[1])
    span_z = max(1e-4, rmax[2] - rmin[2])

    dx = cmax[0] - cmin[0]
    dy = cmax[1] - cmin[1]
    dz = cmax[2] - cmin[2]
    lowered = col_name.lower()

    if cmax[2] <= rmin[2] + 0.25 and dx >= span_x * 0.45 and dy >= span_y * 0.45:
        return "floor"

    if (
        cmin[2] >= rmin[2] + span_z * 0.68
        and cmax[2] >= rmax[2] - 0.25
        and dx >= span_x * 0.45
        and dy >= span_y * 0.45
    ):
        return "Cutaway_Ceiling"

    wall_height_ok = dz >= span_z * 0.50
    if wall_height_ok:
        if dx <= 0.65 and cmin[0] >= rmax[0] - 0.65 and dy >= span_y * 0.45:
            return "Cutaway_East"
        if dx <= 0.65 and cmax[0] <= rmin[0] + 0.65 and dy >= span_y * 0.45:
            return "Cutaway_West"
        if dy <= 0.65 and cmin[1] >= rmax[1] - 0.65 and dx >= span_x * 0.45:
            return "Cutaway_North"
        if dy <= 0.65 and cmax[1] <= rmin[1] + 0.65 and dx >= span_x * 0.45:
            return "Cutaway_South"

    if any(token in lowered for token in ("bench", "island", "worktop", "casework", "imaging", "automation")):
        return "bench"
    if any(token in lowered for token in ("studio", "camera", "light")):
        return "studio"
    return "interior"


def build_object_top_collection_map(scene):
    mapping = {}
    for top_col in scene.collection.children:
        for obj in top_col.all_objects:
            mapping.setdefault(obj.name, top_col.name)
    return mapping


def detect_horizontal_bench_surfaces(scene, excluded_collections, cutaway_object_names):
    obj_to_col = build_object_top_collection_map(scene)
    raw_candidates = []

    for obj in scene.objects:
        if obj.type != "MESH" or not obj.data or obj.hide_viewport or obj.hide_render:
            continue
        if obj.name in cutaway_object_names:
            continue
        top_col_name = obj_to_col.get(obj.name, "")
        if top_col_name in excluded_collections:
            continue

        mesh_data = obj.data
        if not mesh_data.polygons:
            continue

        world_matrix = obj.matrix_world
        normal_matrix = world_matrix.to_3x3().inverted_safe().transposed()
        top_area = 0.0
        weighted_z = 0.0
        min_x = math.inf
        max_x = -math.inf
        min_y = math.inf
        max_y = -math.inf

        vertices = mesh_data.vertices
        for polygon in mesh_data.polygons:
            world_normal = normal_matrix @ polygon.normal
            if world_normal.length_squared <= 1e-12:
                continue
            world_normal.normalize()
            if world_normal.z <= 0.95:
                continue
            world_center = world_matrix @ polygon.center
            if not (0.65 <= world_center.z <= 1.10):
                continue

            poly_verts = [world_matrix @ vertices[vert_index].co for vert_index in polygon.vertices]
            if len(poly_verts) < 3:
                continue
            poly_area = 0.0
            origin = poly_verts[0]
            for vert_idx in range(1, len(poly_verts) - 1):
                edge_a = poly_verts[vert_idx] - origin
                edge_b = poly_verts[vert_idx + 1] - origin
                poly_area += 0.5 * edge_a.cross(edge_b).length
            if poly_area <= 1e-6:
                continue
            top_area += poly_area
            weighted_z += float(world_center.z) * poly_area
            for point in poly_verts:
                if point.x < min_x:
                    min_x = float(point.x)
                if point.x > max_x:
                    max_x = float(point.x)
                if point.y < min_y:
                    min_y = float(point.y)
                if point.y > max_y:
                    max_y = float(point.y)

        if top_area > 0.30 and math.isfinite(min_x):
            extent_x = max_x - min_x
            extent_y = max_y - min_y
            surface_z = weighted_z / top_area
            raw_candidates.append(
                {
                    "object": obj.name,
                    "collection": top_col_name,
                    "area": round(top_area, 4),
                    "surfaceZ": round(surface_z, 4),
                    "minX": round(min_x, 4),
                    "maxX": round(max_x, 4),
                    "minY": round(min_y, 4),
                    "maxY": round(max_y, 4),
                    "extentX": round(extent_x, 4),
                    "extentY": round(extent_y, 4),
                }
            )

    filtered = []
    for candidate in raw_candidates:
        if min(candidate["extentX"], candidate["extentY"]) < 0.35:
            continue
        lowered_name = candidate["object"].lower()
        if any(token in lowered_name for token in NON_BENCH_OBJECT_TOKENS):
            continue
        filtered.append(candidate)

    if not filtered:
        filtered = [
            candidate
            for candidate in raw_candidates
            if min(candidate["extentX"], candidate["extentY"]) >= 0.30
        ]

    unoccluded = []
    for candidate in filtered:
        cand_area_box = max(1e-6, candidate["extentX"] * candidate["extentY"])
        occluded = False
        for other in filtered:
            if other is candidate:
                continue
            dz = other["surfaceZ"] - candidate["surfaceZ"]
            if not (0.004 <= dz <= 0.35):
                continue
            overlap_x = max(0.0, min(candidate["maxX"], other["maxX"]) - max(candidate["minX"], other["minX"]))
            overlap_y = max(0.0, min(candidate["maxY"], other["maxY"]) - max(candidate["minY"], other["minY"]))
            if (overlap_x * overlap_y) / cand_area_box >= 0.55:
                occluded = True
                break
        if not occluded:
            unoccluded.append(candidate)

    priority = [
        candidate
        for candidate in unoccluded
        if any(token in candidate["object"].lower() for token in BENCH_PRIORITY_TOKENS)
    ]
    working_set = priority if priority else unoccluded

    clusters = []
    for candidate in working_set:
        clusters.append(
            {
                "collection": candidate["collection"],
                "surfaceZ": candidate["surfaceZ"],
                "area": candidate["area"],
                "minX": candidate["minX"],
                "maxX": candidate["maxX"],
                "minY": candidate["minY"],
                "maxY": candidate["maxY"],
                "objects": [candidate["object"]],
            }
        )

    merged_any = True
    while merged_any:
        merged_any = False
        idx_a = 0
        while idx_a < len(clusters):
            idx_b = idx_a + 1
            while idx_b < len(clusters):
                cluster_a = clusters[idx_a]
                cluster_b = clusters[idx_b]
                same_col = cluster_a["collection"] == cluster_b["collection"]
                same_height = abs(cluster_a["surfaceZ"] - cluster_b["surfaceZ"]) <= 0.015
                gap_x = max(
                    0.0,
                    max(cluster_a["minX"] - cluster_b["maxX"], cluster_b["minX"] - cluster_a["maxX"]),
                )
                gap_y = max(
                    0.0,
                    max(cluster_a["minY"] - cluster_b["maxY"], cluster_b["minY"] - cluster_a["maxY"]),
                )
                if same_col and same_height and gap_x <= 0.06 and gap_y <= 0.06:
                    total_area = cluster_a["area"] + cluster_b["area"]
                    cluster_a["surfaceZ"] = (
                        cluster_a["surfaceZ"] * cluster_a["area"]
                        + cluster_b["surfaceZ"] * cluster_b["area"]
                    ) / total_area
                    cluster_a["area"] = total_area
                    cluster_a["minX"] = min(cluster_a["minX"], cluster_b["minX"])
                    cluster_a["maxX"] = max(cluster_a["maxX"], cluster_b["maxX"])
                    cluster_a["minY"] = min(cluster_a["minY"], cluster_b["minY"])
                    cluster_a["maxY"] = max(cluster_a["maxY"], cluster_b["maxY"])
                    cluster_a["objects"].extend(cluster_b["objects"])
                    clusters.pop(idx_b)
                    merged_any = True
                else:
                    idx_b += 1
            idx_a += 1

    clusters.sort(key=lambda item: item["area"], reverse=True)

    benches_gltf = []
    used_ids = {}
    for cluster in clusters:
        raw_label = cluster["collection"] or cluster["objects"][0]
        raw_label = re.sub(r"^[0-9]+[a-z]?\s+", "", raw_label.strip(), flags=re.IGNORECASE)
        raw_label = raw_label.split("|")[0].strip()
        base_id = slugify(raw_label)
        count = used_ids.get(base_id, 0) + 1
        used_ids[base_id] = count
        bench_id = base_id if count == 1 else f"{base_id}_{count}"

        center_x = 0.5 * (cluster["minX"] + cluster["maxX"])
        center_y = 0.5 * (cluster["minY"] + cluster["maxY"])
        size_x = max(0.20, cluster["maxX"] - cluster["minX"])
        size_z = max(0.20, cluster["maxY"] - cluster["minY"])
        surface_y = round(cluster["surfaceZ"], 4)

        benches_gltf.append(
            {
                "id": bench_id,
                "center": [round(center_x, 4), surface_y, round(-center_y, 4)],
                "size": [round(size_x, 4), round(size_z, 4)],
                "surfaceY": surface_y,
            }
        )

    return raw_candidates, benches_gltf


def synthesize_fallback_bench(room_bounds_gltf, floor_y):
    rmin = room_bounds_gltf["min"]
    rmax = room_bounds_gltf["max"]
    cx = round(0.5 * (rmin[0] + rmax[0]), 4)
    cz = round(0.5 * (rmin[2] + rmax[2]), 4)
    sx = round(min(2.4, max(0.9, (rmax[0] - rmin[0]) * 0.45)), 4)
    sz = round(min(1.2, max(0.75, (rmax[2] - rmin[2]) * 0.30)), 4)
    surface_y = round(floor_y + 0.86, 4)
    return [{"id": "primary_bench", "center": [cx, surface_y, cz], "size": [sx, sz], "surfaceY": surface_y}]


def build_camera_presets(room_bounds_gltf, benches_gltf, floor_y):
    rmin = room_bounds_gltf["min"]
    rmax = room_bounds_gltf["max"]
    cx = 0.5 * (rmin[0] + rmax[0])
    cz = 0.5 * (rmin[2] + rmax[2])
    span_x = max(1.0, rmax[0] - rmin[0])
    span_y = max(1.0, rmax[1] - rmin[1])
    span_z = max(1.0, rmax[2] - rmin[2])
    max_horiz = max(span_x, span_z)

    overview_target = [round(cx, 4), round(floor_y + min(0.95, span_y * 0.34), 4), round(cz, 4)]
    overview_position = [
        round(cx + span_x * 0.84, 4),
        round(floor_y + max(span_y * 1.48, max_horiz * 0.64), 4),
        round(cz + span_z * 0.90, 4),
    ]

    front_target = [round(cx, 4), round(floor_y + min(0.95, span_y * 0.35), 4), round(cz, 4)]
    front_position = [
        round(cx, 4),
        round(floor_y + max(span_y * 0.88, max_horiz * 0.38), 4),
        round(rmax[2] + max_horiz * 0.78, 4),
    ]

    top_target = [round(cx, 4), round(floor_y + 0.85, 4), round(cz, 4)]
    top_position = [
        round(cx, 4),
        round(rmax[1] + max_horiz * 1.32, 4),
        round(cz + 0.16, 4),
    ]

    primary_bench = benches_gltf[0]
    bench_center = primary_bench["center"]
    bench_diag = math.hypot(primary_bench["size"][0], primary_bench["size"][1])
    bench_dist = max(1.8, min(3.4, bench_diag * 0.95))
    bench_target = [
        round(bench_center[0], 4),
        round(primary_bench["surfaceY"] + 0.24, 4),
        round(bench_center[2], 4),
    ]
    to_center_x = cx - bench_center[0]
    to_center_z = cz - bench_center[2]
    center_dist = math.hypot(to_center_x, to_center_z)
    if center_dist > 0.65:
        dir_x = to_center_x / center_dist
        dir_z = to_center_z / center_dist
        offset_x = dir_x * bench_dist * 0.86 + (-dir_z) * bench_dist * 0.30
        offset_z = dir_z * bench_dist * 0.86 + dir_x * bench_dist * 0.30
    else:
        offset_x = bench_dist * 0.68
        offset_z = bench_dist * 0.72
    bench_position = [
        round(bench_center[0] + offset_x, 4),
        round(primary_bench["surfaceY"] + bench_dist * 0.58, 4),
        round(bench_center[2] + offset_z, 4),
    ]

    return {
        "overview": {"position": overview_position, "target": overview_target, "fov": 38.0},
        "front": {"position": front_position, "target": front_target, "fov": 40.0},
        "top": {"position": top_position, "target": top_target, "fov": 36.0},
        "workbench": {"position": bench_position, "target": bench_target, "fov": 36.0},
    }


def analyze_scene(scene, excluded_tokens):
    excluded_col_names = set()
    for top_col in scene.collection.children:
        if collection_matches_exclusion(top_col.name, excluded_tokens):
            excluded_col_names.add(top_col.name)

    collection_bounds = {}
    all_mesh_bounds = []
    collection_summaries = []
    all_motion_collections = []

    for top_col in scene.collection.children:
        is_excluded = top_col.name in excluded_col_names
        meshes = [obj for obj in top_col.all_objects if obj.type == "MESH" and obj.data]
        unique_meshes = {obj.data.name for obj in meshes}
        tris = sum(count_mesh_triangles(obj.data) for obj in meshes)
        bounds = merge_bounds([object_world_bounds_zup(obj) for obj in meshes])
        collection_bounds[top_col.name] = bounds
        if not is_excluded and bounds is not None and "studio" not in top_col.name.lower():
            all_mesh_bounds.append(bounds)
        motions = gather_motion_collections(top_col)
        all_motion_collections.extend(motions)
        collection_summaries.append(
            {
                "name": top_col.name,
                "excluded": is_excluded,
                "objectCount": len(top_col.all_objects),
                "meshCount": len(meshes),
                "uniqueMeshCount": len(unique_meshes),
                "triangleCount": tris,
                "bboxZUp": (
                    {
                        "min": [round(val, 4) for val in bounds[0]],
                        "max": [round(val, 4) for val in bounds[1]],
                    }
                    if bounds
                    else None
                ),
                "bboxYUp": blender_bounds_to_gltf(bounds[0], bounds[1]) if bounds else None,
                "motionCollections": motions,
                "classifiedRole": "other",
            }
        )

    root_meshes = [
        obj
        for obj in scene.collection.objects
        if obj.type == "MESH" and obj.data
    ]
    for obj in root_meshes:
        bounds = object_world_bounds_zup(obj)
        if bounds is not None:
            all_mesh_bounds.append(bounds)

    room_bounds_zup = merge_bounds(all_mesh_bounds)
    if room_bounds_zup is None:
        raise RuntimeError(f"Scene {scene.name!r} has no exportable mesh geometry")

    cutaway_collections = {group_name: [] for group_name in CUTAWAY_NORMALS_GLTF}
    cutaway_object_names = set()
    floor_z = room_bounds_zup[0][2]

    for summary in collection_summaries:
        if summary["excluded"]:
            summary["classifiedRole"] = "excluded"
            continue
        bounds = collection_bounds[summary["name"]]
        role = classify_collection_role(summary["name"], bounds, room_bounds_zup)
        summary["classifiedRole"] = role
        if role == "floor" and bounds is not None:
            floor_z = bounds[1][2]
        elif role in cutaway_collections:
            cutaway_collections[role].append(summary["name"])
            top_col = scene.collection.children.get(summary["name"])
            if top_col:
                for obj in top_col.all_objects:
                    cutaway_object_names.add(obj.name)

    raw_bench_candidates, benches_gltf = detect_horizontal_bench_surfaces(
        scene, excluded_col_names, cutaway_object_names
    )
    room_bounds_gltf = blender_bounds_to_gltf(room_bounds_zup[0], room_bounds_zup[1])
    if not benches_gltf:
        benches_gltf = synthesize_fallback_bench(room_bounds_gltf, floor_z)

    lights = []
    cameras = []
    for obj in scene.objects:
        if obj.type == "LIGHT" and obj.data:
            lights.append(
                {
                    "name": obj.name,
                    "type": obj.data.type,
                    "energy": round(float(obj.data.energy), 2),
                    "positionZUp": [round(float(val), 3) for val in obj.matrix_world.translation],
                }
            )
        elif obj.type == "CAMERA" and obj.data:
            cameras.append(
                {
                    "name": obj.name,
                    "type": obj.data.type,
                    "lens": round(float(obj.data.lens), 2),
                    "positionZUp": [round(float(val), 3) for val in obj.matrix_world.translation],
                }
            )

    material_stats = inspect_material_stats(scene)

    return {
        "sceneName": scene.name,
        "excludedCollections": sorted(excluded_col_names),
        "roomBoundsZUp": room_bounds_zup,
        "roomBoundsGltf": room_bounds_gltf,
        "floorY": round(float(floor_z), 4),
        "collections": collection_summaries,
        "cutawayCollections": cutaway_collections,
        "cutawayObjectNames": cutaway_object_names,
        "rawBenchCandidates": raw_bench_candidates,
        "benchesGltf": benches_gltf,
        "lights": lights,
        "cameras": cameras,
        "materials": material_stats,
        "motionCollections": sorted(set(all_motion_collections)),
    }


