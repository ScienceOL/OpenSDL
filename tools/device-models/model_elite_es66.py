"""Procedural model builder for the Elite ES66 6-axis collaborative robot."""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np

from geometry import (
    HardwareModel,
    MaterialSpec,
    SubAssembly,
    add_part,
    ground_and_center,
    mat4_align_y_to,
    mat4_translate,
)
from primitives import (
    make_beveled_box,
    make_box,
    make_cylinder,
    make_lathe,
    make_torus,
    make_tube_between,
)


def build_elite_es66_robot() -> HardwareModel:
    """Build the Elite ES66 6-axis collaborative robot arm model."""
    materials = {
        "CobotWhite": MaterialSpec("CobotWhite", (0.91, 0.93, 0.96, 1.0), metallic=0.10, roughness=0.26),
        "EliteCobalt": MaterialSpec("EliteCobalt", (0.09, 0.42, 0.94, 1.0), metallic=0.38, roughness=0.24),
        "BrushedAluminum": MaterialSpec("BrushedAluminum", (0.76, 0.80, 0.85, 1.0), metallic=0.86, roughness=0.26),
        "AnodizedDark": MaterialSpec("AnodizedDark", (0.14, 0.16, 0.20, 1.0), metallic=0.48, roughness=0.40),
        "SealRubber": MaterialSpec("SealRubber", (0.08, 0.09, 0.11, 1.0), metallic=0.02, roughness=0.78),
        "StatusCyan": MaterialSpec(
            "StatusCyan",
            (0.16, 0.86, 1.0, 1.0),
            metallic=0.10,
            roughness=0.18,
            emissive=(0.14, 0.74, 0.96),
        ),
    }

    def add_rotary_joint(
        asm: SubAssembly,
        prefix: str,
        center: Sequence[float],
        axis_dir: Sequence[float],
        radius: float,
        length: float,
        cap_side: float = 1.0,
        ring_radius_scale: float = 0.88,
    ) -> None:
        cx, cy, cz = center
        orient = mat4_translate(cx, cy, cz) @ mat4_align_y_to(axis_dir)

        body_profile = [
            (0.0, -length * 0.5),
            (radius * 0.92, -length * 0.5),
            (radius, -length * 0.5 + radius * 0.12),
            (radius, length * 0.5 - radius * 0.14),
            (radius * 0.90, length * 0.5),
            (0.0, length * 0.5),
        ]
        add_part(asm, f"{prefix}_Housing", "CobotWhite", make_lathe(body_profile, 18), orient)

        seam_y = -cap_side * (length * 0.44)
        add_part(
            asm,
            f"{prefix}_SeamRing",
            "SealRubber",
            make_cylinder(radius * 1.025, length * 0.07, radial_segs=18, bevel=0.0, y_center=seam_y),
            orient,
        )

        cap_h = radius * 0.32
        cap_base_y = cap_side * (length * 0.5 - 0.002)
        if cap_side > 0:
            cap_profile = [
                (0.0, cap_base_y),
                (radius * ring_radius_scale, cap_base_y),
                (radius * ring_radius_scale, cap_base_y + cap_h * 0.42),
                (radius * (ring_radius_scale - 0.14), cap_base_y + cap_h * 0.88),
                (radius * (ring_radius_scale - 0.30), cap_base_y + cap_h),
                (0.0, cap_base_y + cap_h),
            ]
        else:
            cap_profile = [
                (0.0, cap_base_y - cap_h),
                (radius * (ring_radius_scale - 0.30), cap_base_y - cap_h),
                (radius * (ring_radius_scale - 0.14), cap_base_y - cap_h * 0.88),
                (radius * ring_radius_scale, cap_base_y - cap_h * 0.42),
                (radius * ring_radius_scale, cap_base_y),
                (0.0, cap_base_y),
            ]
        add_part(asm, f"{prefix}_CobaltCap", "EliteCobalt", make_lathe(cap_profile, 18), orient)

        trim_y = cap_side * (length * 0.5 + cap_h * 0.06)
        add_part(
            asm,
            f"{prefix}_TrimRing",
            "BrushedAluminum",
            make_torus(radius * (ring_radius_scale + 0.015), radius * 0.045, major_segs=18, minor_segs=6),
            orient @ mat4_translate(0.0, trim_y, 0.0),
        )

    base_asm = SubAssembly("BasePedestal")
    pedestal_profile = [
        (0.0, 0.0),
        (0.105, 0.0),
        (0.105, 0.016),
        (0.098, 0.022),
        (0.080, 0.024),
        (0.076, 0.056),
        (0.068, 0.062),
        (0.0, 0.062),
    ]
    add_part(base_asm, "PedestalBase", "AnodizedDark", make_lathe(pedestal_profile, 24))

    for bolt_idx in range(6):
        ang = math.radians(bolt_idx * 60.0 + 30.0)
        bx = 0.091 * math.cos(ang)
        bz = 0.091 * math.sin(ang)
        add_part(
            base_asm,
            f"BaseBolt_{bolt_idx}",
            "BrushedAluminum",
            make_cylinder(0.0065, 0.009, radial_segs=8, bevel=0.0),
            mat4_translate(bx, 0.021, bz),
        )

    add_part(
        base_asm,
        "PowerConnector",
        "AnodizedDark",
        make_beveled_box(0.046, 0.036, 0.042, bevel=0.004),
        mat4_translate(0.0, 0.036, -0.084),
    )
    add_part(
        base_asm,
        "BaseStatusRing",
        "StatusCyan",
        make_torus(0.077, 0.0032, major_segs=24, minor_segs=7),
        mat4_translate(0.0, 0.052, 0.0),
    )

    j1_profile = [
        (0.0, 0.062),
        (0.068, 0.062),
        (0.070, 0.068),
        (0.070, 0.148),
        (0.062, 0.160),
        (0.0, 0.160),
    ]
    add_part(base_asm, "J1_Column", "CobotWhite", make_lathe(j1_profile, 22))
    add_part(
        base_asm,
        "J1_Seam",
        "SealRubber",
        make_cylinder(0.0715, 0.008, radial_segs=22),
        mat4_translate(0.0, 0.066, 0.0),
    )

    j2_center = np.array([0.058, 0.162, 0.0])
    upper_end = np.array([0.058, 0.452, -0.105])
    j3_center = np.array([-0.038, 0.452, -0.105])
    forearm_end = np.array([-0.038, 0.525, 0.178])
    j4_center = np.array([0.034, 0.525, 0.178])
    j5_center = np.array([0.034, 0.442, 0.218])
    tool_dir = np.array([0.0, -0.58, 0.815])
    tool_dir /= np.linalg.norm(tool_dir)
    j6_center = j5_center + tool_dir * 0.068

    upper_asm = SubAssembly("UpperArmAssembly")
    add_part(
        upper_asm,
        "ShoulderBridge",
        "CobotWhite",
        make_tube_between([0.0, 0.162, 0.0], j2_center, 0.056, 0.058, radial_segs=20),
    )
    add_rotary_joint(upper_asm, "J2_Shoulder", j2_center, [1.0, 0.0, 0.0], radius=0.064, length=0.112, cap_side=1.0)
    upper_dir = upper_end - j2_center
    upper_dir /= np.linalg.norm(upper_dir)
    add_part(
        upper_asm,
        "UpperCollarBottom",
        "CobotWhite",
        make_tube_between(j2_center + upper_dir * 0.025, j2_center + upper_dir * 0.088, 0.055, 0.044, radial_segs=20),
    )
    add_part(
        upper_asm,
        "UpperArmTube",
        "BrushedAluminum",
        make_tube_between(j2_center + upper_dir * 0.084, upper_end - upper_dir * 0.072, 0.041, 0.039, radial_segs=20, bevel=0.002),
    )
    add_part(
        upper_asm,
        "UpperCollarTop",
        "CobotWhite",
        make_tube_between(upper_end - upper_dir * 0.076, upper_end - upper_dir * 0.026, 0.041, 0.049, radial_segs=20),
    )
    add_part(
        upper_asm,
        "ElbowOuterHub",
        "CobotWhite",
        make_tube_between([0.095, 0.452, -0.105], [0.018, 0.452, -0.105], 0.054, 0.054, radial_segs=20, bevel=0.005),
    )
    add_part(
        upper_asm,
        "ElbowOuterCobaltCap",
        "EliteCobalt",
        make_tube_between([0.094, 0.452, -0.105], [0.114, 0.452, -0.105], 0.047, 0.034, radial_segs=20),
    )

    forearm_asm = SubAssembly("ForearmAssembly")
    add_rotary_joint(forearm_asm, "J3_Elbow", j3_center, [1.0, 0.0, 0.0], radius=0.054, length=0.106, cap_side=-1.0)
    forearm_dir = forearm_end - j3_center
    forearm_dir /= np.linalg.norm(forearm_dir)
    add_part(
        forearm_asm,
        "ForearmCollarRear",
        "CobotWhite",
        make_tube_between(j3_center + forearm_dir * 0.024, j3_center + forearm_dir * 0.078, 0.046, 0.036, radial_segs=18),
    )
    add_part(
        forearm_asm,
        "ForearmTube",
        "BrushedAluminum",
        make_tube_between(j3_center + forearm_dir * 0.074, forearm_end - forearm_dir * 0.062, 0.034, 0.032, radial_segs=18, bevel=0.002),
    )
    add_part(
        forearm_asm,
        "ForearmCollarFront",
        "CobotWhite",
        make_tube_between(forearm_end - forearm_dir * 0.066, forearm_end - forearm_dir * 0.016, 0.034, 0.042, radial_segs=18),
    )
    add_part(
        forearm_asm,
        "ForearmWristBridge",
        "CobotWhite",
        make_tube_between([-0.052, 0.525, 0.178], j4_center, 0.042, 0.042, radial_segs=18, bevel=0.004),
    )

    wrist_asm = SubAssembly("WristAssembly")
    add_rotary_joint(wrist_asm, "J4_Wrist1", j4_center, [1.0, 0.0, 0.0], radius=0.043, length=0.088, cap_side=1.0)
    add_part(
        wrist_asm,
        "WristLink45",
        "CobotWhite",
        make_tube_between(j4_center, j5_center, 0.035, 0.035, radial_segs=18),
    )
    add_rotary_joint(wrist_asm, "J5_Wrist2", j5_center, [1.0, 0.0, 0.0], radius=0.039, length=0.080, cap_side=1.0)

    tool_orient = mat4_translate(float(j6_center[0]), float(j6_center[1]), float(j6_center[2])) @ mat4_align_y_to(tool_dir)
    add_part(
        wrist_asm,
        "J6_Neck",
        "CobotWhite",
        make_tube_between(j5_center + tool_dir * 0.018, j6_center, 0.033, 0.034, radial_segs=18),
    )
    add_part(
        wrist_asm,
        "J6_LedRing",
        "StatusCyan",
        make_torus(0.035, 0.0032, major_segs=20, minor_segs=7),
        tool_orient @ mat4_translate(0.0, -0.005, 0.0),
    )
    add_part(
        wrist_asm,
        "J6_Flange",
        "BrushedAluminum",
        make_cylinder(0.036, 0.016, radial_segs=20, bevel=0.002),
        tool_orient @ mat4_translate(0.0, 0.008, 0.0),
    )

    gripper_asm = SubAssembly("ParallelGripper")
    add_part(
        gripper_asm,
        "GripperBody",
        "AnodizedDark",
        make_beveled_box(0.086, 0.044, 0.042, bevel=0.005),
        tool_orient @ mat4_translate(0.0, 0.036, 0.0),
    )
    add_part(
        gripper_asm,
        "GripperAccent",
        "EliteCobalt",
        make_box(0.056, 0.018, 0.045),
        tool_orient @ mat4_translate(0.0, 0.036, 0.0),
    )
    add_part(
        gripper_asm,
        "GripperGuideRail",
        "BrushedAluminum",
        make_box(0.094, 0.012, 0.022),
        tool_orient @ mat4_translate(0.0, 0.061, 0.0),
    )
    for side_idx, sign in enumerate((-1.0, 1.0)):
        jaw_x = sign * 0.028
        add_part(
            gripper_asm,
            f"GripperJawBase_{side_idx}",
            "BrushedAluminum",
            make_box(0.014, 0.024, 0.022),
            tool_orient @ mat4_translate(jaw_x, 0.075, 0.0),
        )
        add_part(
            gripper_asm,
            f"GripperFinger_{side_idx}",
            "BrushedAluminum",
            make_box(0.010, 0.052, 0.016),
            tool_orient @ mat4_translate(sign * 0.024, 0.106, 0.0),
        )
        add_part(
            gripper_asm,
            f"GripperPad_{side_idx}",
            "SealRubber",
            make_box(0.004, 0.034, 0.014),
            tool_orient @ mat4_translate(sign * 0.018, 0.114, 0.0),
        )

    model = HardwareModel(
        slug="elite-es66-robot",
        display_name="Elite ES66 6-Axis Collaborative Robot",
        asset_type="robot",
        description=(
            "Original OpenSDL physical hardware visual asset representing an Elite ES66 "
            "six-axis collaborative robot arm with anodized pedestal base, pearl-white rotary "
            "joints with cobalt-blue end caps, brushed aluminum links, wrist LED collar, and "
            "a two-finger parallel gripper."
        ),
        tags=["original", "robot", "cobot", "elite-es66"],
        device_types=["elite.es66", "robot_arm"],
        materials=materials,
        assemblies=[base_asm, upper_asm, forearm_asm, wrist_asm, gripper_asm],
        camera_azimuth_deg=52.0,
        camera_elevation_deg=18.0,
        camera_fov_deg=29.0,
        camera_margin=1.22,
    )
    ground_and_center(model)
    return model
