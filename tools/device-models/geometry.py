"""Core geometry data structures, 4x4 transforms, and mesh assembly helpers."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Sequence

import numpy as np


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
