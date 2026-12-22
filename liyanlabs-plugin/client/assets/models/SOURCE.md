# OpenSDL 3D topology preview thumbnails

Each transparent 384×384 `.png` file in this directory is pre-rendered at 2×
supersampling (768×768 downsampled to 384×384) inside the OpenSDL PBR studio
using `AgXToneMapping` and a baked softbox PMREM environment.

## Device models (9)

- `elite-es66-robot.png` (`opensdl/elite-es66-robot@1.0.0`) <- official Elite
  Robots EC66 CAD URDF+STL asset (`client/assets/laboratory/ec66/ec66.glb`,
  derived from `Elite-Robots/ROS` commit
  `8387ad5269152b749d18005136576141aa96dfb9`, see
  `client/assets/laboratory/ec66/SOURCE.md`) rigged with the procedural gripper
  from `client/web/simulation/ec66Rig.ts`.
- `prcxi-sc9300-workstation.png` (`opensdl/prcxi-sc9300-workstation@1.0.0`) <-
  open-bench PRCXI SC9300 PBR assembly in
  `client/web/simulation/models/prcxiSc9300.ts`.
- `thermal-cycler.png` (`opensdl/thermal-cycler@1.0.0`, `1.1.0`) <- JLM QX96M
  qPCR PBR assembly in `client/web/simulation/models/jlmQpcr.ts`.
- `onvif-ptz-camera.png` (`opensdl/onvif-ptz-camera@1.0.0`) <- ONVIF PTZ camera
  PBR assembly in `client/web/simulation/models/onvifPtzCamera.ts`.
- `orbbec-gemini-335.png` (`opensdl/orbbec-gemini-335@1.0.0`) <- Orbbec Gemini
  335 PBR assembly in `client/web/simulation/models/orbbecGemini335.ts`.
- `xyz-linear-stage.png` (`opensdl/xyz-linear-stage@1.0.0`) <- Laiyu XYZ linear
  stage PBR assembly in `client/web/simulation/models/laiyuXyzPipette.ts`.
- `pipette.png` (`opensdl/pipette@1.0.2`, `1.1.0`) <- OpenSDL Hub PBR Asset
  Standard v2 (`1.1.0`) `preview.glb` (`OpenSDL/assets/instruments/pipette/package/preview.glb`).
- `syringe-pump.png` (`opensdl/syringe-pump@1.0.2`, `1.1.0`) <- OpenSDL Hub PBR
  Asset Standard v2 (`1.1.0`) `preview.glb`
  (`OpenSDL/assets/instruments/syringe-pump/package/preview.glb`).
- `heated-stirrer.png` (`opensdl/heated-stirrer@1.0.2`, `1.1.0`) <- OpenSDL Hub
  PBR Asset Standard v2 (`1.1.0`) `preview.glb`
  (`OpenSDL/assets/instruments/heated-stirrer/package/preview.glb`).

## Compute worker host models (4)

Four original OpenSDL procedural 3D computer workstation host previews,
differentiated by operating system:

- `worker-host-ubuntu.png`
- `worker-host-windows.png`
- `worker-host-macos.png`
- `worker-host-linux.png`

## Control plane host model (1)

One original OpenSDL procedural 3D dedicated control plane edge server preview:

- `control-plane-server.png`

## Licensing

All OpenSDL procedural device models, simulation assemblies, worker host
previews, and the control plane host preview are original OpenSDL / LiyanLabs
visual assets licensed under CC BY-NC 4.0 with attribution to OpenSDL /
LiyanLabs (see `LICENSE`).
`elite-es66-robot.png` renders `client/assets/laboratory/ec66/ec66.glb`
converted from the official `Elite-Robots/ROS` EC66 CAD URDF and STL meshes
(see `client/assets/laboratory/ec66/SOURCE.md`) with the OpenSDL procedural
gripper.
