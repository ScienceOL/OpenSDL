"""Procedural model builder for the Laiyu XYZ motorized linear stage."""

from __future__ import annotations

import math

from geometry import (
    HardwareModel,
    MaterialSpec,
    SubAssembly,
    add_part,
    ground_and_center,
    mat4_rot_y,
    mat4_rot_z,
    mat4_translate,
    merge_geometry,
    transform_mesh,
)
from primitives import (
    make_beveled_box,
    make_box,
    make_cylinder,
    make_rounded_rect_extrude,
    make_sphere,
    make_torus,
)


def build_xyz_linear_stage() -> HardwareModel:
    """Build the Laiyu XYZ motorized linear rail stage model."""
    materials = {
        "ExtrusionSilver": MaterialSpec("ExtrusionSilver", (0.78, 0.82, 0.87, 1.0), metallic=0.86, roughness=0.25),
        "AnodizedDark": MaterialSpec("AnodizedDark", (0.14, 0.16, 0.21, 1.0), metallic=0.52, roughness=0.38),
        "NemaBlack": MaterialSpec("NemaBlack", (0.09, 0.10, 0.13, 1.0), metallic=0.36, roughness=0.46),
        "CarriageCobalt": MaterialSpec("CarriageCobalt", (0.10, 0.45, 0.92, 1.0), metallic=0.64, roughness=0.24),
        "ChromeSteel": MaterialSpec("ChromeSteel", (0.87, 0.90, 0.94, 1.0), metallic=0.95, roughness=0.14),
        "CouplerMetal": MaterialSpec("CouplerMetal", (0.72, 0.76, 0.81, 1.0), metallic=0.90, roughness=0.22),
        "SlotRecess": MaterialSpec("SlotRecess", (0.06, 0.07, 0.09, 1.0), metallic=0.22, roughness=0.62),
        "LimitLed": MaterialSpec(
            "LimitLed",
            (0.16, 0.92, 0.74, 1.0),
            metallic=0.10,
            roughness=0.18,
            emissive=(0.12, 0.80, 0.64),
        ),
    }

    rail_asm = SubAssembly("AluminumRailBase")
    rail_cx = 0.040
    rail_len = 0.320

    add_part(
        rail_asm,
        "RailBaseFloor",
        "ExtrusionSilver",
        make_beveled_box(rail_len, 0.018, 0.088, bevel=0.0025),
        mat4_translate(rail_cx, 0.015, 0.0),
    )
    for side_idx, sz in enumerate((-0.036, 0.036)):
        add_part(
            rail_asm,
            f"RailSideWall_{side_idx}",
            "ExtrusionSilver",
            make_beveled_box(rail_len, 0.028, 0.016, bevel=0.002),
            mat4_translate(rail_cx, 0.034, sz),
        )
        add_part(
            rail_asm,
            f"RailTSlot_{side_idx}",
            "SlotRecess",
            make_box(rail_len - 0.008, 0.007, 0.003),
            mat4_translate(rail_cx, 0.032, sz + (0.0072 if sz > 0 else -0.0072)),
        )

    for foot_idx, fx in enumerate((-0.100, 0.180)):
        add_part(
            rail_asm,
            f"RailFoot_{foot_idx}",
            "AnodizedDark",
            make_box(0.034, 0.006, 0.108),
            mat4_translate(fx, 0.003, 0.0),
        )

    for block_idx, bx in enumerate((-0.112, 0.192)):
        add_part(
            rail_asm,
            f"EndBlock_{block_idx}",
            "AnodizedDark",
            make_beveled_box(0.024, 0.062, 0.092, bevel=0.0035),
            mat4_translate(bx, 0.044, 0.0),
        )
        add_part(
            rail_asm,
            f"BearingCollar_{block_idx}",
            "ChromeSteel",
            make_cylinder(0.014, 0.028, radial_segs=16, bevel=0.002),
            mat4_translate(bx, 0.046, 0.0) @ mat4_rot_z(math.radians(90.0)),
        )
        for bolt_idx, (by, bz) in enumerate([(0.065, -0.034), (0.065, 0.034), (0.024, -0.034), (0.024, 0.034)]):
            out_x = bx + (-0.013 if block_idx == 0 else 0.013)
            add_part(
                rail_asm,
                f"EndBolt_{block_idx}_{bolt_idx}",
                "ChromeSteel",
                make_cylinder(0.0034, 0.004, radial_segs=8),
                mat4_translate(out_x, by, bz) @ mat4_rot_z(math.radians(90.0)),
            )

    add_part(
        rail_asm,
        "LimitSwitchBody",
        "AnodizedDark",
        make_beveled_box(0.022, 0.016, 0.014, bevel=0.002),
        mat4_translate(-0.070, 0.048, 0.050),
    )
    add_part(
        rail_asm,
        "LimitSwitchLed",
        "LimitLed",
        make_sphere(0.0032, u_segs=8, v_segs=6),
        mat4_translate(-0.070, 0.056, 0.054),
    )

    motor_asm = SubAssembly("StepperMotorDrive")
    for post_idx, (py, pz) in enumerate([(0.068, -0.024), (0.068, 0.024), (0.024, -0.024), (0.024, 0.024)]):
        add_part(
            motor_asm,
            f"MotorStandoff_{post_idx}",
            "ExtrusionSilver",
            make_cylinder(0.0048, 0.044, radial_segs=10),
            mat4_translate(-0.146, py, pz) @ mat4_rot_z(math.radians(90.0)),
        )
    add_part(
        motor_asm,
        "MotorMountPlate",
        "AnodizedDark",
        make_beveled_box(0.010, 0.062, 0.062, bevel=0.0025),
        mat4_translate(-0.172, 0.046, 0.0),
    )

    coupler_mat = mat4_translate(-0.146, 0.046, 0.0) @ mat4_rot_z(math.radians(90.0))
    add_part(
        motor_asm,
        "FlexibleCoupler",
        "CouplerMetal",
        make_cylinder(0.0125, 0.032, radial_segs=18, bevel=0.002),
        coupler_mat,
    )
    for groove_idx, groove_y in enumerate((-0.005, 0.0, 0.005)):
        add_part(
            motor_asm,
            f"CouplerGroove_{groove_idx}",
            "SlotRecess",
            make_torus(0.0122, 0.0012, major_segs=16, minor_segs=6),
            coupler_mat @ mat4_translate(0.0, groove_y, 0.0),
        )

    motor_y = 0.046
    nema_rot = mat4_rot_y(math.radians(90.0))
    add_part(
        motor_asm,
        "NemaFrontBell",
        "ExtrusionSilver",
        make_rounded_rect_extrude(0.058, 0.058, 0.014, corner_r=0.008, corner_segs=3, bevel=0.0015),
        mat4_translate(-0.184, motor_y, 0.0) @ nema_rot,
    )
    add_part(
        motor_asm,
        "NemaStatorStack",
        "NemaBlack",
        make_rounded_rect_extrude(0.056, 0.056, 0.044, corner_r=0.006, corner_segs=3, bevel=0.0),
        mat4_translate(-0.213, motor_y, 0.0) @ nema_rot,
    )
    for band_idx, bx in enumerate((-0.201, -0.213, -0.225)):
        add_part(
            motor_asm,
            f"StatorBand_{band_idx}",
            "SlotRecess",
            make_rounded_rect_extrude(0.057, 0.057, 0.003, corner_r=0.006, corner_segs=3, bevel=0.0),
            mat4_translate(bx, motor_y, 0.0) @ nema_rot,
        )
    add_part(
        motor_asm,
        "NemaRearBell",
        "AnodizedDark",
        make_rounded_rect_extrude(0.058, 0.058, 0.016, corner_r=0.008, corner_segs=3, bevel=0.0015),
        mat4_translate(-0.243, motor_y, 0.0) @ nema_rot,
    )
    add_part(
        motor_asm,
        "EncoderCap",
        "ExtrusionSilver",
        make_cylinder(0.016, 0.012, radial_segs=14, bevel=0.0015),
        mat4_translate(-0.255, motor_y, 0.0) @ mat4_rot_z(math.radians(90.0)),
    )
    add_part(
        motor_asm,
        "MotorCablePlug",
        "NemaBlack",
        make_box(0.018, 0.016, 0.018),
        mat4_translate(-0.236, motor_y + 0.032, 0.0),
    )

    rods_asm = SubAssembly("LeadscrewAndGuideRods")
    add_part(
        rods_asm,
        "LeadscrewShaft",
        "ChromeSteel",
        make_cylinder(0.0068, 0.305, radial_segs=14),
        mat4_translate(rail_cx, 0.046, 0.0) @ mat4_rot_z(math.radians(90.0)),
    )
    thread_geoms = []
    base_ring = make_torus(0.0072, 0.0010, major_segs=12, minor_segs=5)
    ring_rot = mat4_rot_z(math.radians(90.0))
    for ring_idx in range(20):
        tx = -0.092 + ring_idx * 0.014
        if 0.015 < tx < 0.115:
            continue
        thread_geoms.append(transform_mesh(*base_ring, mat4_translate(tx, 0.046, 0.0) @ ring_rot))
    add_part(rods_asm, "LeadscrewThreads", "CouplerMetal", merge_geometry(thread_geoms))

    for guide_idx, gz in enumerate((-0.025, 0.025)):
        add_part(
            rods_asm,
            f"GuideRod_{guide_idx}",
            "ChromeSteel",
            make_cylinder(0.0055, 0.305, radial_segs=12),
            mat4_translate(rail_cx, 0.048, gz) @ mat4_rot_z(math.radians(90.0)),
        )

    carriage_asm = SubAssembly("SlidingCarriage")
    car_x = 0.065
    add_part(
        carriage_asm,
        "CarriageSaddle",
        "CarriageCobalt",
        make_beveled_box(0.088, 0.036, 0.086, bevel=0.004),
        mat4_translate(car_x, 0.052, 0.0),
    )
    for wiper_idx, wx in enumerate((car_x - 0.046, car_x + 0.046)):
        add_part(
            carriage_asm,
            f"BearingWiper_{wiper_idx}",
            "AnodizedDark",
            make_box(0.006, 0.028, 0.076),
            mat4_translate(wx, 0.050, 0.0),
        )
    add_part(
        carriage_asm,
        "MountingPlatform",
        "AnodizedDark",
        make_beveled_box(0.104, 0.014, 0.108, bevel=0.003),
        mat4_translate(car_x, 0.076, 0.0),
    )
    for edge_idx, ez in enumerate((-0.055, 0.055)):
        add_part(
            carriage_asm,
            f"PlatformTrim_{edge_idx}",
            "CarriageCobalt",
            make_box(0.096, 0.005, 0.003),
            mat4_translate(car_x, 0.076, ez),
        )
    insert_geoms = []
    base_insert = make_cylinder(0.0032, 0.0025, radial_segs=8)
    for ix in range(4):
        for iz in range(4):
            px = car_x - 0.033 + ix * 0.022
            pz = -0.036 + iz * 0.024
            insert_geoms.append(transform_mesh(*base_insert, mat4_translate(px, 0.0835, pz)))
    add_part(carriage_asm, "PlatformMountingInserts", "ChromeSteel", merge_geometry(insert_geoms))

    model = HardwareModel(
        slug="xyz-linear-stage",
        display_name="Laiyu XYZ Motorized Linear Stage",
        asset_type="instrument",
        description=(
            "Original OpenSDL physical hardware visual asset representing a Laiyu XYZ "
            "motorized linear rail stage with brushed aluminum T-slot extrusion rail, "
            "machined end bearing blocks, NEMA-23 stepper motor with flexible shaft coupler, "
            "central steel leadscrew, dual chrome guide rods, and a cobalt-blue anodized "
            "sliding carriage with precision mounting platform."
        ),
        tags=["original", "linear-stage", "stepper-motor", "laiyu-xyz"],
        device_types=[
            "stepper_motor.laiyu_xyz.X",
            "stepper_motor.laiyu_xyz.Y",
            "stepper_motor.laiyu_xyz.Z",
        ],
        materials=materials,
        assemblies=[rail_asm, motor_asm, rods_asm, carriage_asm],
        camera_azimuth_deg=28.0,
        camera_elevation_deg=24.0,
        camera_fov_deg=28.0,
        camera_margin=1.15,
    )
    ground_and_center(model)
    return model
