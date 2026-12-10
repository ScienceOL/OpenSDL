"""Procedural 3D mesh primitive generators for laboratory hardware models."""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np

from geometry import (
    mat4_align_y_to,
    mat4_translate,
    normalize_vectors,
    transform_mesh,
    verify_outward_winding,
)


def make_box(
    sx: float,
    sy: float,
    sz: float,
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    cx, cy, cz = center
    faces = [
        ((0, 0, 1), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
        ((0, 0, -1), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
        ((1, 0, 0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
        ((-1, 0, 0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
        ((0, 1, 0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
        ((0, -1, 0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
    ]
    verts: list[tuple[float, float, float]] = []
    norms: list[tuple[float, float, float]] = []
    idxs: list[int] = []
    for normal_dir, quad in faces:
        base = len(verts)
        for vx, vy, vz in quad:
            verts.append((vx + cx, vy + cy, vz + cz))
            norms.append(normal_dir)
        idxs.extend([base, base + 1, base + 2, base, base + 2, base + 3])
    return (
        np.asarray(verts, dtype=np.float32),
        np.asarray(norms, dtype=np.float32),
        np.asarray(idxs, dtype=np.uint32),
    )


def make_beveled_box(
    sx: float,
    sy: float,
    sz: float,
    bevel: float = 0.004,
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build a chamfered industrial box with 45-degree edge and corner bevels."""
    bev = min(bevel, sx * 0.24, sy * 0.24, sz * 0.24)
    if bev <= 1e-6:
        return make_box(sx, sy, sz, center=center)
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    ix, iy, iz = hx - bev, hy - bev, hz - bev
    cx, cy, cz = center

    verts: list[tuple[float, float, float]] = []
    norms: list[tuple[float, float, float]] = []
    idxs: list[int] = []

    def add_poly(pts: Sequence[tuple[float, float, float]]) -> None:
        arr = np.asarray(pts, dtype=np.float64)
        origin = arr[0]
        normal = np.zeros(3, dtype=np.float64)
        for idx in range(1, len(arr) - 1):
            normal += np.cross(arr[idx] - origin, arr[idx + 1] - origin)
        length = float(np.linalg.norm(normal))
        if length < 1e-12:
            return
        normal /= length
        base = len(verts)
        for pt in arr:
            verts.append((float(pt[0] + cx), float(pt[1] + cy), float(pt[2] + cz)))
            norms.append((float(normal[0]), float(normal[1]), float(normal[2])))
        for idx in range(1, len(arr) - 1):
            idxs.extend([base, base + idx, base + idx + 1])

    add_poly([(-ix, -iy, hz), (ix, -iy, hz), (ix, iy, hz), (-ix, iy, hz)])
    add_poly([(ix, -iy, -hz), (-ix, -iy, -hz), (-ix, iy, -hz), (ix, iy, -hz)])
    add_poly([(hx, -iy, iz), (hx, -iy, -iz), (hx, iy, -iz), (hx, iy, iz)])
    add_poly([(-hx, -iy, -iz), (-hx, -iy, iz), (-hx, iy, iz), (-hx, iy, -iz)])
    add_poly([(-ix, hy, iz), (ix, hy, iz), (ix, hy, -iz), (-ix, hy, -iz)])
    add_poly([(-ix, -hy, -iz), (ix, -hy, -iz), (ix, -hy, iz), (-ix, -hy, iz)])

    add_poly([(ix, -iy, hz), (hx, -iy, iz), (hx, iy, iz), (ix, iy, hz)])
    add_poly([(hx, -iy, -iz), (ix, -iy, -hz), (ix, iy, -hz), (hx, iy, -iz)])
    add_poly([(-ix, -iy, -hz), (-hx, -iy, -iz), (-hx, iy, -iz), (-ix, iy, -hz)])
    add_poly([(-hx, -iy, iz), (-ix, -iy, hz), (-ix, iy, hz), (-hx, iy, iz)])

    add_poly([(-ix, iy, hz), (ix, iy, hz), (ix, hy, iz), (-ix, hy, iz)])
    add_poly([(ix, iy, -hz), (-ix, iy, -hz), (-ix, hy, -iz), (ix, hy, -iz)])
    add_poly([(hx, iy, iz), (hx, iy, -iz), (ix, hy, -iz), (ix, hy, iz)])
    add_poly([(-hx, iy, -iz), (-hx, iy, iz), (-ix, hy, iz), (-ix, hy, -iz)])

    add_poly([(ix, -iy, hz), (-ix, -iy, hz), (-ix, -hy, iz), (ix, -hy, iz)])
    add_poly([(-ix, -iy, -hz), (ix, -iy, -hz), (ix, -hy, -iz), (-ix, -hy, -iz)])
    add_poly([(hx, -iy, -iz), (hx, -iy, iz), (ix, -hy, iz), (ix, -hy, -iz)])
    add_poly([(-hx, -iy, iz), (-hx, -iy, -iz), (-ix, -hy, -iz), (-ix, -hy, iz)])

    for sign_x in (-1.0, 1.0):
        for sign_y in (-1.0, 1.0):
            for sign_z in (-1.0, 1.0):
                px = (sign_x * hx, sign_y * iy, sign_z * iz)
                py = (sign_x * ix, sign_y * hy, sign_z * iz)
                pz = (sign_x * ix, sign_y * iy, sign_z * hz)
                tri = [px, py, pz]
                n_check = np.cross(
                    np.asarray(tri[1]) - np.asarray(tri[0]),
                    np.asarray(tri[2]) - np.asarray(tri[0]),
                )
                outward = np.array([sign_x, sign_y, sign_z])
                if float(np.dot(n_check, outward)) < 0.0:
                    tri = [px, pz, py]
                add_poly(tri)

    pos = np.asarray(verts, dtype=np.float32)
    nrm = np.asarray(norms, dtype=np.float32)
    idx = np.asarray(idxs, dtype=np.uint32)
    verify_outward_winding(pos, nrm, idx, "beveled_box")
    return pos, nrm, idx


def make_lathe(
    profile_ry: Sequence[tuple[float, float]],
    radial_segs: int = 24,
    crease_deg: float = 38.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Revolve a 2D (radius, y) profile around +Y from bottom to top."""
    pts = [(float(rad), float(y_val)) for rad, y_val in profile_ry]
    num_pts = len(pts)
    if num_pts < 2:
        raise ValueError("lathe profile needs at least 2 points")

    seg_normals: list[tuple[float, float]] = []
    for seg_idx in range(num_pts - 1):
        r0, y0 = pts[seg_idx]
        r1, y1 = pts[seg_idx + 1]
        dr = r1 - r0
        dy = y1 - y0
        length = math.hypot(dr, dy)
        if length < 1e-12:
            seg_normals.append((1.0, 0.0))
        else:
            seg_normals.append((dy / length, -dr / length))

    cos_crease = math.cos(math.radians(crease_deg))
    rings: list[tuple[float, float, float, float]] = []
    connect_prev: list[bool] = []

    for seg_idx in range(num_pts - 1):
        r0, y0 = pts[seg_idx]
        r1, y1 = pts[seg_idx + 1]
        if math.hypot(r1 - r0, y1 - y0) < 1e-12:
            continue
        nr, ny = seg_normals[seg_idx]

        if seg_idx > 0:
            pnr, pny = seg_normals[seg_idx - 1]
            dot_prev = nr * pnr + ny * pny
            if dot_prev >= cos_crease and r0 > 1e-7:
                snr, sny = nr + pnr, ny + pny
                sl = math.hypot(snr, sny)
                n0 = (snr / sl, sny / sl) if sl > 1e-12 else (nr, ny)
                reuse_prev = len(rings) > 0
            else:
                n0 = (0.0, -1.0 if ny < 0 else 1.0) if r0 <= 1e-7 else (nr, ny)
                reuse_prev = False
        else:
            n0 = (0.0, -1.0 if ny < 0 else 1.0) if r0 <= 1e-7 else (nr, ny)
            reuse_prev = False

        if seg_idx + 1 < num_pts - 1:
            nnr, nny = seg_normals[seg_idx + 1]
            dot_next = nr * nnr + ny * nny
            if dot_next >= cos_crease and r1 > 1e-7:
                enr, eny = nr + nnr, ny + nny
                el = math.hypot(enr, eny)
                n1 = (enr / el, eny / el) if el > 1e-12 else (nr, ny)
            else:
                n1 = (0.0, 1.0 if ny > 0 else -1.0) if r1 <= 1e-7 else (nr, ny)
        else:
            n1 = (0.0, 1.0 if ny > 0 else -1.0) if r1 <= 1e-7 else (nr, ny)

        if not reuse_prev:
            rings.append((r0, y0, n0[0], n0[1]))
            connect_prev.append(False)
        rings.append((r1, y1, n1[0], n1[1]))
        connect_prev.append(True)

    angles = np.linspace(0.0, 2.0 * math.pi, radial_segs, endpoint=False)
    cos_a = np.cos(angles)
    sin_a = np.sin(angles)

    verts: list[tuple[float, float, float]] = []
    norms: list[tuple[float, float, float]] = []
    idxs: list[int] = []
    ring_offsets: list[int] = []

    for rad, y_val, nr, ny in rings:
        ring_offsets.append(len(verts))
        if rad <= 1e-7:
            verts.append((0.0, y_val, 0.0))
            norms.append((0.0, 1.0 if ny >= 0 else -1.0, 0.0))
        else:
            for idx_a in range(radial_segs):
                ca = float(cos_a[idx_a])
                sa = float(sin_a[idx_a])
                verts.append((rad * sa, y_val, rad * ca))
                norms.append((nr * sa, ny, nr * ca))

    for ring_idx in range(1, len(rings)):
        if not connect_prev[ring_idx]:
            continue
        r0 = rings[ring_idx - 1][0]
        r1 = rings[ring_idx][0]
        o0 = ring_offsets[ring_idx - 1]
        o1 = ring_offsets[ring_idx]
        if r0 <= 1e-7 and r1 <= 1e-7:
            continue
        if r0 <= 1e-7:
            for seg in range(radial_segs):
                seg_next = (seg + 1) % radial_segs
                idxs.extend([o0, o1 + seg_next, o1 + seg])
        elif r1 <= 1e-7:
            for seg in range(radial_segs):
                seg_next = (seg + 1) % radial_segs
                idxs.extend([o0 + seg, o0 + seg_next, o1])
        else:
            for seg in range(radial_segs):
                seg_next = (seg + 1) % radial_segs
                v00, v01 = o0 + seg, o0 + seg_next
                v10, v11 = o1 + seg, o1 + seg_next
                idxs.extend([v00, v01, v11, v00, v11, v10])

    pos = np.asarray(verts, dtype=np.float32)
    nrm = normalize_vectors(np.asarray(norms, dtype=np.float32))
    idx = np.asarray(idxs, dtype=np.uint32)
    is_closed = pts[0][0] <= 1e-7 and pts[-1][0] <= 1e-7
    verify_outward_winding(pos, nrm, idx, "lathe", check_closed_volume=is_closed)
    return pos, nrm, idx


def make_cylinder(
    radius: float,
    height: float,
    radial_segs: int = 24,
    bevel: float = 0.0,
    y_center: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    y0 = y_center - height * 0.5
    y1 = y_center + height * 0.5
    bev = min(bevel, radius * 0.35, height * 0.35)
    if bev > 1e-6:
        profile = [
            (0.0, y0),
            (radius - bev, y0),
            (radius, y0 + bev),
            (radius, y1 - bev),
            (radius - bev, y1),
            (0.0, y1),
        ]
    else:
        profile = [
            (0.0, y0),
            (radius, y0),
            (radius, y1),
            (0.0, y1),
        ]
    return make_lathe(profile, radial_segs=radial_segs)


def make_frustum(
    r_bottom: float,
    r_top: float,
    height: float,
    radial_segs: int = 24,
    y_center: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    y0 = y_center - height * 0.5
    y1 = y_center + height * 0.5
    profile = [(0.0, y0), (r_bottom, y0), (r_top, y1), (0.0, y1)]
    return make_lathe(profile, radial_segs=radial_segs)


def make_tube_between(
    p0: Sequence[float],
    p1: Sequence[float],
    r0: float,
    r1: float | None = None,
    radial_segs: int = 20,
    bevel: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    start_pt = np.asarray(p0, dtype=np.float64)
    end_pt = np.asarray(p1, dtype=np.float64)
    vec = end_pt - start_pt
    length = float(np.linalg.norm(vec))
    if length < 1e-7:
        raise ValueError("zero-length tube")
    r_end = r0 if r1 is None else r1
    if abs(r0 - r_end) < 1e-7:
        pos, nrm, idx = make_cylinder(r0, length, radial_segs=radial_segs, bevel=bevel)
    else:
        pos, nrm, idx = make_frustum(r0, r_end, length, radial_segs=radial_segs)
    mid = (start_pt + end_pt) * 0.5
    mat = mat4_translate(float(mid[0]), float(mid[1]), float(mid[2])) @ mat4_align_y_to(vec)
    return transform_mesh(pos, nrm, idx, mat)


def make_sphere(
    radius: float,
    u_segs: int = 26,
    v_segs: int = 16,
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    profile: list[tuple[float, float]] = []
    for idx in range(v_segs + 1):
        theta = -math.pi * 0.5 + math.pi * (idx / v_segs)
        rad = 0.0 if idx in (0, v_segs) else radius * math.cos(theta)
        y_val = radius * math.sin(theta)
        profile.append((rad, y_val))
    pos, nrm, idx = make_lathe(profile, radial_segs=u_segs, crease_deg=89.0)
    if center != (0.0, 0.0, 0.0):
        pos = pos + np.asarray(center, dtype=np.float32)
    return pos, nrm, idx


def make_torus(
    major_r: float,
    minor_r: float,
    major_segs: int = 28,
    minor_segs: int = 12,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build a torus lying in the XZ plane with axis +Y."""
    verts: list[tuple[float, float, float]] = []
    norms: list[tuple[float, float, float]] = []
    idxs: list[int] = []
    for idx_u in range(major_segs):
        ang_u = 2.0 * math.pi * idx_u / major_segs
        su, cu = math.sin(ang_u), math.cos(ang_u)
        for idx_v in range(minor_segs):
            ang_v = 2.0 * math.pi * idx_v / minor_segs
            cv, sv = math.cos(ang_v), math.sin(ang_v)
            rad = major_r + minor_r * cv
            verts.append((rad * su, minor_r * sv, rad * cu))
            norms.append((cv * su, sv, cv * cu))
    for idx_u in range(major_segs):
        u_next = (idx_u + 1) % major_segs
        for idx_v in range(minor_segs):
            v_next = (idx_v + 1) % minor_segs
            v00 = idx_u * minor_segs + idx_v
            v10 = u_next * minor_segs + idx_v
            v01 = idx_u * minor_segs + v_next
            v11 = u_next * minor_segs + v_next
            idxs.extend([v00, v10, v11, v00, v11, v01])
    pos = np.asarray(verts, dtype=np.float32)
    nrm = normalize_vectors(np.asarray(norms, dtype=np.float32))
    idx = np.asarray(idxs, dtype=np.uint32)
    verify_outward_winding(pos, nrm, idx, "torus")
    return pos, nrm, idx


def make_rounded_rect_extrude(
    width: float,
    height: float,
    depth: float,
    corner_r: float,
    corner_segs: int = 6,
    bevel: float = 0.002,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Extrude a rounded XY rectangle along Z with chamfered front and rear rims."""
    rad = min(corner_r, width * 0.48, height * 0.48)
    bev = min(bevel, rad * 0.45, depth * 0.28)
    hx = width * 0.5 - rad
    hy = height * 0.5 - rad
    hz = depth * 0.5

    ring_xy: list[tuple[float, float, float, float]] = []
    corners = [
        (hx, hy, 0.0, math.pi * 0.5),
        (-hx, hy, math.pi * 0.5, math.pi),
        (-hx, -hy, math.pi, math.pi * 1.5),
        (hx, -hy, math.pi * 1.5, math.pi * 2.0),
    ]
    for cx, cy, ang_start, ang_end in corners:
        for step in range(corner_segs + 1):
            ang = ang_start + (ang_end - ang_start) * (step / corner_segs)
            ca, sa = math.cos(ang), math.sin(ang)
            ring_xy.append((cx + rad * ca, cy + rad * sa, ca, sa))

    n_ring = len(ring_xy)
    verts: list[tuple[float, float, float]] = []
    norms: list[tuple[float, float, float]] = []
    idxs: list[int] = []

    def add_side_strip(
        z0: float,
        inset0: float,
        z1: float,
        inset1: float,
        smooth_z_n: tuple[float, float],
    ) -> None:
        base = len(verts)
        nr_scale, nz_val = smooth_z_n
        for px, py, nx, ny in ring_xy:
            verts.append((px - nx * inset0, py - ny * inset0, z0))
            norms.append((nx * nr_scale, ny * nr_scale, nz_val))
        for px, py, nx, ny in ring_xy:
            verts.append((px - nx * inset1, py - ny * inset1, z1))
            norms.append((nx * nr_scale, ny * nr_scale, nz_val))
        for seg in range(n_ring):
            seg_next = (seg + 1) % n_ring
            v00, v01 = base + seg, base + seg_next
            v10, v11 = base + n_ring + seg, base + n_ring + seg_next
            idxs.extend([v00, v01, v11, v00, v11, v10])

    def add_cap(z_val: float, inset: float, front: bool) -> None:
        center_idx = len(verts)
        nz = 1.0 if front else -1.0
        verts.append((0.0, 0.0, z_val))
        norms.append((0.0, 0.0, nz))
        start = len(verts)
        for px, py, nx, ny in ring_xy:
            verts.append((px - nx * inset, py - ny * inset, z_val))
            norms.append((0.0, 0.0, nz))
        for seg in range(n_ring):
            seg_next = (seg + 1) % n_ring
            if front:
                idxs.extend([center_idx, start + seg, start + seg_next])
            else:
                idxs.extend([center_idx, start + seg_next, start + seg])

    if bev > 1e-6:
        inv_s2 = 1.0 / math.sqrt(2.0)
        add_cap(-hz, bev, front=False)
        add_side_strip(-hz, bev, -hz + bev, 0.0, (inv_s2, -inv_s2))
        add_side_strip(-hz + bev, 0.0, hz - bev, 0.0, (1.0, 0.0))
        add_side_strip(hz - bev, 0.0, hz, bev, (inv_s2, inv_s2))
        add_cap(hz, bev, front=True)
    else:
        add_cap(-hz, 0.0, front=False)
        add_side_strip(-hz, 0.0, hz, 0.0, (1.0, 0.0))
        add_cap(hz, 0.0, front=True)

    pos = np.asarray(verts, dtype=np.float32)
    nrm = normalize_vectors(np.asarray(norms, dtype=np.float32))
    idx = np.asarray(idxs, dtype=np.uint32)
    verify_outward_winding(pos, nrm, idx, "rounded_rect_extrude")
    return pos, nrm, idx
