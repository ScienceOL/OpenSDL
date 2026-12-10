#!/usr/bin/env python3
"""Build OpenSDL-Hub VirtualAsset 3D packages for physical laboratory hardware.

Generates self-contained glTF 2.0 binary previews (preview.glb), matching ASCII
OpenUSD sources (source/model.usda), asset.yaml manifests, CC BY-NC 4.0 LICENSE
files, SOURCE.md records, and software-rendered 512x512 RGBA studio thumbnails
for five physical hardware device families under OpenSDL/assets/hardware/.
"""

from __future__ import annotations

import sys
from pathlib import Path

OPENSDL_ROOT = Path(__file__).resolve().parents[2]
HARDWARE_ROOT = OPENSDL_ROOT / "assets" / "hardware"
INSTRUMENTS_ROOT = OPENSDL_ROOT / "assets" / "instruments"
CC_BY_NC_LICENSE_PATH = INSTRUMENTS_ROOT / "LICENSE"


def build_all() -> None:
    tool_dir = str(Path(__file__).resolve().parent)
    if tool_dir not in sys.path:
        sys.path.insert(0, tool_dir)

    from exporters import export_glb, export_usda, write_package_metadata
    from model_cameras import build_onvif_ptz_camera, build_orbbec_gemini_335
    from model_elite_es66 import build_elite_es66_robot
    from model_prcxi_sc9300 import build_prcxi_sc9300_workstation
    from model_xyz_stage import build_xyz_linear_stage
    from renderer import render_thumbnail

    builders = [
        build_elite_es66_robot,
        build_prcxi_sc9300_workstation,
        build_onvif_ptz_camera,
        build_orbbec_gemini_335,
        build_xyz_linear_stage,
    ]

    for builder in builders:
        model = builder()
        slug_dir = HARDWARE_ROOT / model.slug
        package_dir = slug_dir / "package"
        write_package_metadata(model, slug_dir, CC_BY_NC_LICENSE_PATH)

        glb_bytes = export_glb(model, package_dir / "preview.glb")
        usda_bytes = export_usda(model, package_dir / "source" / "model.usda")
        thumb_bytes = render_thumbnail(model, package_dir / "thumbnail.png", size=512)

        total_verts = sum(part.positions.shape[0] for asm in model.assemblies for part in asm.parts)
        total_tris = sum(part.indices.shape[0] // 3 for asm in model.assemblies for part in asm.parts)
        print(
            f"[OK] {model.slug:26s} | verts={total_verts:5d} tris={total_tris:5d} | "
            f"glb={glb_bytes / 1024:6.1f} KiB | usda={usda_bytes / 1024:7.1f} KiB | "
            f"thumb={thumb_bytes / 1024:5.1f} KiB"
        )


if __name__ == "__main__":
    build_all()
