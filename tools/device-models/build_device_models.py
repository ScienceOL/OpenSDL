#!/usr/bin/env python3
"""Build OpenSDL-Hub VirtualAsset 3D packages for physical laboratory hardware.

Generates self-contained glTF 2.0 binary previews (preview.glb), matching ASCII
OpenUSD sources (source/model.usda), asset.yaml manifests, CC BY-NC 4.0 LICENSE
files, SOURCE.md records, and software-rendered 512x512 RGBA studio thumbnails
for five physical hardware device families under OpenSDL/assets/hardware/.

Also copies compact preview GLBs for all nine laboratory device families into
plugins/opensdl/client/assets/models/.
"""

from __future__ import annotations

import json
import math
import shutil
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Sequence

import numpy as np
from PIL import Image


REPO_ROOT = Path(__file__).resolve().parents[3]
OPENSDL_ROOT = REPO_ROOT / "OpenSDL"
HARDWARE_ROOT = OPENSDL_ROOT / "assets" / "hardware"
INSTRUMENTS_ROOT = OPENSDL_ROOT / "assets" / "instruments"
CLIENT_MODELS_ROOT = REPO_ROOT / "plugins" / "opensdl" / "client" / "assets" / "models"
CC_BY_NC_LICENSE_PATH = INSTRUMENTS_ROOT / "LICENSE"

GLB_MAGIC = 0x46546C67
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942


@dataclass(frozen=True)
class MaterialSpec:
    name: str
    base_color: tuple[float, float, float, float]
    metallic: float = 0.0
    roughness: float = 0.4
    emissive: tuple[float, float, float] = (0.0, 0.0, 0.0)
    double_sided: bool = False

    @property
    def is_transparent(self) -> bool:
        return self.base_color[3] < 0.999


@dataclass
class MeshPart:
    name: str
    material: str
    positions: np.ndarray
    normals: np.ndarray
    indices: np.ndarray


@dataclass
class SubAssembly:
    name: str
    parts: list[MeshPart] = field(default_factory=list)


@dataclass
class HardwareModel:
    slug: str
    display_name: str
    asset_type: str
    description: str
    tags: list[str]
    device_types: list[str]
    materials: dict[str, MaterialSpec]
    assemblies: list[SubAssembly]
    camera_azimuth_deg: float = 34.0
    camera_elevation_deg: float = 22.0
    camera_fov_deg: float = 30.0
    camera_margin: float = 1.24


def mat4_identity() -> np.ndarray:
    return np.eye(4, dtype=np.float64)


def mat4_translate(tx: float, ty: float, tz: float) -> np.ndarray:
    mat = np.eye(4, dtype=np.float64)
    mat[0, 3] = tx
    mat[1, 3] = ty
    mat[2, 3] = tz
    return mat


def mat4_rot_x(radians: float) -> np.ndarray:
    cos_val, sin_val = math.cos(radians), math.sin(radians)
    return np.array(
        [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, cos_val, -sin_val, 0.0],
            [0.0, sin_val, cos_val, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )


def mat4_rot_y(radians: float) -> np.ndarray:
    cos_val, sin_val = math.cos(radians), math.sin(radians)
    return np.array(
        [
            [cos_val, 0.0, sin_val, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [-sin_val, 0.0, cos_val, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )


def mat4_rot_z(radians: float) -> np.ndarray:
    cos_val, sin_val = math.cos(radians), math.sin(radians)
    return np.array(
        [
            [cos_val, -sin_val, 0.0, 0.0],
            [sin_val, cos_val, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )


def mat4_align_y_to(direction: Sequence[float]) -> np.ndarray:
    """Build a right-handed rotation matrix mapping local +Y to `direction`."""
    target = np.asarray(direction, dtype=np.float64)
    length = float(np.linalg.norm(target))
    if length < 1e-9:
        return mat4_identity()
    up_vec = target / length
    ref_vec = np.array([0.0, 0.0, 1.0], dtype=np.float64)
    if abs(float(np.dot(up_vec, ref_vec))) > 0.95:
        ref_vec = np.array([1.0, 0.0, 0.0], dtype=np.float64)
    right_vec = np.cross(up_vec, ref_vec)
    right_vec /= np.linalg.norm(right_vec)
    fwd_vec = np.cross(right_vec, up_vec)
    fwd_vec /= np.linalg.norm(fwd_vec)
    mat = np.eye(4, dtype=np.float64)
    mat[:3, 0] = right_vec
    mat[:3, 1] = up_vec
    mat[:3, 2] = fwd_vec
    return mat


def normalize_vectors(vecs: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(vecs, axis=1, keepdims=True)
    safe = np.where(norms > 1e-12, norms, 1.0)
    out = vecs / safe
    zero_mask = norms[:, 0] <= 1e-12
    if np.any(zero_mask):
        out[zero_mask] = np.array([0.0, 1.0, 0.0], dtype=out.dtype)
    return out


def transform_mesh(
    positions: np.ndarray,
    normals: np.ndarray,
    indices: np.ndarray,
    matrix: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    pos64 = positions.astype(np.float64)
    rot_scale = matrix[:3, :3]
    trans = matrix[:3, 3]
    new_pos = (pos64 @ rot_scale.T) + trans
    inv_t = np.linalg.inv(rot_scale).T
    new_norm = normalize_vectors(normals.astype(np.float64) @ inv_t.T)
    new_idx = indices.astype(np.uint32).copy()
    if float(np.linalg.det(rot_scale)) < 0.0:
        tris = new_idx.reshape(-1, 3)
        tris[:, [1, 2]] = tris[:, [2, 1]]
        new_idx = tris.reshape(-1)
    return new_pos.astype(np.float32), new_norm.astype(np.float32), new_idx


def merge_geometry(
    items: Sequence[tuple[np.ndarray, np.ndarray, np.ndarray]],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    pos_list: list[np.ndarray] = []
    norm_list: list[np.ndarray] = []
    idx_list: list[np.ndarray] = []
    offset = 0
    for pos, norm, idx in items:
        pos_list.append(pos.astype(np.float32))
        norm_list.append(norm.astype(np.float32))
        idx_list.append(idx.astype(np.uint32) + np.uint32(offset))
        offset += pos.shape[0]
    return (
        np.concatenate(pos_list, axis=0),
        np.concatenate(norm_list, axis=0),
        np.concatenate(idx_list, axis=0),
    )


def verify_outward_winding(
    positions: np.ndarray,
    normals: np.ndarray,
    indices: np.ndarray,
    label: str,
    check_closed_volume: bool = True,
) -> None:
    tris = indices.reshape(-1, 3)
    p0 = positions[tris[:, 0]].astype(np.float64)
    p1 = positions[tris[:, 1]].astype(np.float64)
    p2 = positions[tris[:, 2]].astype(np.float64)
    cross = np.cross(p1 - p0, p2 - p0)
    area2 = np.linalg.norm(cross, axis=1)
    valid = area2 > 1e-12
    if not np.any(valid):
        raise ValueError(f"{label}: mesh has no non-degenerate triangles")
    face_normals = cross[valid] / area2[valid, None]
    avg_vnorm = (
        normals[tris[valid, 0]].astype(np.float64)
        + normals[tris[valid, 1]].astype(np.float64)
        + normals[tris[valid, 2]].astype(np.float64)
    )
    dots = np.sum(face_normals * avg_vnorm, axis=1)
    if float(np.mean(dots)) < 0.0:
        raise ValueError(f"{label}: triangle winding disagrees with vertex normals")
    if check_closed_volume:
        signed_vol = float(np.sum(np.einsum("ij,ij->i", p0, cross)) / 6.0)
        if signed_vol <= 0.0:
            raise ValueError(f"{label}: non-positive closed signed volume {signed_vol:.6g}")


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


def add_part(
    assembly: SubAssembly,
    name: str,
    material: str,
    geom: tuple[np.ndarray, np.ndarray, np.ndarray],
    matrix: np.ndarray | None = None,
) -> None:
    pos, nrm, idx = geom
    if matrix is not None:
        pos, nrm, idx = transform_mesh(pos, nrm, idx, matrix)
    assembly.parts.append(MeshPart(name=name, material=material, positions=pos, normals=nrm, indices=idx))


def ground_and_center(model: HardwareModel) -> None:
    """Shift model so it rests on y = 0 and is centered in X and Z."""
    all_pts = np.concatenate(
        [part.positions for asm in model.assemblies for part in asm.parts],
        axis=0,
    )
    mn = all_pts.min(axis=0)
    mx = all_pts.max(axis=0)
    shift = np.array(
        [
            -0.5 * (float(mn[0]) + float(mx[0])),
            -float(mn[1]),
            -0.5 * (float(mn[2]) + float(mx[2])),
        ],
        dtype=np.float32,
    )
    for asm in model.assemblies:
        for part in asm.parts:
            part.positions = part.positions + shift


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
        by_mat: dict[str, list[tuple[np.ndarray, np.ndarray, np.ndarray]]] = {}
        for part in asm.parts:
            by_mat.setdefault(part.material, []).append((part.positions, part.normals, part.indices))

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
        by_mat: dict[str, list[tuple[np.ndarray, np.ndarray, np.ndarray]]] = {}
        for part in asm.parts:
            by_mat.setdefault(part.material, []).append((part.positions, part.normals, part.indices))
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


def render_thumbnail(model: HardwareModel, destination: Path, size: int = 512) -> int:
    """Render an anti-aliased 512x512 RGBA studio thumbnail from actual 3D meshes."""
    supersample = 2
    width = size * supersample
    height = size * supersample

    all_pts = np.concatenate(
        [part.positions for asm in model.assemblies for part in asm.parts],
        axis=0,
    ).astype(np.float64)
    mn = all_pts.min(axis=0)
    mx = all_pts.max(axis=0)
    center = 0.5 * (mn + mx)
    extents = mx - mn
    corners = np.array(
        [
            [cx, cy, cz]
            for cx in (mn[0], mx[0])
            for cy in (mn[1], mx[1])
            for cz in (mn[2], mx[2])
        ],
        dtype=np.float64,
    )

    az = math.radians(model.camera_azimuth_deg)
    el = math.radians(model.camera_elevation_deg)
    cam_dir = np.array(
        [math.cos(el) * math.sin(az), math.sin(el), math.cos(el) * math.cos(az)],
        dtype=np.float64,
    )
    world_up = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    cam_right = np.cross(world_up, cam_dir)
    cam_right /= np.linalg.norm(cam_right)
    cam_up = np.cross(cam_dir, cam_right)
    cam_up /= np.linalg.norm(cam_up)

    fov_y = math.radians(model.camera_fov_deg)
    tan_half = math.tan(fov_y * 0.5)
    rel = corners - center
    proj_x = np.abs(rel @ cam_right)
    proj_y = np.abs(rel @ cam_up)
    proj_z = rel @ cam_dir
    dist = float(np.max(np.maximum(proj_x, proj_y) * model.camera_margin / tan_half + proj_z))
    cam_pos = center + cam_dir * dist

    view_rot = np.vstack([cam_right, cam_up, cam_dir])
    focal = (height * 0.5) / tan_half

    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    nx_bg = (xx / (width - 1.0)) * 2.0 - 1.0
    ny_bg = (yy / (height - 1.0)) * 2.0 - 1.0
    radial = np.clip(np.sqrt((nx_bg * 0.95) ** 2 + ((ny_bg - 0.04) * 0.95) ** 2), 0.0, 1.35)
    bg_center = np.array([0.036, 0.046, 0.068], dtype=np.float32)
    bg_edge = np.array([0.008, 0.011, 0.018], dtype=np.float32)
    t_bg = np.clip(radial / 1.28, 0.0, 1.0) ** 1.4
    color_buf = bg_center[None, None, :] * (1.0 - t_bg[:, :, None]) + bg_edge[None, None, :] * t_bg[:, :, None]

    ray_cx = (xx - width * 0.5) / focal
    ray_cy = (height * 0.5 - yy) / focal
    ray_dir = (
        ray_cx[:, :, None] * cam_right[None, None, :]
        + ray_cy[:, :, None] * cam_up[None, None, :]
        - cam_dir[None, None, :]
    )
    hit_mask = ray_dir[:, :, 1] < -1e-4
    t_plane = np.where(hit_mask, -cam_pos[1] / np.where(hit_mask, ray_dir[:, :, 1], -1.0), -1.0)
    valid_floor = hit_mask & (t_plane > 0.0) & (t_plane < dist * 3.5)
    fx = cam_pos[0] + ray_dir[:, :, 0] * t_plane
    fz = cam_pos[2] + ray_dir[:, :, 2] * t_plane
    rx = max(float(extents[0]) * 0.62, 0.03)
    rz = max(float(extents[2]) * 0.62, 0.03)
    dist_sq = ((fx - center[0]) / rx) ** 2 + ((fz - center[2]) / rz) ** 2
    shadow = np.where(valid_floor, np.exp(-dist_sq * 1.45) * 0.58, 0.0).astype(np.float32)
    color_buf *= 1.0 - shadow[:, :, None]

    z_buf = np.full((height, width), np.inf, dtype=np.float32)

    light_key = np.array([0.52, 0.72, 0.46], dtype=np.float32)
    light_key /= np.linalg.norm(light_key)
    key_col = np.array([1.35, 1.32, 1.26], dtype=np.float32)

    light_fill = np.array([-0.68, 0.34, 0.65], dtype=np.float32)
    light_fill /= np.linalg.norm(light_fill)
    fill_col = np.array([0.42, 0.50, 0.64], dtype=np.float32)

    light_rim = np.array([-0.42, 0.66, -0.62], dtype=np.float32)
    light_rim /= np.linalg.norm(light_rim)
    rim_col = np.array([0.78, 0.92, 1.15], dtype=np.float32)

    def srgb_to_linear(col: Sequence[float]) -> np.ndarray:
        arr = np.asarray(col[:3], dtype=np.float32)
        return np.power(np.clip(arr, 0.0, 1.0), 2.2)

    def shade_pixels(
        n_world: np.ndarray,
        v_world: np.ndarray,
        spec: MaterialSpec,
    ) -> np.ndarray:
        albedo = srgb_to_linear(spec.base_color)
        emissive = srgb_to_linear(spec.emissive)
        metallic = float(spec.metallic)
        rough = max(0.05, float(spec.roughness))

        n_len = np.linalg.norm(n_world, axis=-1, keepdims=True)
        normal_u = n_world / np.where(n_len > 1e-8, n_len, 1.0)
        v_len = np.linalg.norm(v_world, axis=-1, keepdims=True)
        view_u = v_world / np.where(v_len > 1e-8, v_len, 1.0)

        ndotv = np.sum(normal_u * view_u, axis=-1, keepdims=True)
        if spec.double_sided:
            normal_u = np.where(ndotv < 0.0, -normal_u, normal_u)
            ndotv = np.abs(ndotv)
        ndotv = np.clip(ndotv, 0.02, 1.0)

        f0 = 0.04 * (1.0 - metallic) + albedo * metallic
        fresnel = f0 + (1.0 - f0) * np.power(1.0 - ndotv, 5.0)
        kd = (1.0 - metallic) * albedo

        shininess = max(4.0, (2.0 / (rough * rough)) - 2.0)
        spec_norm = (shininess + 2.0) / 14.0

        lit = np.zeros_like(normal_u)
        for l_dir, l_col in ((light_key, key_col), (light_fill, fill_col), (light_rim, rim_col)):
            ndotl = np.clip(np.sum(normal_u * l_dir, axis=-1, keepdims=True), 0.0, 1.0)
            half_vec = l_dir + view_u
            half_vec = half_vec / np.maximum(np.linalg.norm(half_vec, axis=-1, keepdims=True), 1e-8)
            ndoth = np.clip(np.sum(normal_u * half_vec, axis=-1, keepdims=True), 0.0, 1.0)
            spec_term = np.power(ndoth, shininess) * spec_norm * (0.28 + 0.72 * (1.0 - rough))
            lit += (kd * ndotl / math.pi * 2.4 + fresnel * spec_term * ndotl) * l_col

        sky_t = np.clip(normal_u[..., 1:2] * 0.5 + 0.5, 0.0, 1.0)
        hemi = sky_t * np.array([0.30, 0.34, 0.42], dtype=np.float32) + (1.0 - sky_t) * np.array(
            [0.09, 0.10, 0.13], dtype=np.float32
        )
        refl = 2.0 * ndotv * normal_u - view_u
        ry = refl[..., 1:2]
        softbox = np.clip(1.0 - np.abs(ry - 0.48) * 3.8, 0.0, 1.0) ** 2 * (1.0 - rough * 0.75)
        horizon = np.clip(1.0 - np.abs(ry + 0.05) * 4.5, 0.0, 1.0) * 0.28
        env_spec = (
            np.array([0.14, 0.17, 0.22], dtype=np.float32)
            + softbox * np.array([1.15, 1.20, 1.28], dtype=np.float32)
            + horizon * np.array([0.45, 0.55, 0.68], dtype=np.float32)
        )
        lit += kd * hemi + fresnel * env_spec * (1.0 - rough * 0.55) + emissive * 1.35
        return lit

    def rasterize_part(part: MeshPart, transparent: bool) -> None:
        spec = model.materials[part.material]
        pos_w = part.positions.astype(np.float64)
        nrm_w = part.normals.astype(np.float64)
        tris = part.indices.reshape(-1, 3)

        pos_c = (pos_w - cam_pos) @ view_rot.T
        depth = -pos_c[:, 2]
        inv_z = 1.0 / np.maximum(depth, 1e-4)
        sx = width * 0.5 + (pos_c[:, 0] * inv_z) * focal
        sy = height * 0.5 - (pos_c[:, 1] * inv_z) * focal

        i0, i1, i2 = tris[:, 0], tris[:, 1], tris[:, 2]
        x0, y0 = sx[i0], sy[i0]
        x1, y1 = sx[i1], sy[i1]
        x2, y2 = sx[i2], sy[i2]

        area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
        if spec.double_sided:
            visible = np.abs(area) > 1e-3
        else:
            visible = area < -1e-3

        vis_indices = np.nonzero(visible)[0]
        if vis_indices.size == 0:
            return

        if transparent:
            tri_depth = (depth[i0[vis_indices]] + depth[i1[vis_indices]] + depth[i2[vis_indices]]) / 3.0
            vis_indices = vis_indices[np.argsort(-tri_depth)]

        alpha = float(spec.base_color[3])
        for t_idx in vis_indices:
            v0, v1, v2 = int(i0[t_idx]), int(i1[t_idx]), int(i2[t_idx])
            ax, ay = float(sx[v0]), float(sy[v0])
            bx, by = float(sx[v1]), float(sy[v1])
            cx_s, cy_s = float(sx[v2]), float(sy[v2])
            inv_area = 1.0 / float(area[t_idx])

            min_x = max(0, int(math.floor(min(ax, bx, cx_s))))
            max_x = min(width - 1, int(math.ceil(max(ax, bx, cx_s))))
            min_y = max(0, int(math.floor(min(ay, by, cy_s))))
            max_y = min(height - 1, int(math.ceil(max(ay, by, cy_s))))
            if min_x > max_x or min_y > max_y:
                continue

            px = np.arange(min_x, max_x + 1, dtype=np.float32) + 0.5
            py = np.arange(min_y, max_y + 1, dtype=np.float32) + 0.5
            gx, gy = np.meshgrid(px, py)

            w0 = ((bx - gx) * (cy_s - gy) - (by - gy) * (cx_s - gx)) * inv_area
            w1 = ((cx_s - gx) * (ay - gy) - (cy_s - gy) * (ax - gx)) * inv_area
            w2 = 1.0 - w0 - w1

            inside = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
            if not np.any(inside):
                continue

            iz0, iz1, iz2 = float(inv_z[v0]), float(inv_z[v1]), float(inv_z[v2])
            w0_i = w0[inside]
            w1_i = w1[inside]
            w2_i = w2[inside]
            interp_iz = w0_i * iz0 + w1_i * iz1 + w2_i * iz2
            pix_z = 1.0 / np.maximum(interp_iz, 1e-6)

            sub_z = z_buf[min_y : max_y + 1, min_x : max_x + 1]
            z_pass = pix_z < sub_z[inside]
            if not np.any(z_pass):
                continue

            pw0 = (w0_i[z_pass] * iz0) * pix_z[z_pass]
            pw1 = (w1_i[z_pass] * iz1) * pix_z[z_pass]
            pw2 = (w2_i[z_pass] * iz2) * pix_z[z_pass]

            n_interp = (
                pw0[:, None] * nrm_w[v0]
                + pw1[:, None] * nrm_w[v1]
                + pw2[:, None] * nrm_w[v2]
            ).astype(np.float32)
            p_interp = (
                pw0[:, None] * pos_w[v0]
                + pw1[:, None] * pos_w[v1]
                + pw2[:, None] * pos_w[v2]
            )
            v_vec = (cam_pos[None, :] - p_interp).astype(np.float32)
            shaded = shade_pixels(n_interp, v_vec, spec)

            ys, xs = np.nonzero(inside)
            ys = ys[z_pass] + min_y
            xs = xs[z_pass] + min_x
            if transparent:
                n_u = n_interp / np.maximum(np.linalg.norm(n_interp, axis=-1, keepdims=True), 1e-8)
                v_u = v_vec / np.maximum(np.linalg.norm(v_vec, axis=-1, keepdims=True), 1e-8)
                eff_a = np.clip(alpha + 0.35 * np.power(1.0 - np.abs(np.sum(n_u * v_u, axis=-1)), 3.0), 0.0, 0.92)
                color_buf[ys, xs] = color_buf[ys, xs] * (1.0 - eff_a[:, None]) + shaded * eff_a[:, None]
            else:
                z_buf[ys, xs] = pix_z[z_pass]
                color_buf[ys, xs] = shaded

    opaque_parts = [
        part
        for asm in model.assemblies
        for part in asm.parts
        if not model.materials[part.material].is_transparent
    ]
    transparent_parts = [
        part
        for asm in model.assemblies
        for part in asm.parts
        if model.materials[part.material].is_transparent
    ]

    for part in opaque_parts:
        rasterize_part(part, transparent=False)
    for part in transparent_parts:
        rasterize_part(part, transparent=True)

    hdr = np.maximum(color_buf, 0.0)
    mapped = (hdr * (2.51 * hdr + 0.03)) / (hdr * (2.43 * hdr + 0.59) + 0.14)
    srgb = np.power(np.clip(mapped, 0.0, 1.0), 1.0 / 2.2)
    rgb8 = np.clip(np.round(srgb * 255.0), 0, 255).astype(np.uint8)
    alpha8 = np.full((height, width, 1), 255, dtype=np.uint8)
    rgba = np.concatenate([rgb8, alpha8], axis=2)

    img = Image.fromarray(rgba, mode="RGBA").resize((size, size), Image.Resampling.LANCZOS)
    destination.parent.mkdir(parents=True, exist_ok=True)
    img.save(destination, format="PNG", optimize=True)
    return destination.stat().st_size


def write_package_metadata(model: HardwareModel, slug_dir: Path) -> None:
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

    cc_body = CC_BY_NC_LICENSE_PATH.read_text(encoding="utf-8")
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
        "`OpenSDL/tools/device-models/build_device_models.py` with no third-party CAD, "
        "meshes, or manufacturer proprietary assets. Dimensions are representative "
        "metre-scale engineering proportions intended for topology visualization and "
        "OpenSDL device binding.\n\n"
        "Models, geometry definitions, and derived preview assets use CC BY-NC 4.0 "
        "with OpenSDL / LiyanLabs attribution.\n"
    )
    (slug_dir / "SOURCE.md").write_text(source_md, encoding="utf-8", newline="\n")


def sync_client_models(generated_slugs: Sequence[str]) -> list[tuple[str, int]]:
    """Copy preview GLBs for all nine laboratory device families into the plugin assets folder."""
    CLIENT_MODELS_ROOT.mkdir(parents=True, exist_ok=True)
    copied: list[tuple[str, int]] = []

    for slug in generated_slugs:
        src = HARDWARE_ROOT / slug / "package" / "preview.glb"
        dst = CLIENT_MODELS_ROOT / f"{slug}.glb"
        shutil.copyfile(src, dst)
        copied.append((dst.name, dst.stat().st_size))

    existing_instruments = [
        "thermal-cycler",
        "pipette",
        "syringe-pump",
        "heated-stirrer",
    ]
    for slug in existing_instruments:
        src = INSTRUMENTS_ROOT / slug / "package" / "preview.glb"
        dst = CLIENT_MODELS_ROOT / f"{slug}.glb"
        shutil.copyfile(src, dst)
        copied.append((dst.name, dst.stat().st_size))

    return copied


def build_all() -> None:
    builders = [
        build_elite_es66_robot,
        build_prcxi_sc9300_workstation,
        build_onvif_ptz_camera,
        build_orbbec_gemini_335,
        build_xyz_linear_stage,
    ]
    slugs: list[str] = []

    for builder in builders:
        model = builder()
        slug_dir = HARDWARE_ROOT / model.slug
        package_dir = slug_dir / "package"
        write_package_metadata(model, slug_dir)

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
        slugs.append(model.slug)

    copied = sync_client_models(slugs)
    total_client = sum(size_bytes for _, size_bytes in copied)
    print("\nClient preview GLBs (plugins/opensdl/client/assets/models/):")
    for name, size_bytes in copied:
        print(f"  - {name:30s} {size_bytes:8,d} bytes ({size_bytes / 1024:6.1f} KiB)")
    print(f"  TOTAL: {total_client:,d} bytes ({total_client / (1024 * 1024):.2f} MiB)")


if __name__ == "__main__":
    build_all()
