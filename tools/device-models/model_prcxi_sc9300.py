"""Procedural model builder for the PRCXI SC9300 pipetting workstation."""

from __future__ import annotations

import math

from geometry import (
    HardwareModel,
    MaterialSpec,
    SubAssembly,
    add_part,
    ground_and_center,
    mat4_rot_x,
    mat4_translate,
    merge_geometry,
    transform_mesh,
)
from primitives import (
    make_beveled_box,
    make_box,
    make_cylinder,
    make_frustum,
)


def build_prcxi_sc9300_workstation() -> HardwareModel:
    """Build the PRCXI SC9300 96-channel automated pipetting workstation model."""
    materials = {
        "CabinetWhite": MaterialSpec("CabinetWhite", (0.91, 0.94, 0.97, 1.0), metallic=0.06, roughness=0.28),
        "PrcxiNavy": MaterialSpec("PrcxiNavy", (0.10, 0.17, 0.30, 1.0), metallic=0.28, roughness=0.34),
        "BrushedAluminum": MaterialSpec("BrushedAluminum", (0.76, 0.80, 0.86, 1.0), metallic=0.86, roughness=0.26),
        "DeckSteel": MaterialSpec("DeckSteel", (0.26, 0.30, 0.36, 1.0), metallic=0.78, roughness=0.32),
        "TipRackTeal": MaterialSpec("TipRackTeal", (0.10, 0.70, 0.84, 1.0), metallic=0.10, roughness=0.28),
        "ReagentBlue": MaterialSpec("ReagentBlue", (0.15, 0.48, 0.94, 1.0), metallic=0.14, roughness=0.24),
        "PipetteTipPoly": MaterialSpec("PipetteTipPoly", (0.78, 0.88, 0.94, 1.0), metallic=0.05, roughness=0.22),
        "ScreenGlow": MaterialSpec(
            "ScreenGlow",
            (0.10, 0.34, 0.56, 1.0),
            metallic=0.15,
            roughness=0.12,
            emissive=(0.14, 0.62, 0.88),
        ),
        "StatusLed": MaterialSpec(
            "StatusLed",
            (0.16, 0.92, 0.76, 1.0),
            metallic=0.10,
            roughness=0.18,
            emissive=(0.12, 0.82, 0.68),
        ),
        "SafetyGlass": MaterialSpec(
            "SafetyGlass",
            (0.54, 0.86, 0.96, 0.14),
            metallic=0.05,
            roughness=0.06,
            double_sided=True,
        ),
        "RubberDark": MaterialSpec("RubberDark", (0.09, 0.10, 0.12, 1.0), metallic=0.04, roughness=0.76),
    }

    cabinet_asm = SubAssembly("CabinetEnclosure")

    for idx_f, (fx, fz) in enumerate([(-0.26, -0.18), (0.26, -0.18), (-0.26, 0.18), (0.26, 0.18)]):
        add_part(
            cabinet_asm,
            f"LevelFoot_{idx_f}",
            "RubberDark",
            make_cylinder(0.022, 0.016, radial_segs=12, bevel=0.0),
            mat4_translate(fx, 0.008, fz),
        )

    add_part(
        cabinet_asm,
        "LowerBaseNavy",
        "PrcxiNavy",
        make_beveled_box(0.61, 0.092, 0.45, bevel=0.008),
        mat4_translate(0.0, 0.062, 0.0),
    )
    add_part(
        cabinet_asm,
        "FrontAccentBar",
        "TipRackTeal",
        make_box(0.46, 0.012, 0.010),
        mat4_translate(-0.04, 0.084, 0.224),
    )
    for louver in range(4):
        add_part(
            cabinet_asm,
            f"IntakeVent_{louver}",
            "RubberDark",
            make_box(0.14, 0.005, 0.006),
            mat4_translate(-0.18, 0.036 + louver * 0.010, 0.224),
        )

    add_part(
        cabinet_asm,
        "RearWall",
        "CabinetWhite",
        make_beveled_box(0.61, 0.36, 0.062, bevel=0.008),
        mat4_translate(0.0, 0.282, -0.194),
    )
    add_part(
        cabinet_asm,
        "RearInnerPanel",
        "PrcxiNavy",
        make_box(0.52, 0.30, 0.012),
        mat4_translate(0.0, 0.278, -0.160),
    )

    for side_idx, sx in enumerate((-0.285, 0.285)):
        add_part(
            cabinet_asm,
            f"FrontPillar_{side_idx}",
            "CabinetWhite",
            make_beveled_box(0.040, 0.36, 0.056, bevel=0.006),
            mat4_translate(sx, 0.282, 0.197),
        )
        add_part(
            cabinet_asm,
            f"SideLowerRail_{side_idx}",
            "CabinetWhite",
            make_box(0.036, 0.030, 0.36),
            mat4_translate(sx, 0.118, 0.0),
        )

    add_part(
        cabinet_asm,
        "TopCanopyWhite",
        "CabinetWhite",
        make_beveled_box(0.62, 0.084, 0.46, bevel=0.010),
        mat4_translate(0.0, 0.498, 0.0),
    )
    add_part(
        cabinet_asm,
        "TopFasciaNavy",
        "PrcxiNavy",
        make_beveled_box(0.56, 0.044, 0.016, bevel=0.004),
        mat4_translate(0.0, 0.498, 0.228),
    )
    add_part(
        cabinet_asm,
        "TopStatusStrip",
        "StatusLed",
        make_box(0.18, 0.006, 0.008),
        mat4_translate(-0.14, 0.498, 0.236),
    )

    add_part(
        cabinet_asm,
        "LeftGlassPanel",
        "SafetyGlass",
        make_box(0.006, 0.31, 0.32),
        mat4_translate(-0.292, 0.292, 0.005),
    )
    add_part(
        cabinet_asm,
        "RightGlassPanel",
        "SafetyGlass",
        make_box(0.006, 0.31, 0.32),
        mat4_translate(0.292, 0.292, 0.005),
    )
    add_part(
        cabinet_asm,
        "FrontSashGlass",
        "SafetyGlass",
        make_box(0.52, 0.084, 0.006),
        mat4_translate(0.0, 0.414, 0.214),
    )
    add_part(
        cabinet_asm,
        "FrontSashHandle",
        "BrushedAluminum",
        make_box(0.525, 0.010, 0.014),
        mat4_translate(0.0, 0.370, 0.218),
    )

    screen_mat = mat4_translate(0.205, 0.095, 0.236) @ mat4_rot_x(math.radians(-30.0))
    add_part(
        cabinet_asm,
        "TouchscreenBezel",
        "PrcxiNavy",
        make_beveled_box(0.132, 0.088, 0.018, bevel=0.004),
        screen_mat,
    )
    add_part(
        cabinet_asm,
        "TouchscreenDisplay",
        "ScreenGlow",
        make_box(0.114, 0.068, 0.004),
        screen_mat @ mat4_translate(0.0, 0.002, 0.009),
    )
    add_part(
        cabinet_asm,
        "PowerIndicatorButton",
        "StatusLed",
        make_cylinder(0.0055, 0.006, radial_segs=10),
        screen_mat @ mat4_translate(0.048, -0.034, 0.009) @ mat4_rot_x(math.radians(90.0)),
    )

    deck_asm = SubAssembly("WorkDeckAndLabware")
    add_part(
        deck_asm,
        "WorkDeckPlate",
        "DeckSteel",
        make_beveled_box(0.53, 0.018, 0.34, bevel=0.003),
        mat4_translate(0.0, 0.114, 0.010),
    )

    col_x = [-0.165, 0.0, 0.165]
    row_z = [-0.072, 0.078]

    for r_idx, rz in enumerate(row_z):
        for c_idx, cx in enumerate(col_x):
            add_part(
                deck_asm,
                f"DeckNest_{r_idx}_{c_idx}",
                "RubberDark",
                make_box(0.138, 0.006, 0.096),
                mat4_translate(cx, 0.125, rz),
            )

    for r_idx, rz in enumerate(row_z):
        cx = col_x[0]
        add_part(
            deck_asm,
            f"TipRackBox_{r_idx}",
            "PrcxiNavy",
            make_beveled_box(0.128, 0.044, 0.086, bevel=0.003),
            mat4_translate(cx, 0.150, rz),
        )
        add_part(
            deck_asm,
            f"TipRackWafer_{r_idx}",
            "TipRackTeal",
            make_box(0.124, 0.008, 0.082),
            mat4_translate(cx, 0.174, rz),
        )
        tip_geoms = []
        base_tip = make_cylinder(0.0034, 0.009, radial_segs=5)
        for ti in range(5):
            for tj in range(3):
                tx = cx - 0.044 + ti * 0.022
                tz = rz - 0.022 + tj * 0.022
                tip_geoms.append(transform_mesh(*base_tip, mat4_translate(tx, 0.181, tz)))
        add_part(deck_asm, f"TipRackArray_{r_idx}", "PipetteTipPoly", merge_geometry(tip_geoms))

    for r_idx, rz in enumerate(row_z):
        cx = col_x[1]
        add_part(
            deck_asm,
            f"MicroplateSkirt_{r_idx}",
            "CabinetWhite",
            make_beveled_box(0.128, 0.018, 0.086, bevel=0.002),
            mat4_translate(cx, 0.137, rz),
        )
        well_mat = "ReagentBlue" if r_idx == 0 else "TipRackTeal"
        well_geoms = []
        base_well = make_cylinder(0.0040, 0.006, radial_segs=5)
        for wi in range(5):
            for wj in range(3):
                wx = cx - 0.044 + wi * 0.022
                wz = rz - 0.022 + wj * 0.022
                well_geoms.append(transform_mesh(*base_well, mat4_translate(wx, 0.147, wz)))
        add_part(deck_asm, f"MicroplateWells_{r_idx}", well_mat, merge_geometry(well_geoms))

    add_part(
        deck_asm,
        "ReagentReservoirFrame",
        "CabinetWhite",
        make_beveled_box(0.128, 0.036, 0.086, bevel=0.003),
        mat4_translate(col_x[2], 0.146, row_z[0]),
    )
    add_part(
        deck_asm,
        "ReagentLiquid",
        "ReagentBlue",
        make_box(0.114, 0.008, 0.072),
        mat4_translate(col_x[2], 0.161, row_z[0]),
    )
    add_part(
        deck_asm,
        "TipWasteChute",
        "DeckSteel",
        make_beveled_box(0.124, 0.042, 0.084, bevel=0.003),
        mat4_translate(col_x[2], 0.149, row_z[1]),
    )
    add_part(
        deck_asm,
        "TipWasteSlot",
        "RubberDark",
        make_box(0.098, 0.006, 0.058),
        mat4_translate(col_x[2], 0.168, row_z[1]),
    )

    gantry_asm = SubAssembly("GantryAndPipettorHead")
    for rail_idx, rz in enumerate((-0.118, 0.118)):
        add_part(
            gantry_asm,
            f"GantryXRail_{rail_idx}",
            "BrushedAluminum",
            make_box(0.54, 0.024, 0.024),
            mat4_translate(0.0, 0.434, rz),
        )
    head_x = -0.005
    head_z = 0.045
    add_part(
        gantry_asm,
        "GantryYBridge",
        "BrushedAluminum",
        make_box(0.036, 0.034, 0.275),
        mat4_translate(head_x, 0.412, 0.0),
    )
    for truck_idx, ez in enumerate((-0.118, 0.118)):
        add_part(
            gantry_asm,
            f"GantryEndTruck_{truck_idx}",
            "PrcxiNavy",
            make_box(0.068, 0.044, 0.040),
            mat4_translate(head_x, 0.422, ez),
        )

    add_part(
        gantry_asm,
        "ZCarriageHousing",
        "CabinetWhite",
        make_beveled_box(0.118, 0.148, 0.092, bevel=0.006),
        mat4_translate(head_x, 0.342, head_z),
    )
    add_part(
        gantry_asm,
        "ZHeadNavyCap",
        "PrcxiNavy",
        make_beveled_box(0.122, 0.028, 0.096, bevel=0.004),
        mat4_translate(head_x, 0.408, head_z),
    )
    add_part(
        gantry_asm,
        "ZHeadStatusBand",
        "TipRackTeal",
        make_box(0.120, 0.010, 0.008),
        mat4_translate(head_x, 0.354, head_z + 0.046),
    )
    for rod_idx, sx in enumerate((-0.046, 0.046)):
        add_part(
            gantry_asm,
            f"ZGuideRod_{rod_idx}",
            "BrushedAluminum",
            make_cylinder(0.006, 0.165, radial_segs=10),
            mat4_translate(head_x + sx, 0.335, head_z - 0.052),
        )
    add_part(
        gantry_asm,
        "Manifold96Block",
        "DeckSteel",
        make_beveled_box(0.124, 0.022, 0.084, bevel=0.003),
        mat4_translate(head_x, 0.258, head_z),
    )
    nozzle_geoms = []
    tip_cone_geoms = []
    base_nozzle = make_cylinder(0.0028, 0.018, radial_segs=5)
    base_cone = make_frustum(0.0009, 0.0027, 0.034, radial_segs=5)
    for ni in range(5):
        for nj in range(3):
            nx = head_x - 0.044 + ni * 0.022
            nz = head_z - 0.022 + nj * 0.022
            nozzle_geoms.append(transform_mesh(*base_nozzle, mat4_translate(nx, 0.240, nz)))
            tip_cone_geoms.append(transform_mesh(*base_cone, mat4_translate(nx, 0.214, nz)))
    add_part(gantry_asm, "NozzleBarrels96", "BrushedAluminum", merge_geometry(nozzle_geoms))
    add_part(gantry_asm, "LoadedTips96", "PipetteTipPoly", merge_geometry(tip_cone_geoms))

    model = HardwareModel(
        slug="prcxi-sc9300-workstation",
        display_name="PRCXI SC9300 Pipetting Workstation",
        asset_type="instrument",
        description=(
            "Original OpenSDL physical hardware visual asset representing a PRCXI SC9300 "
            "96-channel automated benchtop pipetting workstation with off-white and navy "
            "enclosure, translucent cyan protective sash, X/Y aluminum gantry, vertical "
            "96-channel pipettor head, stainless work deck with microplates and tip racks, "
            "and an angled front touchscreen console."
        ),
        tags=["original", "pipetting", "liquid-handler", "prcxi-sc9300"],
        device_types=["prcxi.sc9300"],
        materials=materials,
        assemblies=[cabinet_asm, deck_asm, gantry_asm],
        camera_azimuth_deg=30.0,
        camera_elevation_deg=21.0,
        camera_fov_deg=29.0,
        camera_margin=1.22,
    )
    ground_and_center(model)
    return model
