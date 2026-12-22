# Authored populated laboratory kit

Original LiyanLabs geometry and surface maps, produced by the committed Python
builder. No downloaded material library, AI images or runtime Blender dependency.

## Reproduce

Use Blender 4.5.3 LTS build `67807e1800cc`, seed `20261002`, and an enumerated
OptiX device plus installed repository Node/frontend dependencies for canonical
manifest formatting. Verified here: NVIDIA GeForce RTX 5070. The official Windows ZIP
SHA-256 is `6b657c8bdd3a7b65b07b9e1ae17eb4be7dd4aa23121da7f3d3354fc2551330a7`.

```sh
blender --background --factory-startup --python-exit-code 1 --python scripts/ci/laboratory-assets/build.py
node --test scripts/ci/frontend-laboratory-asset.test.mjs
```

Actual device/build JSON, native scene and 1400 x 1000 overview/worktop Cycles
proofs are in ignored `.scratch/task-2-proof/`. `-- --reference-only` skips
production bakes/export. Hardware-dependent floating-point differences may
change hashes. Publication swaps a complete staged directory; pause readers
holding Windows directory handles before regeneration.

## Scene and materials

`plugins/opensdl/client/shared/core/laboratoryScene.json` owns the four island positions,
floor, room envelope and lighting. `scene.py` converts runtime `(x,y,z)` to
Blender `(x,-z,y)` once and follows `laboratorySceneFor`'s room-top, emitter,
nearest-worktop-target and window-ray formulas. Each island has separate top
and cabinet materials/atlases. All static geometry remains ray-visible while
each receiver bakes. Exported roots return to local coordinates, recording
actual default `bakePosition` and `bakeScale` extras.

The floor is continuous, with two walls, six fixtures, open ceiling perimeter
and narrow support rails, and a courtyard facade. These same architectural
objects are used for baking, environment capture and static Cycles proof and
ship in the GLB. No reference-only scenery or lights manufacture the proof.
Auxiliary supports, glassware, telemetry instruments and moving actors use
realtime illumination and are absent from the static bake/capture/proof.
The exterior uses realtime materials while staying ray-visible to the bake.

Worktops span 2.6 x 1.8 m, end at Y=0 and extend down 0.08 m. Cabinet bases
start at Y=0 and end at Y=0.86 m. Supports are 0.7 x 0.7 m. Instruments remain
within the 0.56 m slot. Walls use authored floor origins and 3.6 m height;
placement scales them to the derived room height. AGV body, deck and unit
columns remain separate. Every mesh has normals and UV0/UV1. Material-specific
microstructure distinguishes steel brushing, graphite, enamel, rubber and
flooring without a grain overlay. Screens have no fabricated measurements.

Embedded albedo maps are sRGB multiplied by linear glTF palette factors.
Roughness and normals are non-colour; normal-map strength remains 0.35.
Blender 4.5.3's bundled `io_scene_gltf2/blender/exp/material/search_node_tree.py`
extracts factors from `ShaderNodeMix` RGBA/MULTIPLY/Factor=1 A_Color/B_Color,
not the older MixRGB node. `pbr_metallic_roughness.py` exports the factors.
Actual tests decode PNGs and verify factors and resulting colours.

Glass has transmission, IOR 1.46 and volume thickness 0.002 m. It stays outside
opaque receiver joins and disables Cycles shadow-ray visibility, matching
Three's transmitting-material `castShadow=false` approximation. Visible
diffusers disable diffuse-ray visibility in Cycles: emission is camera and
reflection glow, not a second diffuse lamp. Glass and emission receive no map.

## Indirect and reflection ownership

Cycles DIFFUSE bakes use direct=false, indirect=true, color=false, UV1,
4096 samples and six-pixel padding. ZIP half-float EXRs store linear,
albedo-normalized outgoing indirect diffuse radiance. They contain no direct
pass, albedo or specular reflection. Render denoising does not denoise these
bakes. Actual grain checks use fully illuminated 5x5 neighborhoods above 0.2
linear radiance, with median residual below 4% and upper quartile below 10%.

Convert Lambert-equivalent outgoing radiance to Three irradiance with
`lightMapIntensity = pi * manifestMap.intensity`; the manifest factor is 1.
Pinned Blender source commit `67807e1800cc48cc7bff3c793525e1179a4d64ca`:
`intern/cycles/blender/session.cpp::bake_setup_pass`,
`scene/pass.cpp::Pass::get_info`, `kernel/film/read.h::film_get_pass_pixel_light_path`
and `kernel/closure/bsdf_diffuse.h` establish diffuse-colour division without
an additional pi multiplier. This is not full BSDF parity.

The glTF exporter `primitive_extract.py::__get_uvs_attribute` flips V; Three
0.184.0 `EXRLoader::parseScanline` reverses scanlines. External maps restore
Blender V once using repeat.y=-1 and offset.y=1 with flipY=false. The 1024 x 512
linear environment panorama keeps its original orientation. UV0 is restored
before export.

Three 0.184.0 `lights_fragment_maps` accumulates atlas and IBL;
`lights_fragment_end` passes IBL to `RE_IndirectSpecular_Physical`, which also
adds diffuse. The owned shader policy suppresses only that indirectDiffuse
accumulation under USE_LIGHTMAP. Direct lighting, specular radiance and metal
multiple scattering remain intact. Realtime materials retain full IBL.
Expanded/raised rooms remove atlases using disposable local material clones;
shared geometry/textures remain kit-owned. No second gamma/direct pass is added.

## Numerical lighting convention

The recipe names `three-linear-irradiance`, an explicit numerical shader
convention, not physical photometric equivalence. Three `WebGLLights.js`
multiplies colour by intensity; `lights_pars_begin` applies intensity/distance
squared and cosine smoothstep; `RE_Direct_Physical` adds receiver cosine.

Primary implementing source is [blender/blender at the pinned build](https://github.com/blender/blender/tree/67807e1800cc48cc7bff3c793525e1179a4d64ca):
`intern/cycles/blender/light.cpp:83-91` passes energy into strength;
`scene/light.cpp:198-204,1265-1281` normalizes spot strength by area and pi;
`kernel/light/spot.h:133-148` applies angular falloff and solid-angle sampling.
The point limit and finite sphere far field give energy/(4*pi*distance squared).
Set Blender spot energy to **4*pi*Three intensity**. At 180 this is numeric
2261.946710585; it is not a physical lamp-wattage claim. Radius 0.05 m is a
finite-source approximation of the runtime point spot.

To preserve Three's cosine envelope, use Blender spot_blend =
`(cos(halfAngle*(1-penumbra))-cos(halfAngle))/(1-cos(halfAngle))`.
Cycles Sun normalization uses the disk area (`scene/light.cpp:1283-1306`);
strength equals Three directional intensity without the spot's 4\*pi factor.
World radiance is black, with no independently authored ambient source.
Both references and runtime use recipe exposure, applying AgX/output once.

An actual OptiX white Lambert plane 3 m below the source was measured in
32-bit linear EXR. The original bridge gave 0.015915502; corrected intensity
180 gave 6.3662033 versus expected180/(9\*pi)=6.3661977, a 400x ratio. An
off-axis penumbra sample gave2.5068580 versus2.5068574. Sun strength3 gave
0.9549300 versus3/pi=0.95492966. Relative errors were below9e-7. These isolated
samples verify numerical conversion, not pixel equivalence between renderers.

The triangle budget counts four unique islands and racks, two supports, eight
maximum-detail instruments, one floor, six luminaires, walls, support rails,
exterior and AGV. The two unchanged official UR5e arms are excluded.
Production bytes include manifest.json. The closed file list hashes every
other file; bake metadata records recipe identity, actual pass flags and
light energies, and actual placement transforms.

## Manufacturer assets

Original UR5e geometry, rig, materials and BSD-3-Clause license stay unchanged.
Source commit `6662e15f32c23c12ece57d0050aee9a716e4fc41`; see
[provenance](../ur5e/SOURCE.md) and [license](../ur5e/LICENSE).
No manufacturer geometry is copied into the kit or frozen into the lightmaps.
