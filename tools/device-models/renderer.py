"""Software studio PBR rasterizer for hardware asset thumbnails."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Sequence

import numpy as np
from PIL import Image

from geometry import HardwareModel, MaterialSpec, MeshPart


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
