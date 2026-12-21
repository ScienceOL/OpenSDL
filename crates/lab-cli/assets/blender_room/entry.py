#!/usr/bin/env python3
"""Convert a Blender (.blend) laboratory scene into an OpenSDL v2 simulation room package."""

import argparse
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

import bpy

from constants import CUTAWAY_NORMALS_GLTF, DNS_LABEL_RE, SEMVER_RE
from geometry import (
    build_cutaway_groups_in_scene,
    decimate_dense_meshes,
    exclude_collections_from_scene,
    export_scene_glb,
    export_usd_source,
    merge_static_scene_buckets,
    write_gltf_separate_source,
)
from glb_packaging import (
    inject_exr_and_room_layout,
    verify_room_glb,
    write_package_metadata,
)
from lighting import (
    calibrate_exposure_stops,
    render_cutaway_thumbnail,
    render_interior_exr_ibl,
)
from materials import inspect_material_stats, prepare_materials_for_gltf
from scene_analysis import (
    analyze_scene,
    build_camera_presets,
    count_mesh_triangles,
    is_auxiliary_scene_name,
    parse_excluded_tokens,
    select_primary_scene,
)

def parse_cli_args():
    argv = sys.argv
    script_args = argv[argv.index("--") + 1 :] if "--" in argv else []

    parser = argparse.ArgumentParser(
        description="Inspect or convert a Blender laboratory room into an OpenSDL v2 scene package."
    )
    mode_group = parser.add_mutually_exclusive_group(required=True)
    mode_group.add_argument(
        "--inspect",
        action="store_true",
        help="Inspect scenes, collections, candidate benches, walls, materials, and motion groups as JSON.",
    )
    mode_group.add_argument(
        "--convert",
        action="store_true",
        help="Convert the Blender room into a complete OpenSDL v2 simulation room package.",
    )

    parser.add_argument("--scene", default=None, help="Explicit Blender scene name to use.")
    parser.add_argument("--json-out", default=None, help="Optional file path to write JSON summary.")
    parser.add_argument("--output", default=None, help="Output package directory for --convert.")
    parser.add_argument("--name", default=None, help="Lowercase DNS slug for metadata.name.")
    parser.add_argument("--display-name", default=None, help="Human-readable room title.")
    parser.add_argument("--description", default=None, help="Package description for asset.yaml.")
    parser.add_argument("--version", default="1.0.0", help="Semantic version without leading v.")
    parser.add_argument("--license-spdx", default="CC-BY-4.0", help="SPDX license expression.")
    parser.add_argument(
        "--exclude-collections",
        default="",
        help="Comma-separated top-level collection names or prefixes to exclude.",
    )
    parser.add_argument(
        "--target-max-mb",
        type=float,
        default=24.0,
        help="Target maximum preview.glb size in MiB (capped at 32 MiB).",
    )
    parser.add_argument(
        "--ibl-samples",
        type=int,
        default=32,
        help="Cycles render samples for interior equirectangular EXR IBL.",
    )
    parser.add_argument(
        "--thumbnail-samples",
        type=int,
        default=24,
        help="Cycles render samples for cutaway hero thumbnail.png.",
    )
    parser.add_argument(
        "--exposure-stops",
        type=float,
        default=None,
        help="Explicit exposureStops override (otherwise auto-calibrated from Cycles exposure and EXR).",
    )
    parser.add_argument(
        "--bake-procedural",
        action="store_true",
        help="Bake compact tileable PBR maps for procedural Cycles materials.",
    )
    parser.add_argument(
        "--cutaway-auto",
        dest="cutaway_auto",
        action="store_true",
        default=True,
        help="Automatically group exterior walls and ceiling into dynamic Cutaway_* groups (default: enabled).",
    )
    parser.add_argument(
        "--no-cutaway-auto",
        dest="cutaway_auto",
        action="store_false",
        help="Disable automatic exterior wall/ceiling cutaway grouping.",
    )
    parser.add_argument(
        "--topology",
        choices=("enclosed", "cutaway"),
        default=None,
        help="Explicit RoomLayout topology override.",
    )
    parser.add_argument(
        "--export-usd",
        action="store_true",
        help="Export source/room.usda (OpenUSD) as spec.source instead of source/room.gltf.",
    )
    parser.add_argument(
        "--benches-json",
        default=None,
        help="Optional JSON file overriding detected glTF Y-up bench descriptors.",
    )
    parser.add_argument(
        "--no-meshopt",
        action="store_true",
        help="Disable EXT_meshopt_compression during GLB export.",
    )

    parsed = parser.parse_args(script_args)
    if parsed.convert:
        if not parsed.output:
            parser.error("--convert requires --output <package-dir>")
        if not parsed.name:
            parser.error("--convert requires --name <slug>")
        if not DNS_LABEL_RE.match(parsed.name):
            parser.error(f"--name {parsed.name!r} must be a lowercase DNS label (a-z, 0-9, '-')")
        if not parsed.display_name or not parsed.display_name.strip():
            parser.error("--convert requires a non-empty --display-name <title>")
        if not SEMVER_RE.match(parsed.version):
            parser.error(f"--version {parsed.version!r} must be semver without a leading 'v'")
        if parsed.target_max_mb <= 0.0 or parsed.target_max_mb > 32.0:
            parser.error("--target-max-mb must be in (0, 32]")
    return parsed




def run_inspect(args):
    excluded_tokens = parse_excluded_tokens(args.exclude_collections)
    scene = select_primary_scene(args.scene)
    analysis = analyze_scene(scene, excluded_tokens)
    camera_presets = build_camera_presets(
        analysis["roomBoundsGltf"], analysis["benchesGltf"], analysis["floorY"]
    )

    scenes_summary = []
    for candidate_scene in bpy.data.scenes:
        meshes = [obj for obj in candidate_scene.objects if obj.type == "MESH" and obj.data]
        scenes_summary.append(
            {
                "name": candidate_scene.name,
                "engine": candidate_scene.render.engine,
                "isAuxiliary": is_auxiliary_scene_name(candidate_scene.name),
                "objectCount": len(candidate_scene.objects),
                "meshCount": len(meshes),
                "triangleCount": sum(count_mesh_triangles(obj.data) for obj in meshes),
                "lightsCount": sum(1 for obj in candidate_scene.objects if obj.type == "LIGHT"),
                "camerasCount": sum(1 for obj in candidate_scene.objects if obj.type == "CAMERA"),
            }
        )

    cutaway_preview = [
        {
            "node": group_name,
            "normal": CUTAWAY_NORMALS_GLTF[group_name],
            "collections": cols,
        }
        for group_name, cols in analysis["cutawayCollections"].items()
        if cols
    ]

    report = {
        "blenderVersion": bpy.app.version_string,
        "blendPath": bpy.data.filepath,
        "selectedScene": scene.name,
        "scenes": scenes_summary,
        "boundsBlenderZUp": {
            "min": [round(val, 4) for val in analysis["roomBoundsZUp"][0]],
            "max": [round(val, 4) for val in analysis["roomBoundsZUp"][1]],
        },
        "boundsGltfYUp": analysis["roomBoundsGltf"],
        "floorY": analysis["floorY"],
        "collections": analysis["collections"],
        "benchCandidatesRaw": analysis["rawBenchCandidates"],
        "benchesGltf": analysis["benchesGltf"],
        "cutawayCandidates": cutaway_preview,
        "cameraPresets": camera_presets,
        "lightsCount": len(analysis["lights"]),
        "lights": analysis["lights"],
        "camerasCount": len(analysis["cameras"]),
        "cameras": analysis["cameras"],
        "materials": analysis["materials"],
        "motionCollections": analysis["motionCollections"],
    }

    payload = json.dumps(report, indent=2)
    if args.json_out:
        Path(args.json_out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json_out).write_text(payload, encoding="utf-8")
    print(payload)




def run_convert(args):
    started = time.monotonic()
    def log_stage(message):
        elapsed = time.monotonic() - started
        print(f"[opensdl-room {elapsed:6.1f}s] {message}", file=sys.stderr, flush=True)

    output_dir = Path(args.output).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    source_dir = output_dir / "source"
    preview_glb_path = output_dir / "preview.glb"
    thumbnail_path = output_dir / "thumbnail.png"

    excluded_tokens = parse_excluded_tokens(args.exclude_collections)
    scene = select_primary_scene(args.scene)
    if bpy.context.window:
        bpy.context.window.scene = scene

    initial_analysis = analyze_scene(scene, excluded_tokens)
    excluded_obj_count = exclude_collections_from_scene(scene, initial_analysis["excludedCollections"])

    analysis = analyze_scene(scene, [])
    benches_gltf = analysis["benchesGltf"]
    if args.benches_json:
        benches_gltf = json.loads(Path(args.benches_json).read_text(encoding="utf-8"))
        if not isinstance(benches_gltf, list) or not benches_gltf:
            raise ValueError("--benches-json must contain a non-empty JSON array of bench objects")

    camera_presets = build_camera_presets(
        analysis["roomBoundsGltf"], benches_gltf, analysis["floorY"]
    )

    with tempfile.TemporaryDirectory(prefix="opensdl_room_") as temp_dir:
        temp_exr_path = Path(temp_dir) / "environment.exr"
        temp_raw_glb = Path(temp_dir) / "raw_export.glb"

        log_stage(f"Rendering interior Cycles EXR IBL ({args.ibl_samples} samples)...")
        ibl_probe_pos = render_interior_exr_ibl(
            scene,
            analysis["roomBoundsZUp"],
            analysis["floorY"],
            args.ibl_samples,
            temp_exr_path,
        )
        exr_bytes = temp_exr_path.read_bytes()
        exposure_stops = calibrate_exposure_stops(scene, temp_exr_path, args.exposure_stops)

        created_cutaway_names = []
        cutaway_objects_by_group = {}
        if args.cutaway_auto:
            created_cutaway_names, cutaway_objects_by_group = build_cutaway_groups_in_scene(
                scene, analysis["cutawayCollections"]
            )

        log_stage(f"Rendering cutaway hero thumbnail ({args.thumbnail_samples} samples)...")
        render_cutaway_thumbnail(
            scene,
            camera_presets["overview"],
            analysis["roomBoundsGltf"],
            cutaway_objects_by_group,
            args.thumbnail_samples,
            thumbnail_path,
        )

        log_stage("Preparing PBR materials...")
        baked_mat_count = prepare_materials_for_gltf(scene, args.bake_procedural, temp_dir)

        protected_objects = set(analysis["cutawayObjectNames"])
        for col_summary in analysis["collections"]:
            if col_summary["classifiedRole"] in ("floor", "bench"):
                top_col = scene.collection.children.get(col_summary["name"])
                if top_col:
                    for obj in top_col.all_objects:
                        protected_objects.add(obj.name)

        total_tris_before = sum(
            count_mesh_triangles(obj.data)
            for obj in scene.objects
            if obj.type == "MESH" and obj.data and not obj.hide_viewport
        )
        total_decimated = 0
        use_meshopt = not args.no_meshopt
        target_bytes = int(args.target_max_mb * 1024 * 1024)

        tri_budget = 600_000 if use_meshopt else 240_000
        if total_tris_before > tri_budget:
            log_stage(f"Decimating dense meshes (>15k tris, total={total_tris_before})...")
            count_pass, saved_pass_tris = decimate_dense_meshes(
                scene, protected_objects, tri_threshold=15_000, target_tris_per_mesh=10_000
            )
            del saved_pass_tris
            total_decimated += count_pass

        log_stage("Merging static scene buckets via bmesh...")
        created_cutaway_names = merge_static_scene_buckets(
            scene, cutaway_objects_by_group, created_cutaway_names
        )
        protected_objects = set(created_cutaway_names)
        for obj in scene.objects:
            if obj.name.startswith("Room_01_") or "floor" in obj.name.lower() or "bench" in obj.name.lower() or "island" in obj.name.lower():
                protected_objects.add(obj.name)

        log_stage("Exporting preview GLB...")
        used_meshopt = export_scene_glb(temp_raw_glb, use_meshopt=use_meshopt)

        escalation_passes = [
            (5_000, 3_500, 0.20),
            (1_500, 1_100, 0.22),
            (600, 450, 0.25),
        ]
        for threshold, target_tris, min_ratio in escalation_passes:
            projected = temp_raw_glb.stat().st_size + len(exr_bytes) + 65_536
            if projected <= target_bytes:
                break
            count_pass, saved_pass_tris = decimate_dense_meshes(
                scene,
                protected_objects,
                tri_threshold=threshold,
                target_tris_per_mesh=target_tris,
                min_ratio=min_ratio,
            )
            del saved_pass_tris
            total_decimated += count_pass
            if count_pass == 0:
                break
            used_meshopt = export_scene_glb(temp_raw_glb, use_meshopt=use_meshopt)

        log_stage("Writing source assets and embedding EXR + RoomLayout v2...")
        if args.export_usd:
            source_format, source_root = export_usd_source(source_dir)
        else:
            source_format, source_root = write_gltf_separate_source(temp_raw_glb, source_dir)

        shutil.copyfile(temp_raw_glb, preview_glb_path)
        cutaway_groups = [
            {"node": group_name, "normal": CUTAWAY_NORMALS_GLTF[group_name]}
            for group_name in created_cutaway_names
        ]
        topology = args.topology or ("enclosed" if cutaway_groups else "cutaway")
        layout_v2 = {
            "benches": benches_gltf,
            "floorY": analysis["floorY"],
            "bounds": analysis["roomBoundsGltf"],
            "exposureStops": exposure_stops,
            "environmentBufferView": -1,
            "topology": topology,
            "lightingMode": "baked-ibl",
            "cutawayGroups": cutaway_groups,
            "cameraPresets": camera_presets,
        }
        final_glb_bytes, final_layout, exported_gltf = inject_exr_and_room_layout(
            preview_glb_path, exr_bytes, layout_v2
        )
        del exported_gltf
        verify_room_glb(final_glb_bytes)

    write_package_metadata(output_dir, args, source_format, source_root)

    total_tris_after = sum(
        count_mesh_triangles(obj.data)
        for obj in scene.objects
        if obj.type == "MESH" and obj.data and not obj.hide_viewport
    )
    result = {
        "status": "ok",
        "outputDir": str(output_dir),
        "sceneName": scene.name,
        "excludedObjects": excluded_obj_count,
        "trianglesBefore": total_tris_before,
        "trianglesAfter": total_tris_after,
        "decimatedMeshes": total_decimated,
        "bakedMaterials": baked_mat_count,
        "meshoptCompressed": used_meshopt,
        "iblProbePositionZUp": ibl_probe_pos,
        "exrBytes": len(exr_bytes),
        "previewGlbBytes": len(final_glb_bytes),
        "previewGlbMiB": round(len(final_glb_bytes) / (1024 * 1024), 3),
        "thumbnailBytes": thumbnail_path.stat().st_size,
        "sourceFormat": source_format,
        "sourceRoot": source_root,
        "layout": final_layout,
    }
    payload = json.dumps(result, indent=2)
    if args.json_out:
        Path(args.json_out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json_out).write_text(payload, encoding="utf-8")
    print(payload)


def main():
    args = parse_cli_args()
    if args.inspect:
        run_inspect(args)
    else:
        run_convert(args)


if __name__ == "__main__":
    main()
