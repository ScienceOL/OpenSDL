import {
  Box3,
  CanvasTexture,
  DataTexture,
  InstancedMesh,
  LineSegments,
  Mesh,
  MeshPhysicalMaterial,
  Texture,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";
import { describe, expect, it, vi } from "vitest";
import {
  type HardwareModelId,
  HARDWARE_MODEL_IDS,
  type HardwareTwinTelemetry,
} from "../../../shared/core/liveLabSimulation";
import {
  ModelResourceTracker,
  createEliteNameplateTexture,
  createGenericOledTexture,
  createHardwareModel,
  createJlmScreenController,
  createOrbbecFaceplateTexture,
  createPrcxiHeadLogoTexture,
  createPrcxiPillarBadgeTexture,
  createPrcxiRearLogoTexture,
  createPrcxiWarningLabelsTexture,
  createRoundedBoxGeometry,
  isMaterialTranslucent,
} from "./index";

function createMockCanvasContext(): CanvasRenderingContext2D {
  const gradientStub = { addColorStop: vi.fn() };
  const methodNames =
    "save restore translate rotate clearRect fillRect strokeRect fillText beginPath moveTo lineTo quadraticCurveTo arc closePath fill stroke".split(
      " ",
    );
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    createLinearGradient: vi.fn(() => gradientStub),
    ...Object.fromEntries(
      methodNames.map((methodName) => [methodName, vi.fn()]),
    ),
  } as unknown as CanvasRenderingContext2D;
}

function assertNoNaNTransforms(root: Object3D): void {
  root.updateWorldMatrix(true, true);
  root.traverse((node) => {
    for (const tuple of [node.position, node.rotation, node.scale]) {
      expect([tuple.x, tuple.y, tuple.z].every(Number.isFinite)).toBe(true);
    }
  });
}

describe("hardware twin models", () => {
  it("builds every HardwareModelId with finite bounds resting cleanly on y = 0 and shadow flags", () => {
    for (const modelId of HARDWARE_MODEL_IDS) {
      const instance = createHardwareModel(modelId);
      expect(instance.id).toBe(modelId);
      assertNoNaNTransforms(instance.root);

      const bounds = new Box3().setFromObject(instance.root);
      expect(bounds.isEmpty()).toBe(false);
      expect(
        [
          bounds.min.x,
          bounds.min.y,
          bounds.min.z,
          bounds.max.x,
          bounds.max.y,
          bounds.max.z,
        ].every(Number.isFinite),
      ).toBe(true);
      expect(bounds.min.y).toBeGreaterThanOrEqual(-0.005);
      expect(bounds.min.y).toBeLessThanOrEqual(0.01);
      expect(bounds.max.y).toBeGreaterThan(0.15);

      let shadowCasterCount = 0;
      let shadowReceiverCount = 0;
      instance.root.traverse((node) => {
        if (node instanceof Mesh) {
          if (node.castShadow) shadowCasterCount += 1;
          if (node.receiveShadow) shadowReceiverCount += 1;
        }
      });
      expect(shadowCasterCount).toBeGreaterThan(0);
      expect(shadowReceiverCount).toBeGreaterThan(0);

      instance.dispose();
    }
  });

  it("handles real and pathological telemetry without NaN across every model", () => {
    const edgeCases: HardwareTwinTelemetry[] = [
      {
        online: true,
        running: true,
        statusText: "Running",
        jointsRad: [0.4, 0.6, 1.1, 1.2, -0.3, 0.5],
        gripperRatio: 0.85,
        axisMm: { x: 240, y: 160, z: 90 },
        pipetteVolumeUl: 750,
        temperatureC: 94.8,
        drawerOpen: 1,
        panDeg: 45,
        tiltDeg: -30,
      },
      {
        online: false,
        running: false,
        statusText: "Offline",
        jointsRad: [
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
        ],
        gripperRatio: Number.NaN,
        axisMm: {
          x: Number.POSITIVE_INFINITY,
          y: Number.NaN,
          z: Number.NEGATIVE_INFINITY,
        },
        pipetteVolumeUl: -200,
        temperatureC: Number.NaN,
        drawerOpen: Number.POSITIVE_INFINITY,
        panDeg: Number.NaN,
        tiltDeg: Number.NEGATIVE_INFINITY,
      },
      {
        online: true,
        running: false,
        statusText: "Idle",
      },
    ];

    for (const modelId of HARDWARE_MODEL_IDS) {
      const instance = createHardwareModel(modelId);
      for (const sample of edgeCases) {
        expect(() => instance.applyTelemetry(sample)).not.toThrow();
        assertNoNaNTransforms(instance.root);
      }
      instance.dispose();
    }
  });

  it("articulates ES66 joints/gripper, qPCR drawer, SC9300 gantry, LaiYu stages, and PTZ axes", () => {
    const es66 = createHardwareModel("elite-es66-robot");
    const baseYaw = es66.root.getObjectByName("es66-joint-1-base-yaw")!;
    const leftJaw = es66.root.getObjectByName("es66-gripper-jaw-left")!;
    es66.applyTelemetry({
      online: true,
      running: true,
      statusText: "Moving",
      jointsRad: [0.9, 0.3, 1.0, 1.1, 0.2, -0.4],
      gripperRatio: 1,
    });
    expect(baseYaw.rotation.y).toBeCloseTo(0.9, 5);
    const wideGapX = leftJaw.position.x;
    es66.applyTelemetry({
      online: true,
      running: false,
      statusText: "Closed",
      gripperRatio: 0,
    });
    expect(leftJaw.position.x).toBeGreaterThan(wideGapX);
    es66.dispose();

    const qpcr = createHardwareModel("jlm-qpcr");
    const drawer = qpcr.root.getObjectByName("jlm-sliding-tray-drawer")!;
    qpcr.applyTelemetry({
      online: true,
      running: false,
      statusText: "Closed",
      drawerOpen: 0,
    });
    expect(drawer.position.z).toBeCloseTo(0, 5);
    qpcr.applyTelemetry({
      online: true,
      running: true,
      statusText: "Ejected",
      drawerOpen: 1,
      temperatureC: 95,
    });
    expect(drawer.position.z).toBeCloseTo(0.13, 5);
    qpcr.dispose();

    const sc9300 = createHardwareModel("prcxi-sc9300-workstation");
    const gantryX = sc9300.root.getObjectByName("sc9300-gantry-x")!;
    const gantryY = sc9300.root.getObjectByName("sc9300-gantry-y")!;
    const headZ = sc9300.root.getObjectByName("sc9300-pipette-head-z")!;
    sc9300.applyTelemetry({
      online: true,
      running: true,
      statusText: "Dispensing",
      axisMm: { x: 320, y: 220, z: 120 },
    });
    expect(gantryX.position.x).toBeCloseTo(0.18, 5);
    expect(gantryY.position.z).toBeCloseTo(0.095, 5);
    expect(headZ.position.y).toBeCloseTo(-0.115, 5);
    sc9300.dispose();

    const laiyu = createHardwareModel("laiyu-xyz-pipette");
    const carriageX = laiyu.root.getObjectByName("laiyu-x-carriage")!;
    const gantryYStage = laiyu.root.getObjectByName("laiyu-y-gantry")!;
    const plunger = laiyu.root.getObjectByName("sopa-pipette-plunger")!;
    laiyu.applyTelemetry({
      online: true,
      running: true,
      statusText: "Aspirating",
      axisMm: { x: 300, y: 200, z: 120 },
      pipetteVolumeUl: 1000,
    });
    expect(carriageX.position.x).toBeCloseTo(0.16, 5);
    expect(gantryYStage.position.z).toBeCloseTo(0.095, 5);
    expect(plunger.position.y).toBeCloseTo(0.03, 5);
    laiyu.dispose();

    const ptz = createHardwareModel("onvif-ptz-camera");
    const panYoke = ptz.root.getObjectByName("ptz-pan-yoke")!;
    const tiltHead = ptz.root.getObjectByName("ptz-tilt-camera-head")!;
    ptz.applyTelemetry({
      online: true,
      running: true,
      statusText: "Tracking",
      panDeg: 90,
      tiltDeg: -30,
    });
    expect(panYoke.rotation.y).toBeCloseTo(Math.PI / 2, 5);
    expect(tiltHead.rotation.x).toBeCloseTo(Math.PI / 6, 5);
    ptz.dispose();
  });

  it("matches PRCXI SC9300-V04 open-frame bounds, deck layout, and meniscus telemetry", () => {
    const sc9300 = createHardwareModel("prcxi-sc9300-workstation");
    const bounds = new Box3().setFromObject(sc9300.root);
    const width = bounds.max.x - bounds.min.x;
    const height = bounds.max.y - bounds.min.y;
    const depth = bounds.max.z - bounds.min.z;

    expect(width).toBeCloseTo(0.545, 2);
    expect(height).toBeCloseTo(0.655, 2);
    expect(depth).toBeCloseTo(0.405, 2);
    expect(bounds.min.y).toBeGreaterThanOrEqual(-0.002);
    expect(bounds.min.y).toBeLessThanOrEqual(0.002);

    for (const expectedName of [
      "sc9300-rear-white-shell",
      "sc9300-rear-bulkhead",
      "sc9300-y-gantry-beam",
      "sc9300-front-pillar",
      "sc9300-carriage-y",
      "sc9300-8ch-tips",
      "sc9300-acrylic-waste-chute",
    ]) {
      expect(sc9300.root.getObjectByName(expectedName)).toBeDefined();
    }
    expect(sc9300.root.getObjectByName("sc9300-top-canopy")).toBeUndefined();
    expect(
      sc9300.root.getObjectByName("sc9300-front-safety-hood"),
    ).toBeUndefined();

    let totalMeshCount = 0;
    sc9300.root.traverse((node) => {
      if (node instanceof Mesh) {
        totalMeshCount += 1;
      }
    });
    expect(totalMeshCount).toBeLessThan(95);

    for (const [nodeName, expectedCount] of [
      ["sc9300-nest-lightening-holes", 48],
      ["sc9300-nest-clamp-posts", 20],
      ["sc9300-nest-base-pads", 5],
      ["sc9300-rear-louver-vents", 10],
    ] as const) {
      const instancedNode = sc9300.root.getObjectByName(nodeName);
      expect(instancedNode).toBeInstanceOf(InstancedMesh);
      expect((instancedNode as InstancedMesh).count).toBe(expectedCount);
    }

    const meniscusGroup = sc9300.root.getObjectByName(
      "sc9300-liquid-meniscus-group",
    )!;
    sc9300.applyTelemetry({
      online: true,
      running: true,
      statusText: "Aspirating",
      pipetteVolumeUl: 1000,
    });
    expect(meniscusGroup.visible).toBe(true);
    expect(meniscusGroup.scale.y).toBeCloseTo(1, 5);

    sc9300.applyTelemetry({
      online: true,
      running: false,
      statusText: "Empty",
      pipetteVolumeUl: 0,
    });
    expect(meniscusGroup.visible).toBe(false);
    sc9300.dispose();
  });

  it("toggles camera FOV frustums cleanly on ONVIF PTZ and Orbbec Gemini 335", () => {
    for (const cameraId of ["onvif-ptz-camera", "orbbec-gemini-335"] as const) {
      const camera = createHardwareModel(cameraId);
      expect(camera.setShowFrustum).toBeTypeOf("function");
      expect(camera.root.getObjectByName("camera-fov-frustum")).toBeUndefined();

      camera.setShowFrustum?.(true);
      const frustum = camera.root.getObjectByName("camera-fov-frustum");
      expect(frustum).toBeDefined();
      expect(frustum?.userData.excludeFromContactShadows).toBe(true);
      assertNoNaNTransforms(camera.root);

      camera.setShowFrustum?.(false);
      expect(camera.root.getObjectByName("camera-fov-frustum")).toBeUndefined();
      camera.dispose();
    }
  });

  it("disposes 100% of owned geometries, materials, and InstancedMesh GPU buffers cleanly and idempotently", () => {
    const instancedCountsByModel: Partial<Record<HardwareModelId, number>> = {};

    for (const modelId of HARDWARE_MODEL_IDS) {
      const instance = createHardwareModel(modelId);
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const instancedMeshes = new Set<InstancedMesh>();
      instance.root.traverse((node) => {
        if (node instanceof InstancedMesh) {
          instancedMeshes.add(node);
        }
        if (node instanceof Mesh || node instanceof LineSegments) {
          geometries.add(node.geometry);
          const nodeMaterials = Array.isArray(node.material)
            ? node.material
            : [node.material];
          for (const material of nodeMaterials) {
            materials.add(material);
          }
        }
      });
      instancedCountsByModel[modelId] = instancedMeshes.size;

      const geometrySpies = [...geometries].map((geometry) =>
        vi.spyOn(geometry, "dispose"),
      );
      const materialSpies = [...materials].map((material) =>
        vi.spyOn(material, "dispose"),
      );
      const instancedDisposeSpy = vi.spyOn(InstancedMesh.prototype, "dispose");

      instance.dispose();
      for (const spy of geometrySpies) {
        expect(spy).toHaveBeenCalledTimes(1);
      }
      for (const spy of materialSpies) {
        expect(spy).toHaveBeenCalledTimes(1);
      }
      expect(instancedDisposeSpy).toHaveBeenCalledTimes(instancedMeshes.size);

      expect(() => instance.dispose()).not.toThrow();
      expect(instancedDisposeSpy).toHaveBeenCalledTimes(instancedMeshes.size);
      instancedDisposeSpy.mockRestore();
    }

    expect(instancedCountsByModel["jlm-qpcr"]).toBeGreaterThan(0);
    expect(instancedCountsByModel["prcxi-sc9300-workstation"]).toBeGreaterThan(
      0,
    );
    expect(instancedCountsByModel["laiyu-xyz-pipette"]).toBeGreaterThan(0);
    expect(instancedCountsByModel["onvif-ptz-camera"]).toBeGreaterThan(0);
  });

  it("lazily allocates palette materials and prevents double-pass transmission or translucent shadow casting", () => {
    const tracker = new ModelResourceTracker();
    const palette = tracker.createPalette();
    expect(tracker.materialCount).toBe(0);
    const first = palette.darkAnodized;
    const second = palette.darkAnodized;
    expect(first).toBe(second);
    expect(tracker.materialCount).toBe(1);
    void palette.satinWhite;
    expect(tracker.materialCount).toBe(2);
    tracker.dispose();

    for (const modelId of HARDWARE_MODEL_IDS) {
      const instance = createHardwareModel(modelId);
      instance.root.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        const materials = Array.isArray(node.material)
          ? node.material
          : [node.material];
        for (const material of materials) {
          if (material instanceof MeshPhysicalMaterial) {
            expect(material.transmission).toBe(0);
          }
          if (isMaterialTranslucent(material)) {
            expect(node.castShadow).toBe(false);
          }
        }
      });
      instance.dispose();
    }

    const laiyu = createHardwareModel("laiyu-xyz-pipette");
    const motorX = laiyu.root.getObjectByName("laiyu-nema23-x");
    const motorY = laiyu.root.getObjectByName("laiyu-nema23-y");
    const motorZ = laiyu.root.getObjectByName("laiyu-nema23-z");
    expect(motorX?.children[0]).toBeInstanceOf(Mesh);
    expect((motorX?.children[0] as Mesh).geometry).toBe(
      (motorY?.children[0] as Mesh).geometry,
    );
    expect((motorY?.children[0] as Mesh).geometry).toBe(
      (motorZ?.children[0] as Mesh).geometry,
    );
    laiyu.dispose();
  });

  it("guards decal generation safely when 2D canvas context is unavailable", () => {
    const contextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null);
    try {
      for (const factory of [
        createEliteNameplateTexture,
        createPrcxiRearLogoTexture,
        createPrcxiWarningLabelsTexture,
        createPrcxiPillarBadgeTexture,
        createPrcxiHeadLogoTexture,
        createOrbbecFaceplateTexture,
        createGenericOledTexture,
      ]) {
        expect(factory()).toBeNull();
      }
      const jlmController = createJlmScreenController();
      expect(jlmController.texture).toBeNull();
      expect(() =>
        jlmController.update({ temperatureC: 72, running: true }),
      ).not.toThrow();
    } finally {
      contextSpy.mockRestore();
    }
  });

  it("renders procedural decals, caches unchanged JLM frames, and disposes textures when 2D canvas is available", () => {
    const mockContext = createMockCanvasContext();
    const contextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(mockContext);
    try {
      const texturedModels: readonly HardwareModelId[] = [
        "elite-es66-robot",
        "jlm-qpcr",
        "prcxi-sc9300-workstation",
        "orbbec-gemini-335",
        "generic-instrument",
      ];
      for (const modelId of texturedModels) {
        const instance = createHardwareModel(modelId);
        const textures = new Set<Texture>();
        instance.root.traverse((node) => {
          if (!(node instanceof Mesh)) return;
          const materials = Array.isArray(node.material)
            ? node.material
            : [node.material];
          for (const material of materials) {
            if ("map" in material && material.map instanceof Texture) {
              textures.add(material.map);
            }
          }
        });
        expect(textures.size).toBeGreaterThan(0);
        const textureSpies = [...textures].map((texture) =>
          vi.spyOn(texture, "dispose"),
        );

        instance.applyTelemetry({
          online: true,
          running: true,
          statusText: "Cycling",
          temperatureC: 72.4,
        });
        instance.dispose();
        for (const spy of textureSpies) {
          expect(spy).toHaveBeenCalledTimes(1);
        }
      }

      const controller = createJlmScreenController({
        online: true,
        running: false,
        temperatureC: 25,
        statusText: "Standby",
      });
      expect(controller.texture).toBeInstanceOf(CanvasTexture);
      const fillTextMock = mockContext.fillText as ReturnType<typeof vi.fn>;
      fillTextMock.mockClear();
      controller.update({
        online: true,
        running: false,
        temperatureC: 25,
        statusText: "Standby",
      });
      expect(fillTextMock).not.toHaveBeenCalled();

      controller.update({
        online: true,
        running: true,
        temperatureC: 95.0,
        statusText: "Cycling",
      });
      expect(fillTextMock).toHaveBeenCalled();

      const disposeSpy = vi.spyOn(controller.texture!, "dispose");
      controller.dispose();
      controller.dispose();
      expect(disposeSpy).toHaveBeenCalledTimes(1);

      fillTextMock.mockClear();
      controller.update({
        online: true,
        running: false,
        temperatureC: 42.5,
        statusText: "PostDispose",
      });
      expect(fillTextMock).not.toHaveBeenCalled();

      for (const [modelCode, seriesText, revText] of [
        [undefined, "EC66  6-AXIS COBOT", "EC66-6-914  REV C"],
        ["ES66-6-914", "ES66  6-AXIS COBOT", "ES66-6-914  REV C"],
      ] as const) {
        fillTextMock.mockClear();
        const nameplate = createEliteNameplateTexture(modelCode);
        expect(nameplate).toBeInstanceOf(CanvasTexture);
        expect(fillTextMock).toHaveBeenCalledWith(seriesText, 576, 100);
        expect(fillTextMock).toHaveBeenCalledWith(revText, 332, 198);
        nameplate?.dispose();
      }
    } finally {
      contextSpy.mockRestore();
    }
  });

  it("configures polycarbonate acrylic without transmission pass and disposes Source-backed micro-PBR wrappers cleanly", () => {
    const firstTracker = new ModelResourceTracker();
    const secondTracker = new ModelResourceTracker();
    const firstPalette = firstTracker.createPalette();
    const secondPalette = secondTracker.createPalette();

    expect(firstPalette.polycarbonateShield.transmission).toBe(0);
    expect(firstPalette.polycarbonateShield.transparent).toBe(true);
    expect(firstPalette.polycarbonateShield.depthWrite).toBe(false);
    expect(firstPalette.polycarbonateShield.opacity).toBeLessThan(1);
    expect(isMaterialTranslucent(firstPalette.polycarbonateShield)).toBe(true);

    expect(firstPalette.recessShadow.roughness).toBeCloseTo(0.92, 4);
    expect(firstPalette.recessShadow.envMapIntensity).toBeCloseTo(0.35, 4);
    expect(firstPalette.lensGlass.iridescence).toBeCloseTo(0.35, 4);

    const firstRoughness = firstPalette.satinWhite.roughnessMap;
    const firstBump = firstPalette.satinWhite.bumpMap;
    const secondRoughness = secondPalette.satinWhite.roughnessMap;
    expect(firstRoughness).toBeInstanceOf(DataTexture);
    expect(firstBump).toBeInstanceOf(DataTexture);
    expect(firstPalette.labSageCowl.roughnessMap).toBe(firstRoughness);
    expect(firstPalette.labSageCowl.bumpMap).toBe(firstBump);
    for (const material of [
      firstPalette.brushedAluminum,
      firstPalette.darkAnodized,
      firstPalette.rubberMatte,
    ]) {
      expect(material.roughnessMap).toBeInstanceOf(DataTexture);
      expect(material.bumpMap).toBeInstanceOf(DataTexture);
    }

    expect(secondRoughness).toBeInstanceOf(DataTexture);
    expect(secondRoughness).not.toBe(firstRoughness);
    expect(secondRoughness?.source).toBe(firstRoughness?.source);

    const sourceVersionBefore = firstRoughness!.source.version;
    const firstRoughnessSpy = vi.spyOn(firstRoughness!, "dispose");
    const firstBumpSpy = vi.spyOn(firstBump!, "dispose");
    const secondRoughnessSpy = vi.spyOn(secondRoughness!, "dispose");

    firstTracker.dispose();
    expect(firstRoughnessSpy).toHaveBeenCalledTimes(1);
    expect(firstBumpSpy).toHaveBeenCalledTimes(1);
    expect(secondRoughnessSpy).not.toHaveBeenCalled();
    expect(firstRoughness!.source.version).toBe(sourceVersionBefore);

    secondTracker.dispose();
    expect(secondRoughnessSpy).toHaveBeenCalledTimes(1);
  });

  it("clamps createRoundedBoxGeometry radius safely against degenerate bounds", () => {
    const defaultBox = createRoundedBoxGeometry(0.4, 0.2, 0.1);
    defaultBox.computeBoundingBox();
    const defaultBounds = defaultBox.boundingBox!;
    expect(defaultBounds.min.toArray()).toEqual([
      expect.closeTo(-0.2, 4),
      expect.closeTo(-0.1, 4),
      expect.closeTo(-0.05, 4),
    ]);
    expect(defaultBounds.max.toArray()).toEqual([
      expect.closeTo(0.2, 4),
      expect.closeTo(0.1, 4),
      expect.closeTo(0.05, 4),
    ]);
    expect(defaultBox.attributes.position.count).toBeGreaterThan(24);
    expect(defaultBox.parameters as unknown).toMatchObject({
      radius: 0.008,
      segments: 3,
    });

    const clampedBox = createRoundedBoxGeometry(0.4, 0.2, 0.1, 0.5, 4);
    clampedBox.computeBoundingBox();
    expect(clampedBox.boundingBox!.max.toArray()).toEqual([
      expect.closeTo(0.2, 4),
      expect.closeTo(0.1, 4),
      expect.closeTo(0.05, 4),
    ]);
    expect(clampedBox.attributes.position.count).toBeGreaterThan(24);
    expect(clampedBox.parameters as unknown).toMatchObject({
      radius: expect.closeTo(0.044, 6),
      segments: 4,
    });

    defaultBox.dispose();
    clampedBox.dispose();
  });
});
