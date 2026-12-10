"""Procedural model builders for ONVIF PTZ and Orbbec Gemini 335 cameras."""

from __future__ import annotations

import math

import numpy as np

from geometry import (
    HardwareModel,
    MaterialSpec,
    SubAssembly,
    add_part,
    ground_and_center,
    mat4_rot_x,
    mat4_rot_z,
    mat4_translate,
    merge_geometry,
    transform_mesh,
)
from primitives import (
    make_beveled_box,
    make_box,
    make_cylinder,
    make_lathe,
    make_rounded_rect_extrude,
    make_sphere,
    make_torus,
    make_tube_between,
)


def build_onvif_ptz_camera() -> HardwareModel:
    """Build the ONVIF motorized IP PTZ dome/turret camera model."""
    materials = {
        "CameraWhite": MaterialSpec("CameraWhite", (0.93, 0.95, 0.97, 1.0), metallic=0.06, roughness=0.30),
        "CharcoalFace": MaterialSpec("CharcoalFace", (0.12, 0.14, 0.18, 1.0), metallic=0.18, roughness=0.40),
        "ObsidianBarrel": MaterialSpec("ObsidianBarrel", (0.05, 0.06, 0.08, 1.0), metallic=0.68, roughness=0.14),
        "LensGlass": MaterialSpec(
            "LensGlass",
            (0.04, 0.13, 0.30, 1.0),
            metallic=0.36,
            roughness=0.04,
            emissive=(0.01, 0.04, 0.10),
        ),
        "PivotSilver": MaterialSpec("PivotSilver", (0.78, 0.82, 0.87, 1.0), metallic=0.88, roughness=0.24),
        "IrRingCyan": MaterialSpec(
            "IrRingCyan",
            (0.18, 0.86, 1.0, 1.0),
            metallic=0.10,
            roughness=0.16,
            emissive=(0.14, 0.72, 0.94),
        ),
        "StatusGreen": MaterialSpec(
            "StatusGreen",
            (0.18, 0.94, 0.56, 1.0),
            metallic=0.10,
            roughness=0.18,
            emissive=(0.14, 0.84, 0.48),
        ),
    }

    base_asm = SubAssembly("MountingBase")
    base_profile = [
        (0.0, 0.0),
        (0.072, 0.0),
        (0.072, 0.009),
        (0.068, 0.015),
        (0.058, 0.019),
        (0.056, 0.044),
        (0.050, 0.050),
        (0.0, 0.050),
    ]
    add_part(base_asm, "BaseCollar", "CameraWhite", make_lathe(base_profile, 24))
    add_part(
        base_asm,
        "PanSeamRing",
        "CharcoalFace",
        make_cylinder(0.057, 0.005, radial_segs=24),
        mat4_translate(0.0, 0.046, 0.0),
    )
    add_part(
        base_asm,
        "BaseAccentTrim",
        "PivotSilver",
        make_torus(0.069, 0.0022, major_segs=24, minor_segs=7),
        mat4_translate(0.0, 0.012, 0.0),
    )
    add_part(
        base_asm,
        "RearCableBoot",
        "CharcoalFace",
        make_beveled_box(0.026, 0.022, 0.028, bevel=0.004),
        mat4_translate(0.0, 0.018, -0.068),
    )
    add_part(
        base_asm,
        "StatusLed",
        "StatusGreen",
        make_sphere(0.0042, u_segs=10, v_segs=8),
        mat4_translate(0.0, 0.030, 0.056),
    )

    yoke_asm = SubAssembly("PanTiltYoke")
    add_part(
        yoke_asm,
        "PanShoulder",
        "CameraWhite",
        make_cylinder(0.052, 0.024, radial_segs=22, bevel=0.004),
        mat4_translate(0.0, 0.061, 0.0),
    )
    add_part(
        yoke_asm,
        "YokeCrossbar",
        "CameraWhite",
        make_beveled_box(0.156, 0.024, 0.046, bevel=0.006),
        mat4_translate(0.0, 0.072, 0.0),
    )
    turret_y = 0.148
    for side_idx, sx in enumerate((-0.072, 0.072)):
        add_part(
            yoke_asm,
            f"YokeArm_{side_idx}",
            "CameraWhite",
            make_beveled_box(0.022, 0.092, 0.042, bevel=0.006),
            mat4_translate(sx, 0.114, 0.0),
        )
        add_part(
            yoke_asm,
            f"YokeArmTop_{side_idx}",
            "CameraWhite",
            make_cylinder(0.024, 0.024, radial_segs=18, bevel=0.004),
            mat4_translate(sx, turret_y, 0.0) @ mat4_rot_z(math.radians(90.0)),
        )
        cap_x = sx + (0.013 if sx > 0 else -0.013)
        add_part(
            yoke_asm,
            f"TiltPivotCap_{side_idx}",
            "PivotSilver",
            make_cylinder(0.014, 0.007, radial_segs=16, bevel=0.0015),
            mat4_translate(cap_x, turret_y, 0.0) @ mat4_rot_z(math.radians(90.0)),
        )

    head_asm = SubAssembly("TurretHead")
    head_mat = mat4_translate(0.0, turret_y, 0.0) @ mat4_rot_x(math.radians(-8.0))
    add_part(head_asm, "TurretSphere", "CameraWhite", make_sphere(0.058, u_segs=24, v_segs=16), head_mat)

    face_orient = head_mat @ mat4_rot_x(math.radians(90.0))
    face_profile = [
        (0.0, 0.028),
        (0.047, 0.028),
        (0.049, 0.036),
        (0.046, 0.056),
        (0.042, 0.059),
        (0.0, 0.059),
    ]
    add_part(head_asm, "CharcoalFrontFace", "CharcoalFace", make_lathe(face_profile, 24), face_orient)

    barrel_profile = [
        (0.0, 0.055),
        (0.034, 0.055),
        (0.034, 0.068),
        (0.031, 0.072),
        (0.029, 0.072),
        (0.026, 0.066),
        (0.0, 0.066),
    ]
    add_part(head_asm, "ObsidianLensBarrel", "ObsidianBarrel", make_lathe(barrel_profile, 24), face_orient)
    add_part(
        head_asm,
        "LensAccentRing",
        "PivotSilver",
        make_torus(0.0325, 0.0015, major_segs=24, minor_segs=7),
        face_orient @ mat4_translate(0.0, 0.0685, 0.0),
    )

    lens_profile = [
        (0.0, 0.060),
        (0.025, 0.060),
        (0.024, 0.066),
        (0.018, 0.070),
        (0.009, 0.0722),
        (0.0, 0.073),
    ]
    add_part(head_asm, "OpticalLensElement", "LensGlass", make_lathe(lens_profile, 20, crease_deg=70.0), face_orient)
    add_part(
        head_asm,
        "IrLedHaloRing",
        "IrRingCyan",
        make_torus(0.039, 0.0016, major_segs=24, minor_segs=7),
        face_orient @ mat4_translate(0.0, 0.0595, 0.0),
    )

    ir_beads = []
    bead_base = make_sphere(0.0025, u_segs=8, v_segs=6)
    for bead_idx in range(8):
        ang = math.radians(bead_idx * 45.0 + 22.5)
        bx = 0.039 * math.cos(ang)
        bz = 0.039 * math.sin(ang)
        ir_beads.append(transform_mesh(*bead_base, face_orient @ mat4_translate(bx, 0.060, bz)))
    add_part(head_asm, "IrEmitterBeads", "IrRingCyan", merge_geometry(ir_beads))

    for vent_idx in range(3):
        add_part(
            head_asm,
            f"TurretVent_{vent_idx}",
            "CharcoalFace",
            make_box(0.034 - vent_idx * 0.005, 0.004, 0.006),
            head_mat @ mat4_translate(0.0, 0.056 - vent_idx * 0.004, -0.014 - vent_idx * 0.012),
        )

    model = HardwareModel(
        slug="onvif-ptz-camera",
        display_name="ONVIF PTZ Network Camera",
        asset_type="sensor",
        description=(
            "Original OpenSDL physical hardware visual asset representing a motorized ONVIF "
            "IP pan-tilt-zoom turret camera with matte-white mounting base collar, dual-arm "
            "articulated pan-tilt yoke, spherical white turret housing, charcoal front faceplate, "
            "glossy obsidian optical lens barrel, and cyan IR emitter ring."
        ),
        tags=["original", "camera", "ptz", "onvif"],
        device_types=["onvif_camera_ptz", "onvif_ptz"],
        materials=materials,
        assemblies=[base_asm, yoke_asm, head_asm],
        camera_azimuth_deg=32.0,
        camera_elevation_deg=17.0,
        camera_fov_deg=29.0,
        camera_margin=1.24,
    )
    ground_and_center(model)
    return model


def build_orbbec_gemini_335() -> HardwareModel:
    """Build the Orbbec Gemini 335 stereo RGB-D bar camera model."""
    materials = {
        "SilverChassis": MaterialSpec("SilverChassis", (0.80, 0.84, 0.88, 1.0), metallic=0.84, roughness=0.25),
        "ObsidianGlass": MaterialSpec("ObsidianGlass", (0.04, 0.05, 0.07, 1.0), metallic=0.24, roughness=0.06),
        "StereoLensBlue": MaterialSpec(
            "StereoLensBlue",
            (0.06, 0.24, 0.56, 1.0),
            metallic=0.34,
            roughness=0.04,
            emissive=(0.015, 0.07, 0.16),
        ),
        "RgbLensOptic": MaterialSpec(
            "RgbLensOptic",
            (0.12, 0.28, 0.44, 1.0),
            metallic=0.26,
            roughness=0.05,
            emissive=(0.02, 0.08, 0.14),
        ),
        "IrProjector": MaterialSpec(
            "IrProjector",
            (0.38, 0.08, 0.14, 1.0),
            metallic=0.18,
            roughness=0.08,
            emissive=(0.20, 0.03, 0.06),
        ),
        "TripodDark": MaterialSpec("TripodDark", (0.14, 0.16, 0.20, 1.0), metallic=0.52, roughness=0.40),
        "KnurlSteel": MaterialSpec("KnurlSteel", (0.64, 0.68, 0.74, 1.0), metallic=0.88, roughness=0.28),
        "StatusLed": MaterialSpec(
            "StatusLed",
            (0.16, 0.88, 1.0, 1.0),
            metallic=0.10,
            roughness=0.15,
            emissive=(0.14, 0.78, 0.96),
        ),
    }

    stand_asm = SubAssembly("DeskTripodMount")
    hub_y = 0.044

    for leg_idx, az_deg in enumerate((-90.0, 30.0, 150.0)):
        ang = math.radians(az_deg)
        foot = np.array([0.054 * math.cos(ang), 0.005, 0.054 * math.sin(ang)])
        top = np.array([0.011 * math.cos(ang), 0.042, 0.011 * math.sin(ang)])
        add_part(
            stand_asm,
            f"TripodLeg_{leg_idx}",
            "TripodDark",
            make_tube_between(foot, top, 0.0046, 0.0062, radial_segs=12),
        )
        add_part(
            stand_asm,
            f"TripodFoot_{leg_idx}",
            "ObsidianGlass",
            make_sphere(0.0052, u_segs=10, v_segs=8),
            mat4_translate(float(foot[0]), float(foot[1]), float(foot[2])),
        )

    add_part(
        stand_asm,
        "TripodHub",
        "TripodDark",
        make_cylinder(0.015, 0.018, radial_segs=18, bevel=0.003),
        mat4_translate(0.0, hub_y, 0.0),
    )
    add_part(
        stand_asm,
        "TripodCollarRing",
        "KnurlSteel",
        make_cylinder(0.016, 0.006, radial_segs=18, bevel=0.001),
        mat4_translate(0.0, 0.054, 0.0),
    )
    add_part(
        stand_asm,
        "BallHeadSocket",
        "TripodDark",
        make_cylinder(0.012, 0.016, radial_segs=16, bevel=0.002),
        mat4_translate(0.0, 0.064, 0.0),
    )
    add_part(
        stand_asm,
        "BallHeadSphere",
        "KnurlSteel",
        make_sphere(0.0095, u_segs=16, v_segs=10),
        mat4_translate(0.0, 0.074, 0.0),
    )
    add_part(
        stand_asm,
        "ThumbLockScrew",
        "KnurlSteel",
        make_cylinder(0.0055, 0.014, radial_segs=12, bevel=0.001),
        mat4_translate(0.016, 0.065, 0.0) @ mat4_rot_z(math.radians(90.0)),
    )
    add_part(
        stand_asm,
        "MountCradle",
        "TripodDark",
        make_beveled_box(0.036, 0.007, 0.024, bevel=0.0015),
        mat4_translate(0.0, 0.083, 0.0),
    )

    bar_asm = SubAssembly("Gemini335CameraBar")
    bar_center = mat4_translate(0.0, 0.102, 0.0)

    add_part(
        bar_asm,
        "AluminumBarBody",
        "SilverChassis",
        make_rounded_rect_extrude(0.122, 0.032, 0.036, corner_r=0.011, corner_segs=5, bevel=0.0024),
        bar_center,
    )
    add_part(
        bar_asm,
        "RearCapPlate",
        "TripodDark",
        make_rounded_rect_extrude(0.112, 0.024, 0.004, corner_r=0.008, corner_segs=4, bevel=0.0),
        bar_center @ mat4_translate(0.0, 0.0, -0.0172),
    )
    add_part(
        bar_asm,
        "UsbCPortBezel",
        "KnurlSteel",
        make_rounded_rect_extrude(0.014, 0.006, 0.004, corner_r=0.0025, corner_segs=3, bevel=0.0),
        bar_center @ mat4_translate(-0.034, 0.0, -0.0185),
    )
    for side_idx, sx in enumerate((-0.0612, 0.0612)):
        for slot_idx in range(3):
            add_part(
                bar_asm,
                f"SideAccentSlot_{side_idx}_{slot_idx}",
                "TripodDark",
                make_box(0.002, 0.009, 0.003),
                bar_center @ mat4_translate(sx, 0.0, -0.006 + slot_idx * 0.006),
            )

    add_part(
        bar_asm,
        "FrontObsidianGlass",
        "ObsidianGlass",
        make_rounded_rect_extrude(0.114, 0.025, 0.0045, corner_r=0.0085, corner_segs=5, bevel=0.0008),
        bar_center @ mat4_translate(0.0, 0.0, 0.0168),
    )

    front_orient = bar_center @ mat4_rot_x(math.radians(90.0))
    for stereo_idx, lx in enumerate((-0.038, 0.038)):
        lens_mat = bar_center @ mat4_translate(lx, 0.0, 0.0) @ mat4_rot_x(math.radians(90.0))
        add_part(
            bar_asm,
            f"StereoLensRing_{stereo_idx}",
            "KnurlSteel",
            make_torus(0.0086, 0.0011, major_segs=20, minor_segs=7),
            lens_mat @ mat4_translate(0.0, 0.0192, 0.0),
        )
        add_part(
            bar_asm,
            f"StereoLensOptic_{stereo_idx}",
            "StereoLensBlue",
            make_lathe(
                [(0.0, 0.0172), (0.0078, 0.0172), (0.0074, 0.0194), (0.0042, 0.0205), (0.0, 0.0209)],
                radial_segs=18,
                crease_deg=70.0,
            ),
            lens_mat,
        )

    rgb_mat = bar_center @ mat4_translate(-0.011, 0.0, 0.0) @ mat4_rot_x(math.radians(90.0))
    add_part(
        bar_asm,
        "RgbLensRing",
        "TripodDark",
        make_torus(0.0074, 0.0011, major_segs=18, minor_segs=7),
        rgb_mat @ mat4_translate(0.0, 0.0192, 0.0),
    )
    add_part(
        bar_asm,
        "RgbLensOptic",
        "RgbLensOptic",
        make_lathe(
            [(0.0, 0.0172), (0.0066, 0.0172), (0.0062, 0.0192), (0.0034, 0.0202), (0.0, 0.0205)],
            radial_segs=16,
            crease_deg=70.0,
        ),
        rgb_mat,
    )

    add_part(
        bar_asm,
        "IrProjectorBezel",
        "TripodDark",
        make_rounded_rect_extrude(0.014, 0.013, 0.0024, corner_r=0.003, corner_segs=3, bevel=0.0),
        bar_center @ mat4_translate(0.013, 0.0, 0.0188),
    )
    add_part(
        bar_asm,
        "IrProjectorWindow",
        "IrProjector",
        make_rounded_rect_extrude(0.0105, 0.0095, 0.0020, corner_r=0.002, corner_segs=3, bevel=0.0),
        bar_center @ mat4_translate(0.013, 0.0, 0.0195),
    )
    add_part(
        bar_asm,
        "FrontStatusLed",
        "StatusLed",
        make_cylinder(0.0018, 0.002, radial_segs=12),
        front_orient @ mat4_translate(-0.050, 0.0192, -0.0075),
    )

    model = HardwareModel(
        slug="orbbec-gemini-335",
        display_name="Orbbec Gemini 335 Depth Camera",
        asset_type="sensor",
        description=(
            "Original OpenSDL physical hardware visual asset representing an Orbbec Gemini 335 "
            "stereo RGB-D depth camera with a rounded brushed-silver aluminum bar chassis, "
            "glossy obsidian front glass faceplate, symmetrical stereo IR optics, central RGB "
            "camera lens, active IR projector window, and compact desk tripod mount."
        ),
        tags=["original", "depth-camera", "rgbd", "orbbec-gemini-335"],
        device_types=["v4l2.depth_camera"],
        materials=materials,
        assemblies=[stand_asm, bar_asm],
        camera_azimuth_deg=26.0,
        camera_elevation_deg=18.0,
        camera_fov_deg=28.0,
        camera_margin=1.22,
    )
    ground_and_center(model)
    return model
