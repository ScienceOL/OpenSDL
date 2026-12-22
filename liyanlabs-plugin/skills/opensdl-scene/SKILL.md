---
name: opensdl-scene
description: Author, convert, validate, import, and publish OpenSDL v2 3D laboratory room scenes. Use when turning a Blender (.blend) scene or self-authored custom 3D room into a validated OpenSDL simulation room package (Meshopt GLB <= 32 MiB, embedded OpenEXR IBL, KHR_lights_punctual, cutaway walls, benchtops, camera presets), importing it locally with `lab sim room import`, or publishing it to OpenSDL-Hub using a user-generated LiyanLabs Hub publishing key.
---

# OpenSDL Simulation Room Scene Authoring

Author or convert 3D laboratory spaces (Blender `.blend` files or custom scripted GLB scenes) into portable OpenSDL v2 simulation room packages, validate them against the strict simulation-room contract, iterate locally via the running OpenSDL simulation engine, and optionally publish them to OpenSDL-Hub.

## Prerequisites

- **`lab` CLI**: already available on `PATH` in `exec_command` via the enabled OpenSDL plugin shim, which sets `LIYANLABS_PLUGIN_DATA_DIR`. `lab` automatically discovers the active local OpenSDL runtime endpoint and bearer token from `$LIYANLABS_PLUGIN_DATA_DIR/active-cli.json` published by the OpenSDL provider — invoke `lab` directly without searching for binary paths or secrets.
- **OpenSDL-Hub credentials are NOT auto-injected**: `active-cli.json` only authorizes local simulation commands (`lab sim ...`). Publishing to OpenSDL-Hub (`lab push`) requires a user-generated LiyanLabs Hub publishing key and the user's Hub namespace (see Step 5).
- **Blender 4.2+ or 5.x** (required only for `.blend` conversion): `lab sim room inspect-blend` and `lab sim room convert-blend` auto-discover `blender` on `PATH` and standard Windows/macOS/Linux install paths, or accept `--blender <path>` / `BLENDER_BIN`. Blender 5.x includes built-in `EXT_meshopt_compression` and WebP export; on Blender 4.2–4.5 install `gltfpack` on `PATH` for Meshopt compression.

## End-to-End Workflow

### 1. Inspect the Source `.blend`

Always inspect the `.blend` file first before converting so you can verify the primary room scene, collection names, triangle counts, detected benchtops, exterior walls/ceiling, lights, and procedural materials:

```bash
lab sim room inspect-blend <input.blend> --json
```

Review the JSON report (optionally save it with `--json-out <work-dir>/inspect.json`):
- **`selectedScene`**: Automatically skips auxiliary scenes (`Detail | ...`, `Studio`, `Preview...`). Pass `--scene "<Scene Name>"` if you need a different scene.
- **`collections`**: Decide whether to keep fixed room props or exclude existing benchtop equipment collections via `--exclude-collections` (comma-separated exact names or prefixes, e.g. `--exclude-collections "30,31,32,33,34,35,36,37,38"`) so OpenSDL Hub instruments can be placed on clean benches.
- **`benchesGltf`**: Verify detected horizontal benchtop regions (`center`, `size`, `surfaceY` in glTF Y-up meters).
- **`cutawayCandidates`**: Verify detected exterior walls and ceiling (`Cutaway_North`, `Cutaway_South`, `Cutaway_East`, `Cutaway_West`, `Cutaway_Ceiling`).
- **`materials.withProceduralNodes`**: If the room relies on Cycles procedural noise/color shaders rather than scalar `ALL` PBR inputs or image textures, pass `--bake-procedural` in Step 2.

### 2. Convert `.blend` to an OpenSDL v2 Room Package

Run `lab sim room convert-blend` to generate a complete, self-contained package directory containing `asset.yaml`, `LICENSE`, `preview.glb`, `thumbnail.png`, and `source/room.gltf` + `source/room.bin` (or `source/room.usda` with `--export-usd`):

```bash
lab sim room convert-blend <input.blend> \
  --output <package-dir> \
  --name <room-slug> \
  --display-name "<Room Title>" \
  --ibl-samples 32 \
  --target-max-mb 24 \
  --json
```

Key options:
- `--name <slug>` (required): Lowercase DNS label (`a-z`, `0-9`, `-`, no leading/trailing hyphen).
- `--display-name <title>` (required): Human-readable title shown in LiyanLabs room pickers.
- `--version <semver>`: Semver without leading `v` (default `1.0.0`).
- `--scene <name>`: Override auto-selected primary room scene.
- `--exclude-collections <comma-sep>`: Exclude matching top-level collections (exact match or prefix) before rendering IBL, thumbnail, bounds, benches, and GLB.
- `--bake-procedural`: Bake compact tileable 256×256 Cycles Base Color + Roughness PBR maps for procedural shaders and generate world-space box-projection UVs (`TEXCOORD_0`) for UV-less meshes.
- `--no-cutaway-auto`: Disable automatic exterior wall and ceiling `Cutaway_*` grouping (auto-cutaway is enabled by default).
- `--target-max-mb <float>`: Target size budget for `preview.glb` in MiB (default `24`, hard limit `32`). Dense non-architectural meshes (`> 15k` tris) are progressively decimated only when needed.
- `--ibl-samples <int>` / `--thumbnail-samples <int>`: Cycles samples for the 512×256 half-float ZIP OpenEXR IBL (default `32`) and 1024×640 cutaway `thumbnail.png` (default `24`).
- `--exposure-stops <float>`: Override auto-calibrated `exposureStops` (normally calibrated from the `.blend` Cycles exposure and rendered EXR median luminance).
- `--benches-json <path>`: Override auto-detected `benches[]` with a custom JSON array in glTF Y-up meters.
- `--export-usd`: Export `source/room.usda` (`spec.source.format: openusd`) instead of `source/room.gltf` + `source/room.bin`.
- `--blender <path>`: Override auto-detected Blender executable path.

What the converter guarantees automatically:
- Exact coordinate transform from Blender Z-up `(x, y, z)` to glTF Y-up `(x, z, -y)`.
- Static mesh batching per `Cutaway_*` side and per top-level collection (keeps GLB JSON chunk well under the 4 MiB limit and dramatically reduces WebGL draw calls on Desktop and mobile WebView).
- `EXT_meshopt_compression` on mesh buffers (native in Blender 5.x, or `gltfpack -cc -kn` when on `PATH`), while keeping the embedded OpenEXR IBL in an uncompressed `bufferView` on BIN-backed `buffer: 0`.
- Built-in structural verification matching `opensdl-assets` (`preview.glb <= 32 MiB`, JSON chunk `<= 4 MiB`, OpenEXR magic `76 2f 31 01`, `cutawayGroups` node presence, and `TEXCOORD_0` coverage on textured primitives).

### 2b. Alternative: Author or Customize a Room Package Directly (No `.blend` Required)

You can also generate or modify a room package directly via Python, Blender `bpy`, or Node/Three.js scripts without using `convert-blend` — as long as the package directory satisfies the contract and passes Step 3 (`lab validate`):

- **Required package tree**: `asset.yaml`, `LICENSE`, `preview.glb`, `thumbnail.png` or `thumbnail.webp` (file magic bytes must match the declared extension), and `source/` matching `spec.source.root`.
- **`asset.yaml` rules**:
  - `apiVersion: assets.opensdl.org/v1alpha1`, `kind: VirtualAsset`, `spec.type: scene`.
  - `metadata.name`: lowercase DNS label (`a-z`, `0-9`, `-`, max 63 chars, no leading/trailing hyphen).
  - `metadata.version`: SemVer without leading `v` (e.g. `1.0.0`).
  - `metadata.tags`: must contain case-exact `"laboratory"` (no empty or duplicate tags).
  - `metadata.license.spdx`: valid SPDX expression referencing `metadata.license.file` (`LICENSE`).
  - `spec.source.format`: `gltf` or `openusd` (note: `gltf` sources cannot declare `simulation` or `opensdl-device` capabilities).
- **`preview.glb` structural rules**:
  - Strictly self-contained glTF 2.0 binary: no `buffers[].uri`, no `images[].uri`, and no `sparse` accessors. `buffers[0]` must be BIN-backed; additional buffers are permitted only as URI-less `EXT_meshopt_compression` fallback buffers (`fallback: true`).
  - Every material texture reference's `TEXCOORD_<n>` must exist on every primitive using that material.
  - Supported glTF extensions: `EXT_meshopt_compression`, `EXT_texture_webp`, `KHR_materials_clearcoat`, `KHR_materials_ior`, `KHR_materials_transmission`, `KHR_materials_specular`, `KHR_texture_transform`, and `KHR_lights_punctual` (for `lightingMode: "scene-lights"`).
  - `scenes[defaultScene].extras.laboratory` uses strict `deny_unknown_fields`: unknown JSON keys fail validation.

### 3. Validate Against the Simulation Room Contract

Always run `lab validate` before importing or publishing:

```bash
lab validate <package-dir> --target simulation-room --json
```

Confirm exit code `0` and `"valid": true` with `"issues": []`. On failure, read every entry in `"issues"` (such as `preview_exceeds_budget`, `invalid_room_layout`, or `missing_laboratory_tag`), adjust flags or inputs, and re-convert before continuing.

### 4. Import into the Local OpenSDL Simulation Engine

Import the validated package directly into the running local OpenSDL engine so it becomes immediately selectable in LiyanLabs (even when OpenSDL-Hub is offline):

```bash
# Import room, create a new scene bound to it, and select that scene immediately
lab sim room import <package-dir> --create-scene "<Scene Name>" --select --json

# Or switch an existing scene to the newly imported room
lab sim room import <package-dir> --scene <scene_id> --select --json
```

Useful verification and simulation commands (all accept global `--endpoint`, `--token`, and `--json`):

```bash
# Confirm the local/<name>:<version>@sha256:<digest> room is in the catalog
lab sim catalog --type scene --json

# Inspect room metadata and active scene state
lab sim room resolve local/<name>:<version>@sha256:<digest> --json
lab sim scenes list --json
lab sim status --json
```

Note: `--create-scene` and `--scene` are mutually exclusive, and `--select` requires one of them.

### 5. Publish to OpenSDL-Hub (Optional)

Always iterate and preview locally via Step 4 (`lab sim room import`) first. **Published OpenSDL-Hub versions are immutable** (`409` if reused) — bump `metadata.version` (e.g. `--version 1.0.1`) for every new Hub revision.

#### 5a. Ask the User to Generate a Hub Publishing Key and Share Their Namespace

Because the local device broker does not inject OpenSDL-Hub publishing credentials, do **not** guess or search for local tokens. Instead, instruct the user clearly to generate a key in LiyanLabs and send you:

1. **OpenSDL Hub publishing key** (created in LiyanLabs, not inside Hub itself):
   - **中文界面**：打开 LiyanLabs **「设置 → 高级 → API 密钥」** → 点击 **「创建密钥」** → **权限用途**选择 **「OpenSDL Hub 发布」** 并设置有效期（例如 7 天 / 30 天）→ 复制密钥发给我（密钥仅显示一次，发布完成后可随时在同一页面点击「撤销」）。
   - **English UI**: Open **LiyanLabs Settings → Advanced → API keys** → click **Create key** → set **Purpose** to **OpenSDL Hub publishing** and choose a **Validity** period → copy the one-time key and send it here (it can be revoked in the same page immediately after publishing).
2. **OpenSDL Hub namespace** (username): shown on the user's Hub account page after signing in with LiyanLabs (`https://hub.liyanlabs.com/account`, or `https://hub.uat.liyanlabs.com/account` / `https://hub.test.liyanlabs.com/account`).
3. **Target Hub registry host** (confirm if unclear):
   - Stable / Prod: `hub.liyanlabs.com`
   - UAT / RC: `hub.uat.liyanlabs.com`
   - Test / Beta (and Dev default): `hub.test.liyanlabs.com`

#### 5b. Build the OCI Layout and Push Securely

Pack the validated directory into an OCI layout, then pass credentials **only** via per-command `LAB_REGISTRY_USERNAME` and `LAB_REGISTRY_PASSWORD` environment variables:

```bash
# POSIX / bash
lab build <package-dir> --output <oci-layout-dir>
LAB_REGISTRY_USERNAME='<namespace>' LAB_REGISTRY_PASSWORD='<publishing-key>' \
  lab push <oci-layout-dir> <registry-host>/<namespace>/<room-slug>:<version>
```

```powershell
# Windows PowerShell
lab build <package-dir> --output <oci-layout-dir>
$env:LAB_REGISTRY_USERNAME = '<namespace>'
$env:LAB_REGISTRY_PASSWORD = '<publishing-key>'
try {
  lab push <oci-layout-dir> <registry-host>/<namespace>/<room-slug>:<version>
} finally {
  Remove-Item Env:LAB_REGISTRY_USERNAME, Env:LAB_REGISTRY_PASSWORD -ErrorAction SilentlyContinue
}
```

Credential safety rules:
- Never pass `--password` as a CLI argument, never save the key to a file, and never echo the key back in assistant replies or logs.
- Ensure both `LAB_REGISTRY_USERNAME` and the `<namespace>` path segment match the user's Hub namespace (`403` otherwise).
- After pushing succeeds, remind the user they can revoke the key in **Settings → Advanced → API keys** if it was created only for this upload.

#### 5c. Automatic Catalog Indexing

Once `lab push` prints the manifest `sha256:...` digest, OpenSDL-Hub's registry gateway automatically validates and indexes the room into the Hub catalog — no separate web submission is needed. Any online device connected to that Hub can then discover and select `<namespace>/<room-slug>:<version>` via `lab sim catalog --type scene --json` or the LiyanLabs simulation room picker.

## Hard Limits & Renderer Boundaries

Know these fixed constraints before designing or promising custom visual effects:

### Hard Size & Store Limits

| Item | Hard Limit | Notes |
| --- | --- | --- |
| `preview.glb` | `<= 32 MiB` | Default converter target `--target-max-mb 24`. |
| `preview.glb` JSON chunk | `<= 4 MiB` | Enforced by both local `opensdl-assets` and OpenSDL-Hub; batch static meshes to keep node/primitive counts compact. |
| `thumbnail.png` / `thumbnail.webp` | `<= 8 MiB` | Must be valid PNG or WebP matching file extension. |
| `source` archive (zstd tar) | `<= 64 MiB` | Local room import limit (`lab sim room import`). |
| `asset.yaml` config JSON | `<= 1 MiB` | Local room import metadata limit. |
| Local room store per device | `<= 256` rooms | Device-local index cap (`local/<name>:<version>@sha256:<digest>`). |

### Three.js WebGL2 Renderer Boundaries

- **Tone mapping & exposure**: Fixed to `AgXToneMapping` (`SRGBColorSpace`) with `toneMappingExposure = 2 ** exposureStops`.
- **Embedded OpenEXR IBL**: Drives `scene.environment` (PMREM reflections & ambient lighting) at fixed `environmentIntensity = 1`. It does **not** set `scene.background` (the outer canvas backdrop always follows the LiyanLabs light/dark studio preset). Adjust room brightness via EXR luminance and `exposureStops`.
- **Lighting mode fallback behavior**: `"baked-ibl"` and `"scene-lights"` suppress external `StudioEnvironment` and `StudioLighting` **only when** an embedded OpenEXR (`environmentBufferView >= 0`) loads successfully. If `environmentBufferView == -1` (or EXR loading fails), the renderer falls back to mounting `StudioEnvironment` + `StudioLighting`. When using `KHR_lights_punctual` (`"scene-lights"`) for full custom lighting without studio lights layered on top, still embed a subtle or dark OpenEXR IBL.
- **Dynamic cutaway threshold**: Fixed `dot(normalize(cameraPos - roomCenter), normal) > 0.15`.
- **Topology**: `"enclosed"` fits floor contact shadows to exact room `bounds` (no extra floor margin); `"cutaway"` adds floor shadow margin (`1.2 m` X / `0.9 m` Z). Only the built-in `studio-516` room mounts `StudioCyclorama`.
- **Post-processing & extensibility**: Fixed to `RenderPass` + `GTAOPass` (crevice AO on high quality) + `OutputPass` and per-bench `BenchContactShadows`. Room packages cannot enable custom Bloom, Fog, custom GLSL shaders, or runtime scripts.

## OpenSDL RoomLayout v2 Contract Quick Reference

`preview.glb` stores canonical v2 room metadata at `scenes[defaultScene].extras.laboratory`:

| Field | Type / Values | Semantics |
| --- | --- | --- |
| `benches` | `[{ id, center: [x,y,z], size: [sx,sz], surfaceY }]` | Non-empty glTF Y-up benchtop placement slabs (one tight contact-shadow plane per bench). |
| `floorY` | `number` | Floor elevation in glTF Y-up meters. |
| `bounds` | `{ min: [x,y,z], max: [x,y,z] }` | Finite room bounding box (`min[axis] < max[axis]`). |
| `exposureStops` | `number` | Renderer exposure stops (`2 ** exposureStops` under `AgXToneMapping`). |
| `environmentBufferView` | `int` (`-1` or index) | BIN-backed `buffer: 0` `bufferView` containing raw uncompressed OpenEXR IBL bytes. |
| `topology` | `"enclosed"` \| `"cutaway"` | `"enclosed"` fits floor contact shadows tightly to `bounds`; `"cutaway"` adds floor shadow margins. |
| `lightingMode` | `"baked-ibl"` \| `"scene-lights"` \| `"studio"` | `"baked-ibl"` and `"scene-lights"` omit external `StudioLighting` + `StudioEnvironment` once an embedded EXR (`environmentBufferView >= 0`) loads; `"studio"` adds exterior studio lights. |
| `cutawayGroups` | `[{ node, normal: [nx,ny,nz] }]` | Named glTF nodes with outward-facing Y-up normals (`Ceiling [0,1,0]`, `East [1,0,0]`, `West [-1,0,0]`, `North [0,0,-1]`, `South [0,0,1]`). Hidden when `dot(normalize(camPos - roomCenter), normal) > 0.15`. |
| `cameraPresets` | `Record<name, { position, target, fov? }>` | Framing presets (`overview`, `front`, `top`, `workbench`); `overview` also drives laboratory gallery posters. `fov` must be within `(5, 120)`. |

## Troubleshooting

- **`preview.glb` exceeds 32 MiB**: Lower `--target-max-mb` (e.g. `18`), exclude high-poly decorative props with `--exclude-collections`, and ensure Meshopt compression is active (`meshoptCompressed: true` in `convert.json`).
- **Room appears too bright or too dark in Three.js**: Re-run with an explicit `--exposure-stops` trim (e.g. `-0.8` or `-1.5`), or check that the `.blend` scene has interior lights enabled when Cycles renders the IBL.
- **Procedural materials look flat**: Re-run with `--bake-procedural` so procedural Cycles Base Color and Roughness patterns bake into compact embedded PBR swatches with box-projection UVs.
- **Extra or missing benchtop regions**: Inspect `benchesGltf` from `--inspect`, write an edited array to `benches.json`, and pass `--benches-json benches.json` during `--convert`.
- **Blender executable not found**: Install Blender 4.2+/5.x or pass `--blender <path-to-blender>` (or set `BLENDER_BIN`).
- **`lab push` returns `401 Use a LiyanLabs Hub publishing key`**: The key is expired, revoked, created for the wrong purpose (must be **OpenSDL Hub publishing**, not device read), or created in a different LiyanLabs environment than the target Hub host. Ask the user to create a fresh key in the matching environment.
- **`lab push` returns `403 Publishing key does not own this namespace`**: `LAB_REGISTRY_USERNAME` and the `<namespace>` segment in `<registry-host>/<namespace>/<room-slug>:<version>` must both exactly match the user's Hub namespace.
- **`lab push` returns `409 Published versions are immutable`**: Increment `metadata.version` in `asset.yaml` (or re-run `convert-blend --version <next>`), re-run `lab build`, and push the new version.
- **`lab push` returns `422 Invalid OpenSDL asset package`**: Run `lab validate <package-dir> --target simulation-room --json` and resolve every reported issue before rebuilding.
- **`lab push` returns `502` or `503`**: Transient Hub admission error — retry `lab push` with the same immutable OCI layout.
