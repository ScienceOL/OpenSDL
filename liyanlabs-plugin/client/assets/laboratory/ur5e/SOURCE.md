# Universal Robots UR5e visual model

Source: [UniversalRobots/Universal_Robots_ROS2_Description](https://github.com/UniversalRobots/Universal_Robots_ROS2_Description/tree/6662e15f32c23c12ece57d0050aee9a716e4fc41), commit `6662e15f32c23c12ece57d0050aee9a716e4fc41`.

This package contains the UR5e visual model, converted from the seven official
`meshes/ur5e/visual/{base,shoulder,upperarm,forearm,wrist1,wrist2,wrist3}.dae`
files. It retains the upstream BSD-3-Clause license verbatim in `LICENSE`.
The pinned README licenses UR5e under BSD-3-Clause; the separate graphical
documentation terms for UR8LONG/UR15/UR18/UR20/UR30 do not cover these files.
The upstream LICENSE supplies no additional copyright heading. The DAE files
identify their author as “Blender User” and their authoring tool as Blender
2.78.0, commit `e92f2352830` (2017-02-24 14:33).

The robot macro credits the YAML configuration migration to Ludovic Delval,
and lists Denis Stogl, Lovro Ivanov, Felix Messmer, Kelsey Hawkins, Wim Meeussen,
Shaun Edwards, Nadia Hammoudeh Garcia, Dave Hershberger, G. vd. Hoorn, Philip
Long, Dave Coleman, Miguel Prada, Mathias Luedtke, Marcel Schnirring, Felix
von Drigalski, Felix Exner, Jimmy Da Silva, Ajit Krisshna N L, and Muhammad
Asif Rana as contributors to previous versions.

## Assembly trace

`urdf/ur.urdf.xacro` supplies UR5e configuration paths to `ur_robot` in
`urdf/ur_macro.xacro`. Its `read_model_data` call in `urdf/inc/ur_common.xacro`
reads the kinematics, limits and visual mappings. The macro applies each
kinematics origin before a local z-axis joint rotation, the base inertial
frame's z rotation of pi, and the visual `mesh_offset` origins. The converter
implements that source chain with separate fixed `*_origin` and movable joint
groups, then the source flange and tool0 transforms. The six movable names are
`shoulder_pan_joint`, `shoulder_lift_joint`, `elbow_joint`, `wrist_1_joint`,
`wrist_2_joint`, and `wrist_3_joint`.

URDF fixed-axis RPY uses `Rz(yaw) Ry(pitch) Rx(roll)`; the converter uses Three's
ZYX Euler order. Source DAE child matrices and meter units remain intact.
The Collada loader's automatic Z-up conversion is suppressed at parse time;
one root `Rx(-pi/2)` maps ROS Z-up into scene Y-up. No robot rescaling or
recentring is applied. Default kinematics describe a visualization, rather than
calibration of an individual physical robot.

## Materials and storage optimization

The original `URBlue`, `JointGrey`, `LinkGrey` silver, and `Black` colors are
retained, including their sRGB-to-linear encoding. Phong diffuse, emissive,
opacity and side settings map to glTF PBR; specular colors use
`KHR_materials_specular`, and shininess maps to `sqrt(2/(shininess+2))` roughness.
The source material definitions agree across all seven meshes. Source line
primitives remain present with their original line materials.

All 121,789 source triangles remain. For each triangle, authored corner normals
are omitted only when they agree with its geometric face normal within a
Euclidean distance of 0.0005 (at most approximately 0.029 degrees). glTF's
absent NORMAL selects derivative flat shading. Exceptional triangles retain
their complete authored normals in separate child meshes with the same
material and inherited source transform. Positions are indexed with a weld
tolerance of 0.000001 source coordinate units; no decimation or position
quantization is performed. This reduces the original 9,486,000-byte indexed
representation to the checked-in 1,748,184-byte GLB, with 47 triangle meshes
and four source line primitives. Two arms render 243,578 triangles. The
manifest records exact output metrics and the authored-normal triangle count.

## Reproduction

From the repository root after installing the existing frontend dependencies:

```sh
node scripts/ci/frontend-ur5e-asset.mjs
node --test scripts/ci/frontend-ur5e-asset.test.mjs
```

`sources.json` pins every input URL and SHA-256. `manifest.json` records those
inputs, command, optimization criteria, output hash and actual metrics. The
builder downloads into the ignored `.cache/ur5e/sources` cache, validates every
hash, holds a per-entry lock, stages complete entries and publishes by rename.
Warm conversion validates cached bytes without downloading. `HTTPS_PROXY` may
be scoped to this build process where routing requires it. Conversion is a
development operation; the application serves this checked-in GLB locally and
never downloads manufacturer sources at runtime.
