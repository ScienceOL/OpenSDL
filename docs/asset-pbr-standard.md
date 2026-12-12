# OpenSDL Hub PBR Asset Standard (v2)

This specification defines the authoritative glTF 2.0 Physically Based Rendering (PBR) contract for portable `preview.glb` instrument packages published to the OpenSDL Hub, together with the authoring conventions enforced by `tools/instrument-models/` and structural validation enforced by `crates/opensdl-assets`.

## 1. True-to-Asset Rendering Invariant

Every OpenSDL Hub `preview.glb` is a self-contained, render-ready glTF 2.0 binary asset.

- **Faithful client rendering**: Web (Three.js), Desktop, Mobile, and Hub preview clients MUST render standard glTF 2.0 metallic-roughness materials and Khronos PBR extensions (`KHR_materials_clearcoat`, `KHR_materials_ior`, `KHR_materials_transmission`, `KHR_materials_specular`) directly from the asset payload.
- **No heuristic material overrides**: Clients MUST NOT guess material classes from mesh or material names, remap roughness/metalness ranges, synthesize fallback normal maps, or substitute shaders based on string patterns.
- **Sole runtime surface exception**: Live telemetry readout surfaces declared in `extras.opensdlModel.readouts` (`web/instrument-model/readouts.js`) are swapped at runtime to an instance-owned `CanvasTexture` material that samples the mesh's preserved `0..1` planar `TEXCOORD_0`.

## 2. Physical Material Layering

Instrument surfaces model real benchtop laboratory hardware using deterministic, seamless `128×128` tileable `Non-Color` PNG micro-PBR maps (`metallicRoughnessTexture` with `R=255`, roughness variation in `G`, `B=255`; OpenGL tangent-space `normalTexture`) combined with standard Khronos PBR extensions.

| Material Class | Canonical Name(s) | Finish Preset | Metallic | Roughness | Clearcoat (`Factor` / `Roughness`) | IOR | Transmission | Micro-PBR Maps (`TEXCOORD_0`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Baked / powder-coated enamel | `Warm enamel`, `Warm ceramic enamel`, `Ivory enamel` | `powder_coat` | `0.04` | `0.34` | `0.40` / `0.16` | `1.52` | — | MR `G∈[212..255]`, Normal `scale=0.16` (micro-orange-peel) |
| Coated control accent | `Control accent`, `Anodised dial`, `Amber hot-surface indicator` | `powder_coat` | `0.28` (`0.65` / `0.04`) | `0.28` (`0.22`) | `0.42` / `0.14` | `1.52` | — | MR `G∈[212..255]`, Normal `scale=0.16` |
| Anisotropic brushed steel | `Satin stainless steel`, `Brushed steel` | `brushed_steel` | `0.90` | `0.25` | — | — | — | MR `G∈[195..255]`, Normal `scale=0.24` (horizontal hairlines) |
| Bead-blasted dark casing | `Graphite polymer`, `Graphite casing` | `bead_blast` | `0.08` | `0.44` | `0.14` / `0.30` | `1.48` | — | MR `G∈[208..255]`, Normal `scale=0.20` (micro-stipple) |
| Coated readout screen | `Display glass` | *(untextured)* | `0.00` | `0.08` | `0.90` / `0.05` | `1.52` | — | None; preserves `0..1` planar `TEXCOORD_0` for live readouts |
| Glazed ceramic & PTFE | `Ceramic and PTFE`, `Ceramic plate` | `ceramic` | `0.00` | `0.22` | `0.44` / `0.12` | `1.54` | — | MR `G∈[228..255]`, Normal `scale=0.08` (ultra-fine satin) |
| Matte rubber isolators | `Elastomer`, `Vibration isolators` | `elastomer` | `0.00` | `0.84` | — | — | — | MR `G∈[224..255]` (fine matte grain, no normal map) |
| Borosilicate glass | `Glass`, `Draft shield glass`, `Borosilicate vessel` | *(transmissive)* | `0.00` | `0.06` | — | `1.46` | `0.96` | None (`KHR_materials_transmission` + `KHR_materials_ior`) |
| Synthetic liquid | `Water`, `Water fixture` | *(transmissive)* | `0.00` | `0.10` | — | `1.33` | `0.80` | None (`KHR_materials_transmission` + `KHR_materials_ior`) |
| Silk-screened / etched legends | `Etched ink` / `Legends` | *(untextured)* | `0.00` | `0.52` | — | `1.50` | — | None; flat matte ink matching the authored surface base color |

### Layering Rules

- **Dielectric Fresnel accuracy**: Non-metallic coated materials with `IOR != 1.5` emit `KHR_materials_ior` alongside `KHR_materials_clearcoat`, ensuring real-time clients match Cycles Fresnel response without synthetic specular hacks.
- **No per-material texture bloat**: Distinct materials sharing a finish preset (for example `Warm enamel` and `Control accent`) share the same embedded `128×128` PNG buffer view and differentiate via glTF scalar `roughnessFactor` and `metallicFactor`.
- **Clean OpenUSD source (`source/model.usda`)**: The authoring USD retains full geometry, dual UV layers, and scalar `UsdPreviewSurface` material parameters (`diffuseColor`, `metallic`, `roughness`, `clearcoat`, `clearcoatRoughness`, `ior`, `opacity`) without dangling external texture file paths.

## 3. Dual-UV and Offline Self-Occlusion Convention

Opaque structural meshes carry two distinct UV vertex attributes with non-overlapping roles:

### `TEXCOORD_0` (`UVMap`) — Surface Micro-Detail and Live Readouts

- **Opaque structural meshes**: Deterministic, right-handed world-space tri-planar box projection at **`6.0` repeats per meter** (`166.7 mm` per tile). Dominant face normal selects the projection plane with consistent tangent handedness across all six axes and horizontal U orientation so brushed-steel hairlines align naturally across vertical walls and horizontal decks.
- **Live readout surfaces**: Meshes parented under any component listed in `extras.opensdlModel.readouts` MUST retain their exact `0..1` planar `TEXCOORD_0` and use untextured `Display glass` so inactive thumbnails show coated display glass while `readouts.js` maps dynamic `CanvasTexture` text without distortion.
- **Untextured transmissive and legend geometry**: Transmissive glass/water meshes and untextured etched legend geometry do not reference image textures and therefore carry no `TEXCOORD` dependency.

### `TEXCOORD_1` (`AO_UV`) — Cycles-Baked Self-Occlusion Atlas

- **Atlas layout**: All opaque structural meshes share a single non-overlapping packed `[0..1]` UV atlas generated via multi-object `Smart UV Project` (`66°` angle limit, `0.015` island margin, aspect-corrected, scaled to bounds).
- **Bake parameters**: Cycles `AO` bake (`64` samples, deterministic seed `0`, `6 px` margin) into one shared `512×512` `Non-Color` grayscale PNG (`occlusionTexture` with `texCoord: 1`, `strength: 0.78`).
- **Crevice distance & floor lift**: Ray distance is bounded to `min(0.055 m, max(dimensions_m) * 0.18)` and baked values are lifted with `ao = 0.25 + 0.75 * ao` so seams, bezels, feet, dials, and well rims gain crisp grounding without turning enclosed cavities or hinged lids black when opened.
- **Visibility and transmissive isolation**:
  - Transmissive meshes (`Transmission Weight > 0.01`) and readout meshes are excluded from AO baking and hidden during all Cycles AO passes so glass shields and vessels never cast opaque shadows onto pans or thermal blocks.
  - Visibility-toggled fixtures (`extras.opensdlModel.visibility`) are hidden while baking the permanent instrument assembly so removable vessels, tubes, and calibration weights never leave dark footprints when unloaded; their own opaque meshes are then baked in a non-clearing follow-up pass into their dedicated atlas islands.
- **Separate image channels**: Because micro-PBR maps are `128×128` (`TEXCOORD_0`) and the shared AO atlas is `512×512` (`TEXCOORD_1`), glTF export keeps `metallicRoughnessTexture` and `occlusionTexture` as separate deduplicated PNGs rather than merging mismatched UV domains into an oversized ORM map.

## 4. Validation Gates and Asset Budgets

### Structural & PBR Validation (`crates/opensdl-assets/src/glb.rs`)

`lab validate` (via `opensdl_assets::glb::validate`) rejects any `preview.glb` that violates the following checks:

1. **Container & portability**: Valid glTF 2.0 GLB (`<= 256 MiB` hard parser ceiling, `<= 16 MiB` JSON chunk), four-byte aligned chunks, at most one BIN-backed buffer with no external `uri`, embedded `image/png` or `image/jpeg` images via `bufferView`, dense component-aligned accessors with no `sparse` overrides, and an acyclic single-parent node tree.
2. **Extension consistency**: `extensionsUsed` and `extensionsRequired` entries are non-empty strings, and every entry in `extensionsRequired` MUST be listed in `extensionsUsed`.
3. **Core PBR scalar ranges**:
   - `pbrMetallicRoughness.metallicFactor`: finite in `[0.0, 1.0]`
   - `pbrMetallicRoughness.roughnessFactor`: finite in `[0.0, 1.0]`
   - `occlusionTexture.strength`: finite in `[0.0, 1.0]`
   - `normalTexture.scale`: finite
4. **Khronos PBR extension validation** (when present on a material):
   - `KHR_materials_clearcoat`: `clearcoatFactor` and `clearcoatRoughnessFactor` finite in `[0.0, 1.0]`; `clearcoatTexture`, `clearcoatRoughnessTexture`, and `clearcoatNormalTexture` (with finite `scale`) reference valid textures.
   - `KHR_materials_ior`: `ior` finite and `>= 1.0`.
   - `KHR_materials_transmission`: `transmissionFactor` finite in `[0.0, 1.0]`; `transmissionTexture` references a valid texture.
   - `KHR_materials_specular`: `specularFactor` finite in `[0.0, 1.0]`; `specularTexture` and `specularColorTexture` reference valid textures.
5. **Material-to-mesh UV contract**: Every texture reference (core or extension) validates a non-negative integer `texCoord` (default `0`) and any `extensions.KHR_texture_transform.texCoord` override. Every mesh primitive referencing that material MUST declare all required `TEXCOORD_<n>` vertex attributes.

### Authoring Pipeline Budgets (`tools/instrument-models/author.py`)

Every instrument built with pinned Blender `4.5.3` LTS MUST additionally satisfy:

- **Triangle budget**: `<= 40,000` triangles across all preview mesh primitives.
- **Binary size budget**: `<= 4 MiB` (`4,194,304` bytes) for the complete self-contained `preview.glb` (geometry + embedded micro-PBR PNGs + baked `512×512` AO PNG + `opensdlModel` graph).
- **Physical bounds**: Measured rest-pose AABB within `max(0.2 mm, 0.5% * declared_dimension)` on every axis.
- **Provenance & origin marks**: Complete SHA-256 input manifest in `provenance.json` and intact internal casting constellations verified by `tools/instrument-models/verify_origin.py` (UV generation and AO baking never mutate vertex `POSITION` data).
