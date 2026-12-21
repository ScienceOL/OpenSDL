import json
import struct
from pathlib import Path

from constants import (
    CHUNK_BIN,
    CHUNK_JSON,
    GLB_MAGIC,
    GLB_VERSION,
    MAX_PREVIEW_BYTES,
    MAX_ROOM_GLB_JSON_BYTES,
    OPENEXR_MAGIC,
)

def parse_glb_bytes(glb_bytes):
    if len(glb_bytes) < 20:
        raise ValueError("GLB shorter than 20 bytes")
    magic, version, total_length = struct.unpack_from("<III", glb_bytes, 0)
    if magic != GLB_MAGIC or version != GLB_VERSION:
        raise ValueError(f"Invalid GLB header magic={magic:#x} version={version}")
    if total_length != len(glb_bytes):
        raise ValueError(f"GLB length mismatch: header={total_length} actual={len(glb_bytes)}")

    offset = 12
    json_doc = None
    bin_data = bytearray()
    while offset < len(glb_bytes):
        chunk_len, chunk_type = struct.unpack_from("<II", glb_bytes, offset)
        chunk_start = offset + 8
        chunk_end = chunk_start + chunk_len
        chunk_payload = glb_bytes[chunk_start:chunk_end]
        if chunk_type == CHUNK_JSON:
            json_doc = json.loads(chunk_payload.decode("utf-8"))
        elif chunk_type == CHUNK_BIN:
            bin_data = bytearray(chunk_payload)
        offset = chunk_end

    if json_doc is None:
        raise ValueError("GLB is missing JSON chunk")
    return json_doc, bin_data


def build_glb_bytes(json_doc, bin_data):
    json_raw = json.dumps(json_doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_pad = (4 - (len(json_raw) % 4)) % 4
    json_chunk = json_raw + (b" " * json_pad)

    bin_pad = (4 - (len(bin_data) % 4)) % 4
    bin_chunk = bytes(bin_data) + (b"\x00" * bin_pad)

    total_length = 12 + 8 + len(json_chunk) + (8 + len(bin_chunk) if bin_chunk else 0)
    out = bytearray()
    out.extend(struct.pack("<III", GLB_MAGIC, GLB_VERSION, total_length))
    out.extend(struct.pack("<II", len(json_chunk), CHUNK_JSON))
    out.extend(json_chunk)
    if bin_chunk:
        out.extend(struct.pack("<II", len(bin_chunk), CHUNK_BIN))
        out.extend(bin_chunk)
    return bytes(out)


def inject_exr_and_room_layout(glb_path, exr_bytes, layout_v2):
    raw_bytes = Path(glb_path).read_bytes()
    gltf, bin_data = parse_glb_bytes(raw_bytes)

    if not exr_bytes.startswith(OPENEXR_MAGIC):
        raise ValueError("Rendered EXR does not begin with OpenEXR magic bytes")

    buffers = gltf.setdefault("buffers", [])
    if not buffers:
        buffers.append({"byteLength": 0})
    bin_pad = (4 - (len(bin_data) % 4)) % 4
    if bin_pad:
        bin_data.extend(b"\x00" * bin_pad)

    exr_offset = len(bin_data)
    exr_length = len(exr_bytes)
    bin_data.extend(exr_bytes)
    tail_pad = (4 - (len(bin_data) % 4)) % 4
    if tail_pad:
        bin_data.extend(b"\x00" * tail_pad)
    buffers[0]["byteLength"] = len(bin_data)

    buffer_views = gltf.setdefault("bufferViews", [])
    env_buffer_view_index = len(buffer_views)
    buffer_views.append(
        {
            "buffer": 0,
            "byteOffset": exr_offset,
            "byteLength": exr_length,
        }
    )

    exported_node_names = {
        node.get("name")
        for node in gltf.get("nodes", [])
        if isinstance(node, dict) and isinstance(node.get("name"), str)
    }
    valid_cutaways = [
        group for group in layout_v2.get("cutawayGroups", []) if group["node"] in exported_node_names
    ]
    layout_final = dict(layout_v2)
    layout_final["environmentBufferView"] = env_buffer_view_index
    layout_final["cutawayGroups"] = valid_cutaways
    if not valid_cutaways and layout_final.get("topology") == "enclosed":
        layout_final["topology"] = "cutaway"

    scene_index = int(gltf.get("scene", 0))
    scenes = gltf.get("scenes", [])
    if not scenes or scene_index >= len(scenes):
        raise ValueError(f"Invalid default scene index {scene_index}")
    scene_entry = scenes[scene_index]
    extras = scene_entry.setdefault("extras", {})
    extras["laboratory"] = layout_final

    final_bytes = build_glb_bytes(gltf, bin_data)
    Path(glb_path).write_bytes(final_bytes)
    return final_bytes, layout_final, gltf


def verify_room_glb(glb_bytes):
    if len(glb_bytes) > MAX_PREVIEW_BYTES:
        raise ValueError(
            f"preview.glb is {len(glb_bytes)} bytes, exceeding 32 MiB ({MAX_PREVIEW_BYTES} bytes)"
        )
    json_chunk_len = struct.unpack_from("<I", glb_bytes, 12)[0]
    if json_chunk_len > MAX_ROOM_GLB_JSON_BYTES:
        raise ValueError(
            f"preview.glb JSON chunk is {json_chunk_len} bytes, exceeding 4 MiB ({MAX_ROOM_GLB_JSON_BYTES} bytes)"
        )
    gltf, bin_data = parse_glb_bytes(glb_bytes)
    scene_index = int(gltf.get("scene", 0))
    layout = gltf["scenes"][scene_index]["extras"]["laboratory"]
    env_index = int(layout["environmentBufferView"])
    if env_index >= 0:
        env_view = gltf["bufferViews"][env_index]
        if env_view.get("buffer") != 0:
            raise ValueError("environmentBufferView must reference buffer 0")
        if "EXT_meshopt_compression" in env_view.get("extensions", {}):
            raise ValueError("environmentBufferView must not use EXT_meshopt_compression")
        start = int(env_view.get("byteOffset", 0))
        end = start + int(env_view["byteLength"])
        if bytes(bin_data[start : start + 4]) != OPENEXR_MAGIC or end > len(bin_data):
            raise ValueError("environmentBufferView does not point to valid OpenEXR bytes")

    node_names = {
        node.get("name") for node in gltf.get("nodes", []) if isinstance(node, dict) and node.get("name")
    }
    for group in layout.get("cutawayGroups", []):
        if group["node"] not in node_names:
            raise ValueError(f"cutawayGroups node {group['node']!r} missing from GLB nodes[]")

    textured_material_indices = set()
    for mat_idx, mat in enumerate(gltf.get("materials", [])):
        pbr = mat.get("pbrMetallicRoughness", {})
        if (
            "baseColorTexture" in pbr
            or "metallicRoughnessTexture" in pbr
            or "normalTexture" in mat
            or "occlusionTexture" in mat
            or "emissiveTexture" in mat
        ):
            textured_material_indices.add(mat_idx)
    for mesh_idx, mesh in enumerate(gltf.get("meshes", [])):
        for prim_idx, prim in enumerate(mesh.get("primitives", [])):
            mat_idx = prim.get("material")
            if mat_idx in textured_material_indices and "TEXCOORD_0" not in prim.get("attributes", {}):
                raise ValueError(
                    f"meshes[{mesh_idx}].primitives[{prim_idx}] uses textured material {mat_idx} without TEXCOORD_0"
                )




def yaml_quote(text):
    return json.dumps(str(text), ensure_ascii=False)


def write_package_metadata(output_dir, args, source_format, source_root):
    description = (
        args.description.strip()
        if args.description and args.description.strip()
        else (
            f"Photorealistic laboratory room ({args.display_name}) converted from Blender "
            f"with embedded Cycles EXR IBL, dynamic cutaway walls, and calibrated benchtop surfaces."
        )
    )
    asset_yaml = (
        "apiVersion: assets.opensdl.org/v1alpha1\n"
        "kind: VirtualAsset\n"
        "metadata:\n"
        f"  name: {yaml_quote(args.name)}\n"
        f"  displayName: {yaml_quote(args.display_name.strip())}\n"
        f"  version: {yaml_quote(args.version)}\n"
        f"  description: {yaml_quote(description)}\n"
        "  tags:\n"
        "    - laboratory\n"
        "  license:\n"
        f"    spdx: {yaml_quote(args.license_spdx)}\n"
        "    file: LICENSE\n"
        "spec:\n"
        "  type: scene\n"
        "  source:\n"
        f"    format: {source_format}\n"
        f"    root: {source_root}\n"
        "  preview:\n"
        "    model: preview.glb\n"
        "    thumbnail: thumbnail.png\n"
        "  capabilities:\n"
        "    - visual\n"
        "    - scene\n"
    )
    (output_dir / "asset.yaml").write_text(asset_yaml, encoding="utf-8")

    license_text = (
        f"SPDX-License-Identifier: {args.license_spdx}\n\n"
        f"Asset: {args.display_name.strip()} ({args.name} {args.version})\n"
        f"Licensed under {args.license_spdx}.\n"
    )
    (output_dir / "LICENSE").write_text(license_text, encoding="utf-8")


