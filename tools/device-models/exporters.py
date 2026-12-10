"""GLB, OpenUSD (.usda), and VirtualAsset package metadata exporters."""

from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np

from geometry import HardwareModel, SubAssembly, merge_geometry, normalize_vectors


GLB_MAGIC = 0x46546C67
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942


def _group_meshes_by_material(
    assembly: SubAssembly,
) -> dict[str, list[tuple[np.ndarray, np.ndarray, np.ndarray]]]:
    by_material: dict[str, list[tuple[np.ndarray, np.ndarray, np.ndarray]]] = {}
    for part in assembly.parts:
        by_material.setdefault(part.material, []).append((part.positions, part.normals, part.indices))
    return by_material


def export_glb(model: HardwareModel, destination: Path) -> int:
    """Write a self-contained glTF 2.0 binary (.glb) preview model."""
    material_names = list(model.materials.keys())
    mat_index = {name: idx for idx, name in enumerate(material_names)}

    gltf_materials = []
    for name in material_names:
        spec = model.materials[name]
        entry: dict[str, object] = {
            "name": spec.name,
            "pbrMetallicRoughness": {
                "baseColorFactor": [round(float(val), 4) for val in spec.base_color],
                "metallicFactor": round(float(spec.metallic), 4),
                "roughnessFactor": round(float(spec.roughness), 4),
            },
        }
        if any(val > 0.0 for val in spec.emissive):
            entry["emissiveFactor"] = [round(float(val), 4) for val in spec.emissive]
        if spec.is_transparent:
            entry["alphaMode"] = "BLEND"
        if spec.double_sided:
            entry["doubleSided"] = True
        gltf_materials.append(entry)

    bin_chunks = bytearray()
    buffer_views: list[dict[str, object]] = []
    accessors: list[dict[str, object]] = []
    meshes: list[dict[str, object]] = []
    nodes: list[dict[str, object]] = [{"name": "Instrument", "children": []}]

    def append_bytes(raw: bytes, target: int) -> int:
        while len(bin_chunks) % 4 != 0:
            bin_chunks.append(0)
        offset = len(bin_chunks)
        bin_chunks.extend(raw)
        bv_idx = len(buffer_views)
        buffer_views.append(
            {
                "buffer": 0,
                "byteOffset": offset,
                "byteLength": len(raw),
                "target": target,
            }
        )
        return bv_idx

    for asm in model.assemblies:
        by_mat = _group_meshes_by_material(asm)
        primitives = []
        for mat_name, geom_list in by_mat.items():
            pos, nrm, idx = merge_geometry(geom_list)
            pos = np.ascontiguousarray(pos, dtype="<f4")
            nrm = np.ascontiguousarray(normalize_vectors(nrm), dtype="<f4")
            if not np.all(np.isfinite(pos)) or not np.all(np.isfinite(nrm)):
                raise ValueError(f"{model.slug}/{asm.name}: non-finite vertex data")

            pos_bv = append_bytes(pos.tobytes(), target=34962)
            pos_min = [float(val) for val in pos.min(axis=0)]
            pos_max = [float(val) for val in pos.max(axis=0)]
            pos_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": pos_bv,
                    "componentType": 5126,
                    "count": int(pos.shape[0]),
                    "type": "VEC3",
                    "min": pos_min,
                    "max": pos_max,
                }
            )

            nrm_bv = append_bytes(nrm.tobytes(), target=34962)
            nrm_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": nrm_bv,
                    "componentType": 5126,
                    "count": int(nrm.shape[0]),
                    "type": "VEC3",
                }
            )

            if int(pos.shape[0]) <= 65535:
                idx_arr = np.ascontiguousarray(idx, dtype="<u2")
                idx_comp = 5123
            else:
                idx_arr = np.ascontiguousarray(idx, dtype="<u4")
                idx_comp = 5125
            idx_bv = append_bytes(idx_arr.tobytes(), target=34963)
            idx_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": idx_bv,
                    "componentType": idx_comp,
                    "count": int(idx_arr.shape[0]),
                    "type": "SCALAR",
                }
            )

            primitives.append(
                {
                    "attributes": {"POSITION": pos_acc, "NORMAL": nrm_acc},
                    "indices": idx_acc,
                    "material": mat_index[mat_name],
                }
            )

        mesh_idx = len(meshes)
        meshes.append({"name": asm.name, "primitives": primitives})
        node_idx = len(nodes)
        nodes.append({"name": asm.name, "mesh": mesh_idx})
        children_list = nodes[0]["children"]
        assert isinstance(children_list, list)
        children_list.append(node_idx)

    while len(bin_chunks) % 4 != 0:
        bin_chunks.append(0)

    document = {
        "asset": {
            "version": "2.0",
            "generator": "OpenSDL Device Model Builder 1.0",
        },
        "scene": 0,
        "scenes": [{"name": "Scene", "nodes": [0]}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": gltf_materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_chunks)}],
    }

    json_bytes = bytearray(json.dumps(document, separators=(",", ":")).encode("utf-8"))
    while len(json_bytes) % 4 != 0:
        json_bytes.append(0x20)

    total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_chunks)
    header = struct.pack("<III", GLB_MAGIC, GLB_VERSION, total_length)
    json_header = struct.pack("<II", len(json_bytes), CHUNK_JSON)
    bin_header = struct.pack("<II", len(bin_chunks), CHUNK_BIN)

    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = bytes(header + json_header + json_bytes + bin_header + bin_chunks)
    destination.write_bytes(payload)
    return len(payload)


def _usd_id(raw: str) -> str:
    cleaned = "".join(ch if (ch.isalnum() or ch == "_") else "_" for ch in raw)
    if not cleaned or cleaned[0].isdigit():
        cleaned = f"_{cleaned}"
    return cleaned


def _fmt_vec3_list(arr: np.ndarray) -> str:
    return ", ".join(f"({vec[0]:.5f}, {vec[1]:.5f}, {vec[2]:.5f})" for vec in arr)


def export_usda(model: HardwareModel, destination: Path) -> int:
    """Write an OpenUSD ASCII (.usda) source model matching the GLB geometry."""
    lines: list[str] = [
        "#usda 1.0",
        "(",
        '    defaultPrim = "Instrument"',
        f'    doc = "{model.display_name} — OpenSDL Hardware Visual Asset"',
        "    metersPerUnit = 1",
        '    upAxis = "Y"',
        ")",
        "",
        'def Xform "Instrument"',
        "{",
        '    def Scope "Materials"',
        "    {",
    ]

    for mat_name, spec in model.materials.items():
        uid = _usd_id(mat_name)
        red, green, blue, alpha = spec.base_color
        er, eg, eb = spec.emissive
        lines.extend(
            [
                f'        def Material "{uid}"',
                "        {",
                f'            token outputs:surface.connect = </Instrument/Materials/{uid}/PreviewSurface.outputs:surface>',
                "",
                '            def Shader "PreviewSurface"',
                "            {",
                '                uniform token info:id = "UsdPreviewSurface"',
                f"                color3f inputs:diffuseColor = ({red:.4f}, {green:.4f}, {blue:.4f})",
                f"                color3f inputs:emissiveColor = ({er:.4f}, {eg:.4f}, {eb:.4f})",
                f"                float inputs:metallic = {spec.metallic:.4f}",
                f"                float inputs:opacity = {alpha:.4f}",
                f"                float inputs:roughness = {spec.roughness:.4f}",
                "                token outputs:surface",
                "            }",
                "        }",
                "",
            ]
        )

    lines.append("    }")
    lines.append("")

    for asm in model.assemblies:
        asm_id = _usd_id(asm.name)
        lines.append(f'    def Xform "{asm_id}"')
        lines.append("    {")
        by_mat = _group_meshes_by_material(asm)
        for mat_name, geom_list in by_mat.items():
            pos, nrm, idx = merge_geometry(geom_list)
            nrm = normalize_vectors(nrm)
            mesh_id = _usd_id(f"{asm.name}_{mat_name}")
            mat_id = _usd_id(mat_name)
            spec = model.materials[mat_name]
            mn = pos.min(axis=0)
            mx = pos.max(axis=0)
            tri_count = idx.shape[0] // 3
            counts_str = ", ".join(["3"] * tri_count)
            indices_str = ", ".join(str(int(val)) for val in idx)
            points_str = _fmt_vec3_list(pos)
            normals_str = _fmt_vec3_list(nrm)
            lines.extend(
                [
                    f'        def Mesh "{mesh_id}" (',
                    '            prepend apiSchemas = ["MaterialBindingAPI"]',
                    "        )",
                    "        {",
                    f"            uniform bool doubleSided = {1 if spec.double_sided else 0}",
                    f"            float3[] extent = [({mn[0]:.5f}, {mn[1]:.5f}, {mn[2]:.5f}), ({mx[0]:.5f}, {mx[1]:.5f}, {mx[2]:.5f})]",
                    f"            int[] faceVertexCounts = [{counts_str}]",
                    f"            int[] faceVertexIndices = [{indices_str}]",
                    f"            rel material:binding = </Instrument/Materials/{mat_id}>",
                    f"            normal3f[] normals = [{normals_str}] (",
                    '                interpolation = "vertex"',
                    "            )",
                    '            uniform token orientation = "rightHanded"',
                    f"            point3f[] points = [{points_str}]",
                    '            uniform token subdivisionScheme = "none"',
                    "        }",
                    "",
                ]
            )
        lines.append("    }")
        lines.append("")

    lines.append("}")
    text = "\n".join(lines) + "\n"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding="utf-8", newline="\n")
    return len(text.encode("utf-8"))


def write_package_metadata(
    model: HardwareModel,
    slug_dir: Path,
    license_source_path: Path,
) -> None:
    """Write asset.yaml, LICENSE, and SOURCE.md for a hardware VirtualAsset package."""
    package_dir = slug_dir / "package"
    package_dir.mkdir(parents=True, exist_ok=True)

    manifest = {
        "apiVersion": "assets.opensdl.org/v1alpha1",
        "kind": "VirtualAsset",
        "metadata": {
            "name": model.slug,
            "displayName": model.display_name,
            "version": "1.0.0",
            "description": model.description,
            "tags": model.tags,
            "license": {
                "spdx": "CC-BY-NC-4.0",
                "file": "LICENSE",
            },
        },
        "spec": {
            "type": model.asset_type,
            "source": {
                "format": "openusd",
                "root": "source/model.usda",
            },
            "preview": {
                "model": "preview.glb",
                "thumbnail": "thumbnail.png",
            },
            "capabilities": ["visual", "opensdl-device"],
            "bindings": {
                "deviceTypes": model.device_types,
            },
            "compatibility": {
                "runtimes": [
                    {
                        "name": "opensdl",
                        "versions": [">=0.5.0"],
                        "status": "expected",
                    }
                ]
            },
        },
    }
    (package_dir / "asset.yaml").write_text(
        json.dumps(manifest, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )

    cc_body = license_source_path.read_text(encoding="utf-8")
    license_header = (
        f"{model.display_name} / {model.slug} / 1.0.0\n"
        f"Copyright 2026 OpenSDL / LiyanLabs.\n"
        f"Attribution: OpenSDL / LiyanLabs. License: CC BY-NC 4.0.\n"
        f"Source: https://github.com/ScienceOL/OpenSDL/tree/main/assets/hardware/{model.slug}\n"
        f"License URL: https://creativecommons.org/licenses/by-nc/4.0/\n\n"
    )
    (package_dir / "LICENSE").write_text(
        license_header + cc_body,
        encoding="utf-8",
        newline="\n",
    )

    source_md = (
        f"# {model.display_name}: original hardware visual asset\n\n"
        f"{model.description}\n\n"
        "This package is an original procedural visual/device asset built by "
        "`tools/device-models/build_device_models.py` with no third-party CAD, "
        "meshes, or manufacturer proprietary assets. Dimensions are representative "
        "metre-scale engineering proportions intended for topology visualization and "
        "OpenSDL device binding.\n\n"
        "Models, geometry definitions, and derived preview assets use CC BY-NC 4.0 "
        "with OpenSDL / LiyanLabs attribution.\n"
    )
    (slug_dir / "SOURCE.md").write_text(source_md, encoding="utf-8", newline="\n")
