# Elite Robots EC66 visual model

Source: [Elite-Robots/ROS](https://github.com/Elite-Robots/ROS/tree/8387ad5269152b749d18005136576141aa96dfb9), branch `master`, commit `8387ad5269152b749d18005136576141aa96dfb9`.

This directory contains `ec66.glb`, an articulated 6-axis glTF 2.0 binary asset converted from the official Elite Robots EC66 URDF (`ec66_description.urdf`) and seven binary STL link meshes (`base_link.STL`, `link1.STL`, `link2.STL`, `link3.STL`, `link4.STL`, `link5.STL`, `link6.STL`, 125,508 raw triangles in meters, URDF Z-up).

## Assembly trace

One root node `ec66_zup_root` applies `Rx(-pi/2)` (`[-sqrt(1/2), 0, 0, sqrt(1/2)]`) to convert ROS Z-up into Three.js Y-up so `base_link` rests flush on `Y = 0`. Each revolute joint separates its fixed URDF offset and RPY (`jointN_origin`) from its zero-initialized dynamic rotation node (`jointN`):

- `joint1`: `base_link` to `link1`, xyz `(0, 0, 0.096)`, rpy `(0, 0, 0)`, axis `(0, 0, 1)`
- `joint2`: `link1` to `link2`, xyz `(0, 0.122, 0)`, rpy `(0, pi/2, 0)`, axis `(0, 1, 0)`
- `joint3`: `link2` to `link3`, xyz `(0, -0.122, 0.418)`, rpy `(0, 0, 0)`, axis `(0, 1, 0)`
- `joint4`: `link3` to `link4`, xyz `(0, 0, 0.398)`, rpy `(0, pi/2, 0)`, axis `(0, 1, 0)`
- `joint5`: `link4` to `link5`, xyz `(0, 0.122, 0)`, rpy `(0, 0, 0)`, axis `(0, 0, 1)`
- `joint6`: `link5` to `link6`, xyz `(0, 0, 0.098)`, rpy `(0, 0, 0)`, axis `(0, -1, 0)`
- `tool0`: fixed on `link6`, xyz `(0, -0.089, -0.00047661)`, rpy `(-pi/2, 0, pi)`

No rescaling or recentering is applied; meter units and URDF kinematics remain intact.

## Geometry, UVs, and materials

- Seven zero-area degenerate triangles from the source STLs are dropped, leaving 125,501 rendered triangles across 17 mesh primitives.
- Vertices are welded at `1e-6 m` spatial quantization and split across creases of `>= 40 deg` using corner-angle-weighted smooth normals so cylindrical motor barrels and castings shade smoothly while machined end-caps and flange chamfers remain crisp.
- Tri-planar meter-scaled `TEXCOORD_0` UVs (`2.0` UV units per meter) are emitted on every primitive with continuous smooth normals across projection boundaries so runtime micro-PBR maps sample evenly without stretching.
- Exact rigid-body CAD sub-shells verified to `<= 2e-8 m` are instanced via glTF mesh reuse (the shoulder/base joint cover cap across `link1`/`link2`, and the identical wrist module across `link3`/`link4`/`link5`), reducing stored geometry to 8 unique meshes (`57,249` vertices, `75,761` triangles; `2,353,112` bytes including embedded PBR PNG textures) without decimation.
- Four deterministic 128×128 seamless RGB PNG micro-PBR textures (`image/png`, `REPEAT` wrapping, `LINEAR_MIPMAP_LINEAR` minFilter, `LINEAR` magFilter) are embedded directly in the GLB BIN chunk using the repository's deterministic `hashGrid2D` / `smoothTileableNoise` tileable noise generators:
  - `powder_coat_mr` (seeds `712`/`730`/`754`/`790`, periods `8`/`24`/`56`): `R = 255`, `G = 210..255` orange-peel roughness modulation, `B = 255`.
  - `powder_coat_normal`: tangent-space normal map derived from the normalized powder-coat height field (`strength = 0.6`).
  - `brushed_metal_mr` (seeds `836`/`870`/`894`/`932`, periods `48`/`2×48`/`4×64`): `R = 255`, `G = 195..255` horizontal anisotropic roughness modulation, `B = 255`.
  - `brushed_metal_normal`: anisotropic brushed tangent-space normal map derived from the normalized brushed height field (`strength = 0.75`).
- Declares `"extensionsUsed": ["KHR_materials_clearcoat", "KHR_materials_ior"]` (without `extensionsRequired`, preserving fallback glTF 2.0 viewer compatibility).
- Five linear-calibrated native glTF 2.0 PBR materials are assigned cleanly by CAD connected component:
  - `ec66_shell_white` (`#eef1f6`): `metallicFactor = 0.04`, `roughnessFactor = 0.34`, `powder_coat_mr`, `powder_coat_normal` (`scale = 0.22`), `KHR_materials_clearcoat` (`clearcoatFactor = 0.38`, `clearcoatRoughnessFactor = 0.16`), `KHR_materials_ior` (`ior = 1.52`).
  - `ec66_brand_blue` (`#1565d8`): `metallicFactor = 0.28`, `roughnessFactor = 0.28`, `powder_coat_mr`, `powder_coat_normal` (`scale = 0.18`), `KHR_materials_clearcoat` (`clearcoatFactor = 0.42`, `clearcoatRoughnessFactor = 0.14`), `KHR_materials_ior` (`ior = 1.52`).
  - `ec66_joint_cap` (`#1f242c`): `metallicFactor = 0.38`, `roughnessFactor = 0.36`, `powder_coat_mr`, `powder_coat_normal` (`scale = 0.22`), `KHR_materials_clearcoat` (`clearcoatFactor = 0.16`, `clearcoatRoughnessFactor = 0.28`).
  - `ec66_base_anodized` (`#232830`): `metallicFactor = 0.72`, `roughnessFactor = 0.36`, `brushed_metal_mr`, `brushed_metal_normal` (`scale = 0.25`).
  - `ec66_flange_metal` (`#343c48`): `metallicFactor = 0.82`, `roughnessFactor = 0.26`, `brushed_metal_mr`, `brushed_metal_normal` (`scale = 0.25`).

## Checksums (SHA-256)

- `ec66_description.urdf`: `f894f19e3ca8217b542b82a0469f257733be81ce6ac5ce12df7db463ef2f56ec`
- `base_link.STL`: `61fcad61f58200fa35736e9df442c3bec76c9565451dfbb090c721b0a07aacca`
- `link1.STL`: `2f981a971b80d9f5f7d794059b31a0c1ade747119e553019f2807a606748b447`
- `link2.STL`: `05f68c43341b16ca295167d37c84ab10361f9018af1b9c462e8a9f23a95835e7`
- `link3.STL`: `6c1b5906a7d96c45543cf588f8a2dbda0402c6acbf663565e8f812759c3a3d0d`
- `link4.STL`: `ce9667629f7f591e3b85baf1b9626f9f03a8fb68c9edece328f505bc0927bc94`
- `link5.STL`: `f9d1170b2683012b10056cd648ba03ed8c679e17f39adba0ae0968a0221d3a8f`
- `link6.STL`: `ddc6b367f1c888a8f6fd7a784e2d836645c23ef9ef83e62055b0cd769c7a1712`
- `ec66.glb`: `03093956c56422da3eeec7652e40f9822b36a9459d2ec040571e4691604b8774`
