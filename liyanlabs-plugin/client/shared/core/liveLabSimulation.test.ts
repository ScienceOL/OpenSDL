import { describe, expect, it } from "vitest";
import type { OsdlDevice } from "../contract";
import { starterRoom, type RoomLayout } from "./environmentAsset";
import {
  buildLiveLabTwinEntities,
  isValidPoseOverride,
  resolveHardwareModelId,
} from "./liveLabSimulation";
import { extractScopePrefix, extractWorkerId } from "./laboratoryDevices";

const STUDIO_516_LAYOUT: RoomLayout = {
  benches: [
    {
      id: "studio-516-bench",
      center: [0, 0.86, -0.75],
      size: [5.55, 1.5],
      surfaceY: 0.86,
    },
  ],
  floorY: 0,
  bounds: {
    min: [-3.4, 0, -2.2],
    max: [3.4, 3.0, 2.0],
  },
  exposureStops: 0,
  environmentBufferView: 0,
};

function makeDevice(
  overrides: Partial<OsdlDevice> &
    Pick<OsdlDevice, "device_id" | "device_type">,
): OsdlDevice {
  return {
    description: overrides.device_id,
    online: true,
    actions: [],
    last_status: null,
    ...overrides,
  };
}

function makeGammaClusterInventory(): OsdlDevice[] {
  return [
    makeDevice({
      device_id: "gamma:cam131",
      device_type: "onvif_camera_ptz",
      role: "camera",
      description: "Bench PTZ 131",
      last_status: {
        device_id: "gamma:cam131",
        timestamp: 100,
        properties: { pan_deg: -15, tilt_deg: -22, status: "Streaming" },
      },
    }),
    makeDevice({
      device_id: "gamma:elite-es66",
      device_type: "elite.es66",
      description: "Elite ES66 Collaborative Robot",
      last_status: {
        device_id: "gamma:elite-es66",
        timestamp: 100,
        properties: {
          running: true,
          joints: [0, -45, 90, -90, 0, 30],
          jaw_gap_mm: 25,
        },
      },
    }),
    makeDevice({
      device_id: "gamma:jlm-qpcr",
      device_type: "jialeme.qpcr",
      description: "JLM QX96M qPCR",
      last_status: {
        device_id: "gamma:jlm-qpcr",
        timestamp: 100,
        properties: {
          block_temperature: 62.5,
          target_temperature: 95,
          drawer_open: 0.75,
          status: "Heating",
        },
      },
    }),
    makeDevice({
      device_id: "gamma:sc9300",
      device_type: "prcxi.sc9300",
      description: "PRCXI SC9300 Workstation",
      last_status: {
        device_id: "gamma:sc9300",
        timestamp: 100,
        properties: {
          axis_mm: { x: 180, y: 95, z: 42 },
          status: "Idle",
        },
      },
    }),
    makeDevice({
      device_id: "gamma:espnow:A4F00FD8555C:axis-x",
      device_type: "stepper_motor.laiyu_xyz.X",
      description: "LaiYu X Axis",
      last_status: {
        device_id: "gamma:espnow:A4F00FD8555C:axis-x",
        timestamp: 100,
        properties: { position_mm: 140, status: "Idle" },
      },
    }),
    makeDevice({
      device_id: "gamma:espnow:A4F00FD8555C:axis-y",
      device_type: "stepper_motor.laiyu_xyz.Y",
      description: "LaiYu Y Axis",
      last_status: {
        device_id: "gamma:espnow:A4F00FD8555C:axis-y",
        timestamp: 100,
        properties: { position_mm: 88, status: "Idle" },
      },
    }),
    makeDevice({
      device_id: "gamma:espnow:A4F00FD8555C:axis-z",
      device_type: "stepper_motor.laiyu_xyz.Z",
      description: "LaiYu Z Axis",
      last_status: {
        device_id: "gamma:espnow:A4F00FD8555C:axis-z",
        timestamp: 100,
        properties: { position_mm: 36, running: true, status: "Moving" },
      },
    }),
    makeDevice({
      device_id: "gamma:espnow:A4F00FD8555C:pipette",
      device_type: "pipette.sopa.YYQ",
      description: "SOPA Pneumatic Pipette",
      last_status: {
        device_id: "gamma:espnow:A4F00FD8555C:pipette",
        timestamp: 100,
        properties: { volume_ul: 320, status: "Aspirating" },
      },
    }),
    makeDevice({
      device_id: "gamma:gemini-335",
      device_type: "v4l2.depth_camera",
      role: "camera",
      description: "Orbbec Gemini 335",
      last_status: {
        device_id: "gamma:gemini-335",
        timestamp: 100,
        properties: { status: "Ready" },
      },
    }),
    makeDevice({
      device_id: "gamma:cam53",
      device_type: "onvif_camera_ptz",
      role: "camera",
      description: "Bench PTZ 53",
      last_status: null,
    }),
    makeDevice({
      device_id: "gamma:cam10",
      device_type: "onvif_camera_ptz",
      role: "camera",
      description: "Bench PTZ 10",
      last_status: {
        device_id: "gamma:cam10",
        timestamp: 100,
        properties: { pan: 20, tilt: -12 },
      },
    }),
  ];
}

describe("liveLabSimulation", () => {
  it("resolves canonical Lab 516 device types and model asset names", () => {
    expect(resolveHardwareModelId("elite.es66")).toBe("elite-es66-robot");
    expect(resolveHardwareModelId("elite.ec66")).toBe("elite-es66-robot");
    expect(resolveHardwareModelId("elite-ec66")).toBe("elite-es66-robot");
    expect(resolveHardwareModelId("elite_ec66")).toBe("elite-es66-robot");
    expect(resolveHardwareModelId("EC66")).toBe("elite-es66-robot");
    expect(resolveHardwareModelId("custom.arm", "elite-ec66")).toBe(
      "elite-es66-robot",
    );
    expect(resolveHardwareModelId("custom.arm", "ec66")).toBe(
      "elite-es66-robot",
    );
    expect(resolveHardwareModelId("jialeme.qpcr")).toBe("jlm-qpcr");
    expect(resolveHardwareModelId("prcxi.sc9300")).toBe(
      "prcxi-sc9300-workstation",
    );
    expect(resolveHardwareModelId("stepper_motor.laiyu_xyz.X")).toBe(
      "laiyu-xyz-pipette",
    );
    expect(resolveHardwareModelId("pipette.sopa.YYQ")).toBe(
      "laiyu-xyz-pipette",
    );
    expect(resolveHardwareModelId("onvif_camera_ptz")).toBe("onvif-ptz-camera");
    expect(resolveHardwareModelId("v4l2.depth_camera")).toBe(
      "orbbec-gemini-335",
    );
    expect(resolveHardwareModelId("custom.unknown", "thermal-cycler")).toBe(
      "jlm-qpcr",
    );
    expect(resolveHardwareModelId("custom.spectrometer")).toBe(
      "generic-instrument",
    );
  });

  it("fuses the 11-device gamma-dev-cluster into 8 collision-free Lab 516 assemblies", () => {
    const entities = buildLiveLabTwinEntities(
      makeGammaClusterInventory(),
      STUDIO_516_LAYOUT,
    );

    expect(entities).toHaveLength(8);
    for (const entity of entities) {
      expect(entity.source).toBe("live-twin");
      expect(entity.workerId).toBe("gamma");
    }

    const laiyu = entities.find(
      (entity) => entity.hardwareModelId === "laiyu-xyz-pipette",
    );
    expect(laiyu).toBeDefined();
    expect(laiyu?.liveDeviceIds).toEqual([
      "gamma:espnow:A4F00FD8555C:axis-x",
      "gamma:espnow:A4F00FD8555C:axis-y",
      "gamma:espnow:A4F00FD8555C:axis-z",
      "gamma:espnow:A4F00FD8555C:pipette",
    ]);
    expect(laiyu?.telemetry.axisMm).toEqual({ x: 140, y: 88, z: 36 });
    expect(laiyu?.telemetry.pipetteVolumeUl).toBe(320);
    expect(laiyu?.telemetry.running).toBe(true);
    expect(laiyu?.position).toEqual([0.86, 0.86, -0.32]);

    const es66 = entities.find(
      (entity) => entity.hardwareModelId === "elite-es66-robot",
    );
    expect(es66?.position[0]).toBeCloseTo(1.675, 5);
    expect(es66?.position[1]).toBeCloseTo(0.874, 5);
    expect(es66?.position[2]).toBeCloseTo(-0.33, 5);
    expect(es66?.telemetry.jointsRad?.[1]).toBeCloseTo(-Math.PI / 4, 5);
    expect(es66?.telemetry.jointsRad?.[2]).toBeCloseTo(Math.PI / 2, 5);
    expect(es66?.telemetry.gripperRatio).toBeCloseTo(0.5, 5);
    expect(es66?.hubModelHint).toEqual({
      namespace: "opensdl",
      name: "elite-es66-robot",
      version: "1.0.0",
    });

    const qpcr = entities.find(
      (entity) => entity.hardwareModelId === "jlm-qpcr",
    );
    expect(qpcr?.position).toEqual([2.46, 0.86, -0.34]);
    expect(qpcr?.telemetry.temperatureC).toBe(62.5);
    expect(qpcr?.telemetry.drawerOpen).toBe(0.75);
    expect(qpcr?.temperature).toBe(62.5);
    expect(qpcr?.targetTemperature).toBe(95);

    const sc9300 = entities.find(
      (entity) => entity.hardwareModelId === "prcxi-sc9300-workstation",
    );
    expect(sc9300?.position).toEqual([0.06, 0.86, -0.36]);
    expect(sc9300?.telemetry.axisMm).toEqual({ x: 180, y: 95, z: 42 });

    const gemini = entities.find(
      (entity) => entity.hardwareModelId === "orbbec-gemini-335",
    );
    expect(gemini?.position).toEqual([1.04, 0.86, -1.06]);

    const ptzCameras = entities.filter(
      (entity) => entity.hardwareModelId === "onvif-ptz-camera",
    );
    expect(ptzCameras.map((camera) => camera.id)).toEqual([
      "gamma:cam10",
      "gamma:cam53",
      "gamma:cam131",
    ]);
    expect(ptzCameras.map((camera) => camera.position)).toEqual([
      [-1.65, 0.86, -1.16],
      [-0.35, 0.86, -1.16],
      [2.05, 0.86, -1.16],
    ]);
    expect(ptzCameras[0].telemetry.panDeg).toBe(20);
    expect(ptzCameras[0].telemetry.tiltDeg).toBe(-12);

    for (let leftIndex = 0; leftIndex < entities.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < entities.length;
        rightIndex += 1
      ) {
        const distance = Math.hypot(
          entities[leftIndex].position[0] - entities[rightIndex].position[0],
          entities[leftIndex].position[2] - entities[rightIndex].position[2],
        );
        expect(distance).toBeGreaterThanOrEqual(0.55);
      }
    }
  });

  it("keeps distinct ESP-NOW LaiYu buses separated into individual fused stations", () => {
    const devices = [
      makeDevice({
        device_id: "gamma:espnow:A4F00FD8555C:axis-x",
        device_type: "stepper_motor.laiyu_xyz.X",
      }),
      makeDevice({
        device_id: "gamma:espnow:A4F00FD8555C:pipette",
        device_type: "pipette.sopa.YYQ",
      }),
      makeDevice({
        device_id: "gamma:espnow:B1C2D3E4F500:axis-x",
        device_type: "stepper_motor.laiyu_xyz.X",
      }),
      makeDevice({
        device_id: "gamma:espnow:B1C2D3E4F500:pipette",
        device_type: "pipette.sopa.YYQ",
      }),
    ];

    const entities = buildLiveLabTwinEntities(devices, STUDIO_516_LAYOUT);
    expect(entities).toHaveLength(2);
    expect(entities[0].liveDeviceIds).toHaveLength(2);
    expect(entities[1].liveDeviceIds).toHaveLength(2);
    const distance = Math.hypot(
      entities[0].position[0] - entities[1].position[0],
      entities[0].position[2] - entities[1].position[2],
    );
    expect(distance).toBeGreaterThanOrEqual(0.55);
  });

  it("applies custom pose overrides and ignores non-finite overrides", () => {
    const inventory = makeGammaClusterInventory();
    const entities = buildLiveLabTwinEntities(inventory, STUDIO_516_LAYOUT, {
      "gamma:jlm-qpcr": {
        position: [2.1, 0.86, -0.5],
        rotation: [0, Math.PI / 4, 0],
      },
      "gamma:espnow:A4F00FD8555C:axis-x": {
        position: [0.5, 0.86, -0.4],
        rotation: [0, -Math.PI / 6, 0],
      },
      "gamma:sc9300": {
        position: [Number.NaN, 0.86, -0.36],
        rotation: [0, 0, 0],
      },
    });

    const qpcr = entities.find((entity) => entity.id === "gamma:jlm-qpcr");
    expect(qpcr?.position).toEqual([2.1, 0.86, -0.5]);
    expect(qpcr?.rotation).toEqual([0, Math.PI / 4, 0]);

    const laiyu = entities.find(
      (entity) => entity.hardwareModelId === "laiyu-xyz-pipette",
    );
    expect(laiyu?.position).toEqual([0.5, 0.86, -0.4]);
    expect(laiyu?.rotation).toEqual([0, -Math.PI / 6, 0]);

    const sc9300 = entities.find((entity) => entity.id === "gamma:sc9300");
    expect(sc9300?.position).toEqual([0.06, 0.86, -0.36]);
  });

  it("auto-places unknown extra instruments with >= 0.55m clearance and preserves model_asset hints", () => {
    const devices = [
      ...makeGammaClusterInventory(),
      makeDevice({
        device_id: "gamma:spectrometer-1",
        device_type: "ocean.spectrometer",
        description: "UV-Vis Spectrometer",
        last_status: {
          device_id: "gamma:spectrometer-1",
          timestamp: 200,
          properties: {
            model_asset: {
              namespace: "lab516",
              name: "uv-vis-spectrometer",
              version: "2.1.0",
              format: "glb",
            },
          },
        },
      }),
      makeDevice({
        device_id: "gamma:centrifuge-2",
        device_type: "eppendorf.centrifuge",
        description: "Benchtop Centrifuge",
      }),
    ];

    const entities = buildLiveLabTwinEntities(devices, STUDIO_516_LAYOUT);
    expect(entities).toHaveLength(10);

    const spectrometer = entities.find(
      (entity) => entity.id === "gamma:spectrometer-1",
    );
    expect(spectrometer?.hardwareModelId).toBe("generic-instrument");
    expect(spectrometer?.hubModelHint).toEqual({
      namespace: "lab516",
      name: "uv-vis-spectrometer",
      version: "2.1.0",
    });

    for (let leftIndex = 0; leftIndex < entities.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < entities.length;
        rightIndex += 1
      ) {
        const distance = Math.hypot(
          entities[leftIndex].position[0] - entities[rightIndex].position[0],
          entities[leftIndex].position[2] - entities[rightIndex].position[2],
        );
        expect(distance).toBeGreaterThanOrEqual(0.55);
      }
    }
  });

  it("gracefully scales Lab 516 devices onto smaller RoomLayout benches such as starter-bench", () => {
    const entities = buildLiveLabTwinEntities(
      makeGammaClusterInventory(),
      starterRoom.layout,
    );
    const starterBench = starterRoom.layout.benches[0];
    const halfWidth = starterBench.size[0] / 2;
    const halfDepth = starterBench.size[1] / 2;

    expect(entities).toHaveLength(8);
    for (const entity of entities) {
      expect(entity.position[1]).toBeCloseTo(starterBench.surfaceY, 5);
      expect(
        Math.abs(entity.position[0] - starterBench.center[0]),
      ).toBeLessThanOrEqual(halfWidth);
      expect(
        Math.abs(entity.position[2] - starterBench.center[2]),
      ).toBeLessThanOrEqual(halfDepth);
    }
  });

  it("parses diverse telemetry formats and partial fused online status cleanly", () => {
    const devices: OsdlDevice[] = [
      makeDevice({
        device_id: "gamma:es66-rad",
        device_type: "elite.es66",
        last_status: {
          device_id: "gamma:es66-rad",
          timestamp: 1,
          properties: {
            q: [0.1, -0.5, 1.2, -1.1, 0.2, 0],
            gripper_position: 750,
          },
        },
      }),
      makeDevice({
        device_id: "gamma:qpcr-bool",
        device_type: "jialeme.qpcr",
        last_status: {
          device_id: "gamma:qpcr-bool",
          timestamp: 1,
          properties: {
            drawer_open: "open",
            temperature_c: 94.5,
          },
        },
      }),
      makeDevice({
        device_id: "gamma:ptz-rad",
        device_type: "onvif_camera_ptz",
        last_status: {
          device_id: "gamma:ptz-rad",
          timestamp: 1,
          properties: {
            pan_rad: Math.PI / 2,
            tilt_rad: -Math.PI / 6,
          },
        },
      }),
      makeDevice({
        device_id: "gamma:espnow:CAFEBABE0001:axis-x",
        device_type: "stepper_motor.laiyu_xyz.X",
        online: true,
        last_status: {
          device_id: "gamma:espnow:CAFEBABE0001:axis-x",
          timestamp: 1,
          properties: { position: 20000, steps_per_mm: 200 },
        },
      }),
      makeDevice({
        device_id: "gamma:espnow:CAFEBABE0001:axis-y",
        device_type: "stepper_motor.laiyu_xyz.Y",
        online: false,
        last_status: null,
      }),
      makeDevice({
        device_id: "gamma:espnow:CAFEBABE0001:pipette",
        device_type: "pipette.sopa.YYQ",
        online: true,
        last_status: {
          device_id: "gamma:espnow:CAFEBABE0001:pipette",
          timestamp: 1,
          properties: { volume: 0.45, unit: "mL" },
        },
      }),
    ];

    const entities = buildLiveLabTwinEntities(devices);
    expect(entities).toHaveLength(4);

    const es66 = entities.find((entity) => entity.id === "gamma:es66-rad");
    expect(es66?.telemetry.jointsRad).toEqual([0.1, -0.5, 1.2, -1.1, 0.2, 0]);
    expect(es66?.telemetry.gripperRatio).toBeCloseTo(0.75, 5);
    expect(es66?.position[1]).toBeCloseTo(0.874, 5);

    const qpcr = entities.find((entity) => entity.id === "gamma:qpcr-bool");
    expect(qpcr?.telemetry.drawerOpen).toBe(1);
    expect(qpcr?.telemetry.temperatureC).toBe(94.5);

    const ptz = entities.find((entity) => entity.id === "gamma:ptz-rad");
    expect(ptz?.telemetry.panDeg).toBeCloseTo(90, 5);
    expect(ptz?.telemetry.tiltDeg).toBeCloseTo(-30, 5);

    const laiyu = entities.find(
      (entity) => entity.hardwareModelId === "laiyu-xyz-pipette",
    );
    expect(laiyu?.telemetry.online).toBe(true);
    expect(laiyu?.telemetry.statusText).toBe("2/3 online");
    expect(laiyu?.telemetry.axisMm).toEqual({ x: 100 });
    expect(laiyu?.telemetry.pipetteVolumeUl).toBeCloseTo(450, 5);
  });

  it("preserves authentic Lab 516 positions on dual-strip front/rear Studio 516 RoomLayout", () => {
    const dualStripStudio516: RoomLayout = {
      benches: [
        {
          id: "front",
          center: [0, 0.86, -0.36],
          size: [5.35, 0.72],
          surfaceY: 0.86,
        },
        {
          id: "rear",
          center: [0, 0.86, -1.12],
          size: [5.35, 0.68],
          surfaceY: 0.86,
        },
      ],
      floorY: 0,
      bounds: { min: [-3.1, 0, -1.9], max: [3.1, 2.2, 0.8] },
      exposureStops: 0,
      environmentBufferView: -1,
    };

    const entities = buildLiveLabTwinEntities(
      makeGammaClusterInventory(),
      dualStripStudio516,
    );
    expect(entities).toHaveLength(8);
    const es66 = entities.find(
      (entity) => entity.hardwareModelId === "elite-es66-robot",
    );
    const qpcr = entities.find(
      (entity) => entity.hardwareModelId === "jlm-qpcr",
    );
    const gemini = entities.find(
      (entity) => entity.hardwareModelId === "orbbec-gemini-335",
    );
    expect(es66?.position).toEqual([1.675, 0.874, -0.33]);
    expect(qpcr?.position).toEqual([2.46, 0.86, -0.34]);
    expect(gemini?.position).toEqual([1.04, 0.86, -1.06]);
  });

  it("shares espnow transport filtering, scope prefix extraction, and pose validation", () => {
    const scoped = `${"a".repeat(32)}~gamma:elite-es66`;
    expect(extractScopePrefix(scoped)).toBe(`${"a".repeat(32)}~`);
    expect(extractWorkerId(scoped, new Set([scoped]))).toBe("gamma");
    expect(
      extractWorkerId("espnow:A4F00FD8555C:axis-x", new Set()),
    ).toBeUndefined();
    expect(
      isValidPoseOverride({ position: [1, 2, 3], rotation: [0, 1, 0] }),
    ).toBe(true);
    expect(
      isValidPoseOverride({
        position: [1, Number.NaN, 3],
        rotation: [0, 0, 0],
      }),
    ).toBe(false);
    expect(isValidPoseOverride(null)).toBe(false);
  });

  it("resolves Elite EC66 devices to elite-es66-robot and mounts them on the Lab 516 breadboard", () => {
    const devices: OsdlDevice[] = [
      makeDevice({
        device_id: "gamma:elite-ec66",
        device_type: "elite-ec66",
        description: "Elite EC66 Collaborative Robot",
        last_status: {
          device_id: "gamma:elite-ec66",
          timestamp: 120,
          properties: {
            running: false,
            joints_deg: [-112, -126, 114, -78, 90, 0],
            gripper_width_mm: 30,
          },
        },
      }),
    ];

    const entities = buildLiveLabTwinEntities(devices, STUDIO_516_LAYOUT);
    expect(entities).toHaveLength(1);
    const ec66Entity = entities[0];
    expect(ec66Entity.hardwareModelId).toBe("elite-es66-robot");
    expect(ec66Entity.position[0]).toBeCloseTo(1.675, 5);
    expect(ec66Entity.position[1]).toBeCloseTo(0.874, 5);
    expect(ec66Entity.position[2]).toBeCloseTo(-0.33, 5);
    expect(ec66Entity.telemetry.gripperRatio).toBeCloseTo(0.6, 5);
  });

  it("places all four ONVIF PTZ cameras onto collision-free canonical rear slots for a 12-device Lab 516 cluster", () => {
    const twelveDeviceInventory: OsdlDevice[] = [
      ...makeGammaClusterInventory(),
      makeDevice({
        device_id: "gamma:cam11",
        device_type: "onvif_camera_ptz",
        role: "camera",
        description: "Bench PTZ 11",
        last_status: null,
      }),
    ];
    const entities = buildLiveLabTwinEntities(
      twelveDeviceInventory,
      STUDIO_516_LAYOUT,
    );
    expect(entities).toHaveLength(9);
    const ptzCameras = entities.filter(
      (entity) => entity.hardwareModelId === "onvif-ptz-camera",
    );
    expect(ptzCameras.map((camera) => camera.id)).toEqual([
      "gamma:cam10",
      "gamma:cam11",
      "gamma:cam53",
      "gamma:cam131",
    ]);
    expect(ptzCameras.map((camera) => camera.position)).toEqual([
      [-1.65, 0.86, -1.16],
      [-0.35, 0.86, -1.16],
      [2.05, 0.86, -1.16],
      [-2.35, 0.86, -1.16],
    ]);
    for (let leftIndex = 0; leftIndex < entities.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < entities.length;
        rightIndex += 1
      ) {
        const distance = Math.hypot(
          entities[leftIndex].position[0] - entities[rightIndex].position[0],
          entities[leftIndex].position[2] - entities[rightIndex].position[2],
        );
        expect(distance).toBeGreaterThanOrEqual(0.55);
      }
    }
  });

  it("parses flat joint_1_rad..joint_6_rad and sc9300_left_{x,y,z}_mm hardware telemetry", () => {
    const devices: OsdlDevice[] = [
      makeDevice({
        device_id: "gamma:elite-flat",
        device_type: "elite.es66",
        description: "Elite ES66 Flat Telemetry",
        last_status: {
          device_id: "gamma:elite-flat",
          timestamp: 200,
          properties: {
            joint_1_rad: 0.25,
            joint_2_rad: -0.5,
            joint_3_rad: 1.0,
            joint_4_rad: -1.25,
            joint_5_rad: 0.75,
            joint_6_rad: -0.1,
          },
        },
      }),
      makeDevice({
        device_id: "gamma:sc9300-flat",
        device_type: "prcxi.sc9300",
        description: "PRCXI SC9300 Flat Telemetry",
        last_status: {
          device_id: "gamma:sc9300-flat",
          timestamp: 200,
          properties: {
            sc9300_left_x_mm: 124.5,
            sc9300_left_y_mm: 68.2,
            sc9300_left_z_mm: 19.0,
          },
        },
      }),
    ];

    const entities = buildLiveLabTwinEntities(devices, STUDIO_516_LAYOUT);
    const arm = entities.find((entity) => entity.id === "gamma:elite-flat");
    const workstation = entities.find(
      (entity) => entity.id === "gamma:sc9300-flat",
    );
    expect(arm?.telemetry.jointsRad).toEqual([
      0.25, -0.5, 1.0, -1.25, 0.75, -0.1,
    ]);
    expect(workstation?.telemetry.axisMm).toEqual({
      x: 124.5,
      y: 68.2,
      z: 19.0,
    });
  });

  it("avoids misclassifying scoped parent devices as workers and fuses scoped bare LaiYu axes without a leading colon", () => {
    const scopePrefix = `${"b".repeat(32)}~`;
    const parentId = `${scopePrefix}parent-hub`;
    const childId = `${scopePrefix}parent-hub:child-sensor`;
    expect(
      extractWorkerId(childId, new Set([parentId, childId])),
    ).toBeUndefined();

    const devices: OsdlDevice[] = [
      makeDevice({
        device_id: parentId,
        device_type: "custom.hub",
        description: "Parent Hub",
      }),
      makeDevice({
        device_id: childId,
        device_type: "custom.sensor",
        description: "Child Sensor",
      }),
      makeDevice({
        device_id: `${scopePrefix}axis-x`,
        device_type: "stepper_motor.laiyu_xyz.X",
        description: "LaiYu X",
      }),
      makeDevice({
        device_id: `${scopePrefix}pipette`,
        device_type: "pipette.sopa.YYQ",
        description: "SOPA Pipette",
      }),
    ];
    const entities = buildLiveLabTwinEntities(devices, STUDIO_516_LAYOUT);
    const child = entities.find((entity) => entity.id === childId);
    expect(child?.workerId).toBeUndefined();
    const fused = entities.find(
      (entity) => entity.hardwareModelId === "laiyu-xyz-pipette",
    );
    expect(fused?.id).toBe(`${scopePrefix}laiyu-xyz-pipette`);
  });

  it("skips whitespace-only status strings for running telemetry and deduplicates colliding fused candidate ids", () => {
    const devices: OsdlDevice[] = [
      makeDevice({
        device_id: "axis-x",
        device_type: "stepper_motor.laiyu_xyz.X",
        description: "LaiYu X",
        last_status: {
          device_id: "axis-x",
          timestamp: 1,
          properties: { status: "   ", state: "active" },
        },
      }),
      makeDevice({
        device_id: "pipette",
        device_type: "pipette.sopa.YYQ",
        description: "SOPA Pipette",
      }),
      makeDevice({
        device_id: "laiyu-xyz-pipette",
        device_type: "custom.instrument",
        description: "Standalone Colliding Instrument",
      }),
    ];
    const entities = buildLiveLabTwinEntities(devices, STUDIO_516_LAYOUT);
    const matching = entities.filter(
      (entity) => entity.id === "laiyu-xyz-pipette",
    );
    expect(matching).toHaveLength(1);
    expect(matching[0]?.hardwareModelId).toBe("laiyu-xyz-pipette");
    expect(matching[0]?.running).toBe(true);
  });
});
