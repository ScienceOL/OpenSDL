import { starterRoom, studio516Room } from "../../shared/core/environmentAsset";
import "../__fixtures__/assetIO";
import { workstationLayoutFor } from "../../shared/core/simulationWorkstation";
import { describe, expect, it, vi } from "vitest";
import {
  Box3,
  BoxGeometry,
  Group,
  Mesh,
  SkinnedMesh,
  Skeleton,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  Texture,
  Vector3,
} from "three";
import { projectSimulationDevices } from "../../shared/core/simulationWorld";
import {
  cameraBoundsFor,
  cameraPoseFor,
  focusTargetFor,
  stirAngularSpeed,
} from "./simulationGeometry";
import {
  configureAssetShadows,
  fitAssetToSlot,
  disposeAsset,
} from "./simulationAssetResources";
import { authoredLaboratoryKit } from "../__fixtures__/authoredLaboratoryKit";

const entities = projectSimulationDevices(
  Array.from({ length: 12 }, (_, i) => ({
    device_id: `device-${i}`,
    device_type: "simulation.stirrer",
    description: "",
    online: true,
    actions: [],
    role: "stirrer",
    last_status: {
      device_id: `device-${i}`,
      timestamp: 1,
      properties: { position: [i, 0, 0], rotation: [0, 0, 0] },
    },
  })),
);

describe("laboratory space", () => {
  it("rejects a derived footprint that overflows Float32 although every endpoint is representable", () => {
    const world = [-3e38, 3e38].map((x, i) => ({
      ...entities[i],
      position: [x, 0, 0] as [number, number, number],
    }));
    expect(() => workstationLayoutFor(world)).toThrow();
  });
  it("uses the immutable environment envelope for every instrument placement", () => {
    const frame = cameraBoundsFor([]);
    for (const entity of entities)
      expect(cameraBoundsFor([entity]).equals(frame)).toBe(true);
    expect(frame.min.toArray()).toEqual(starterRoom.layout.bounds.min);
    expect(frame.max.toArray()).toEqual(starterRoom.layout.bounds.max);
  });
  it("frames every world corner in wide and portrait docks, including negative elevated anchors", () => {
    const world = [
      ...entities,
      {
        ...entities[0],
        id: "far",
        position: [-12, -2, 9] as [number, number, number],
      },
    ];
    const bounds = cameraBoundsFor(world);
    for (const aspect of [390 / 844, 390 / 320, 1, 2.4])
      for (const view of ["overview", "top"] as const) {
        const pose = cameraPoseFor(world, null, view, aspect);
        const camera = new PerspectiveCamera(38, aspect, pose.near, pose.far);
        camera.position.copy(pose.position);
        camera.lookAt(pose.target);
        camera.updateMatrixWorld();
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) {
              const projected = new Vector3(x, y, z).project(camera);
              expect(Math.abs(projected.x)).toBeLessThan(1);
              expect(Math.abs(projected.y)).toBeLessThan(1);
              expect(projected.z).toBeGreaterThan(-1);
              expect(projected.z).toBeLessThan(1);
            }
      }
  });
  it("focuses selected identity instead of the world center", () => {
    const entity = {
      ...entities[0],
      position: [12, 3, -7] as [number, number, number],
    };
    const pose = cameraPoseFor([entity, ...entities], entity.id, "focus", 1);
    expect(focusTargetFor(entity).x).toBe(12);
    expect(pose.target.x).toBe(12);
    expect(pose.target.z).toBe(-7);
    expect(pose.target.y).toBeCloseTo(3.3);
    expect(pose.distance).toBeLessThan(4);
  });
  it("motion requires available online running telemetry and respects reduced motion", () => {
    const entity = { ...entities[0], running: true, speed: 120 };
    expect(stirAngularSpeed(entity, true, false)).toBeGreaterThan(0);
    expect(
      stirAngularSpeed({ ...entity, speed: 240 }, true, false),
    ).toBeGreaterThan(stirAngularSpeed(entity, true, false));
    expect(stirAngularSpeed(entity, false, false)).toBe(0);
    expect(stirAngularSpeed(entity, true, true)).toBe(0);
    expect(stirAngularSpeed({ ...entity, online: false }, true, false)).toBe(0);
    expect(stirAngularSpeed({ ...entity, running: false }, true, false)).toBe(
      0,
    );
    expect(stirAngularSpeed({ ...entity, speed: null }, true, false)).toBe(0);
  });
});

describe("owned Hub scene resources", () => {
  it("closes a bitmap shared by cloned textures and different scene sources exactly once", () => {
    class Bitmap {
      width = 2;
      height = 2;
      close = vi.fn();
    }
    vi.stubGlobal("ImageBitmap", Bitmap);
    try {
      const bitmap = new Bitmap();
      const texture = new Texture(bitmap as unknown as ImageBitmap);
      const cloned = texture.clone();
      const sameImage = new Texture(bitmap as unknown as ImageBitmap);
      const first = new Mesh(
        new BoxGeometry(),
        new MeshStandardMaterial({ map: texture, normalMap: cloned }),
      );
      const second = new Mesh(
        new BoxGeometry(),
        new MeshStandardMaterial({ map: sameImage }),
      );
      disposeAsset(first, second);
      expect(bitmap.close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("releases a loaded rig's GPU bone texture", () => {
    const rig = new SkinnedMesh(new BoxGeometry(), new MeshStandardMaterial());
    rig.skeleton = new Skeleton([]);
    rig.skeleton.computeBoneTexture();
    const texture = rig.skeleton.boneTexture!;
    const disposed = vi.spyOn(texture, "dispose");
    disposeAsset(rig);
    expect(disposed).toHaveBeenCalledOnce();
  });
  it("releases non-default GLTF scenes while de-duplicating shared resources", () => {
    const first = new Group(),
      second = new Group();
    const material = new MeshStandardMaterial(),
      geometry = new BoxGeometry();
    first.add(new Mesh(geometry, material));
    const otherGeometry = new BoxGeometry();
    second.add(new Mesh(otherGeometry, material));
    const materialDisposed = vi.spyOn(material, "dispose"),
      otherDisposed = vi.spyOn(otherGeometry, "dispose");
    disposeAsset(first, second);
    expect(otherDisposed).toHaveBeenCalledOnce();
    expect(materialDisposed).toHaveBeenCalledOnce();
  });
  it("grounds asymmetric transformed assets on their base, preserves original material and fits the slot", () => {
    const model = new Group();
    model.position.set(4, 8, -3);
    model.scale.set(2, 3, 1);
    const material = new MeshStandardMaterial({ color: "red" });
    const mesh = new Mesh(new BoxGeometry(4, 2, 3), material);
    model.add(mesh);
    const fitted = fitAssetToSlot(model);
    const bounds = new Box3().setFromObject(fitted);
    expect(bounds.min.y).toBeCloseTo(0);
    expect(bounds.getCenter(new Vector3()).x).toBeCloseTo(0);
    expect(bounds.getCenter(new Vector3()).z).toBeCloseTo(0);
    expect(bounds.getSize(new Vector3()).x).toBeLessThanOrEqual(0.56);
    expect(bounds.getSize(new Vector3()).y).toBeLessThanOrEqual(0.6);
    expect(mesh.material).toBe(material);
    disposeAsset(fitted);
  });
  it("disposes shared geometry, materials and textures once per owned loaded scene", () => {
    const texture = new Texture();
    const material = new MeshStandardMaterial({ map: texture });
    const geometry = new BoxGeometry();
    const model = new Group();
    model.add(new Mesh(geometry, material), new Mesh(geometry, material));
    const a = vi.spyOn(texture, "dispose"),
      b = vi.spyOn(material, "dispose"),
      c = vi.spyOn(geometry, "dispose");
    disposeAsset(model);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).toHaveBeenCalledTimes(1);
  });
});

it("uses a worktop-height photographic overview and includes the raised room envelope", () => {
  const pose = cameraPoseFor(entities, null, "overview", 2.4);
  const offset = pose.position.clone().sub(pose.target);
  expect(offset.y / Math.hypot(offset.x, offset.z)).toBeLessThan(0.4);
  expect(pose.target.y).toBeCloseTo(0.3);
  const raised = [
    { ...entities[0], position: [6, 4, 2] as [number, number, number] },
  ];
  expect(cameraBoundsFor(raised)).toEqual(cameraBoundsFor([]));
});

it("focuses physical instrument bounds tightly while keeping portrait corners visible", () => {
  for (const aspect of [390 / 844, 390 / 320, 2.4]) {
    const entity = {
      ...entities[0],
      kind: "probe" as const,
      position: [12, 4, -7] as [number, number, number],
    };
    const pose = cameraPoseFor([entity], entity.id, "focus", aspect);
    const camera = new PerspectiveCamera(38, aspect, pose.near, pose.far);
    camera.position.copy(pose.position);
    camera.lookAt(pose.target);
    camera.updateMatrixWorld();
    for (const x of [-0.28, 0.28])
      for (const y of [0, 0.6])
        for (const z of [-0.28, 0.28]) {
          const projected = new Vector3(12 + x, 4 + y, -7 + z).project(camera);
          expect(Math.abs(projected.x)).toBeLessThan(1);
          expect(Math.abs(projected.y)).toBeLessThan(1);
        }
    expect(pose.distance).toBeLessThan(aspect < 1 ? 2.8 : 1.8);
  }
});

it("frames the actual committed instrument geometry in desktop and native portrait focus", async () => {
  const kit = await authoredLaboratoryKit();
  try {
    for (const kind of [
      "heater",
      "stirrer",
      "probe",
      "valve",
      "generic",
    ] as const) {
      const model = kit.clonePart(`instrument_${kind}`);
      const entity = {
        ...entities[0],
        kind,
        position: [8, -2, 7] as [number, number, number],
      };
      model.position.set(...entity.position);
      const bounds = new Box3().setFromObject(model);
      for (const aspect of [1280 / 526, 390 / 320, 390 / 844]) {
        const pose = cameraPoseFor([entity], entity.id, "focus", aspect);
        const camera = new PerspectiveCamera(38, aspect, pose.near, pose.far);
        camera.position.copy(pose.position);
        camera.lookAt(pose.target);
        camera.updateMatrixWorld();
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) {
              const corner = new Vector3(x, y, z).project(camera);
              expect(Math.abs(corner.x)).toBeLessThan(1);
              expect(Math.abs(corner.y)).toBeLessThan(1);
              expect(Math.abs(corner.z)).toBeLessThan(1);
            }
      }
    }
  } finally {
    kit.dispose();
  }
});

it("keeps transmitted and alpha glass from casting opaque shadows while preserving the authored materials", () => {
  const glassMaterial = new MeshPhysicalMaterial({ transmission: 1 });
  const glass = new Mesh(new BoxGeometry(), glassMaterial);
  const alpha = new Mesh(
    new BoxGeometry(),
    new MeshStandardMaterial({ transparent: true, opacity: 0.2 }),
  );
  const steel = new Mesh(
    new BoxGeometry(),
    new MeshStandardMaterial({ metalness: 0.9 }),
  );
  const mixed = new Mesh(new BoxGeometry(), [glassMaterial, steel.material]);
  const scene = new Group();
  scene.add(glass, alpha, steel, mixed);
  configureAssetShadows(scene);
  const instance = scene.clone(true);
  expect(instance.children.map((mesh) => mesh.castShadow)).toEqual([
    false,
    false,
    true,
    true,
  ]);
  expect(
    instance.children.map(
      (mesh) => mesh.userData.excludeFromContactShadows === true,
    ),
  ).toEqual([true, true, false, false]);
  expect(glass.material).toBe(glassMaterial);
  expect(glassMaterial.transmission).toBe(1);
  disposeAsset(scene);
});

it("frames Studio 516 workbench zone, low front elevation, and live-twin focus targets", () => {
  const overviewPose = cameraPoseFor(
    [],
    null,
    "overview",
    16 / 9,
    studio516Room.layout,
  );
  const workbenchPose = cameraPoseFor(
    [],
    null,
    "workbench",
    16 / 9,
    studio516Room.layout,
  );
  expect(workbenchPose.target.x).toBeGreaterThan(0.8);
  expect(workbenchPose.target.x).toBeLessThan(2.0);
  expect(workbenchPose.distance).toBeLessThan(overviewPose.distance);

  const frontPose = cameraPoseFor(
    [],
    null,
    "front",
    16 / 9,
    studio516Room.layout,
  );
  const frontOffset = frontPose.position.clone().sub(frontPose.target);
  expect(Math.abs(frontOffset.x)).toBeLessThan(1e-4);
  expect(frontOffset.y / frontOffset.z).toBeCloseTo(0.25, 4);

  const liveTwin = {
    ...entities[0],
    id: "twin:elite-es66",
    position: [1.65, 0.874, -0.34] as [number, number, number],
  };
  const focusPose = cameraPoseFor(
    [],
    liveTwin.id,
    "focus",
    16 / 9,
    studio516Room.layout,
    [liveTwin],
  );
  expect(focusPose.target.x).toBeCloseTo(1.65);
  expect(focusPose.target.y).toBeCloseTo(1.174);
  expect(focusPose.target.z).toBeCloseTo(-0.34);
});

it("derives proportional workbench framing and primary surface height from selectPrimaryBench for arbitrary rooms", () => {
  const customWideLayout = {
    benches: [
      {
        id: "main-front",
        center: [10, 0.9, -3.65] as [number, number, number],
        size: [6.0, 0.7] as [number, number],
        surfaceY: 0.9,
      },
      {
        id: "main-rear",
        center: [10, 0.9, -4.35] as [number, number, number],
        size: [6.0, 0.7] as [number, number],
        surfaceY: 0.9,
      },
      {
        id: "upper-shelf",
        center: [10, 1.85, -4.6] as [number, number, number],
        size: [1.0, 0.3] as [number, number],
        surfaceY: 1.85,
      },
    ],
    floorY: 0,
    bounds: {
      min: [6.5, 0, -5.2] as [number, number, number],
      max: [13.5, 2.4, -2.5] as [number, number, number],
    },
    exposureStops: 0,
    environmentBufferView: -1,
  };

  const overviewPose = cameraPoseFor(
    [],
    null,
    "overview",
    16 / 9,
    customWideLayout,
  );
  const workbenchPose = cameraPoseFor(
    [],
    null,
    "workbench",
    16 / 9,
    customWideLayout,
  );
  expect(overviewPose.target.y).toBeCloseTo(1.2);
  expect(workbenchPose.target.x).toBeCloseTo(11.5);
  expect(workbenchPose.target.z).toBeCloseTo(-4.0);
  expect(workbenchPose.distance).toBeLessThan(overviewPose.distance);
});

it("focuses the exact layer when a simulation entity and a live twin share an ID", () => {
  const simEntity = {
    ...entities[0],
    id: "shared-balance",
    position: [-1.2, 0.86, -0.3] as [number, number, number],
  };
  const twinEntity = {
    ...entities[0],
    id: "shared-balance",
    position: [2.1, 0.86, -1.1] as [number, number, number],
  };
  const simFocus = cameraPoseFor(
    [simEntity],
    "shared-balance",
    "focus",
    16 / 9,
    studio516Room.layout,
    [twinEntity],
    "simulation",
  );
  const twinFocus = cameraPoseFor(
    [simEntity],
    "shared-balance",
    "focus",
    16 / 9,
    studio516Room.layout,
    [twinEntity],
    "live-twin",
  );
  expect(simFocus.target.x).toBeCloseTo(-1.2);
  expect(simFocus.target.z).toBeCloseTo(-0.3);
  expect(twinFocus.target.x).toBeCloseTo(2.1);
  expect(twinFocus.target.z).toBeCloseTo(-1.1);
});

it("honors layout.cameraPresets for room views while keeping focus on selected entities", () => {
  const presetLayout = {
    benches: [
      {
        id: "island",
        center: [-0.2, 0.89, 0] as [number, number, number],
        size: [1.5, 3.1] as [number, number],
        surfaceY: 0.89,
      },
    ],
    floorY: 0.04,
    bounds: {
      min: [-3.7, 0, -3.7] as [number, number, number],
      max: [3.7, 2.84, 3.7] as [number, number, number],
    },
    exposureStops: -1,
    environmentBufferView: 9,
    topology: "enclosed" as const,
    lightingMode: "baked-ibl" as const,
    cameraPresets: {
      overview: {
        position: [6.5, 4.8, 6.2] as [number, number, number],
        target: [0.0, 1.0, 0.0] as [number, number, number],
        fov: 42,
      },
      workbench: {
        position: [1.4, 2.1, 2.6] as [number, number, number],
        target: [-0.2, 0.9, 0.0] as [number, number, number],
      },
    },
  };

  const overviewPose = cameraPoseFor([], null, "overview", 16 / 9, presetLayout);
  expect(overviewPose.position.toArray()).toEqual([6.5, 4.8, 6.2]);
  expect(overviewPose.target.toArray()).toEqual([0, 1, 0]);
  expect(overviewPose.fov).toBe(42);

  const workbenchPose = cameraPoseFor(
    [],
    null,
    "workbench",
    16 / 9,
    presetLayout,
  );
  expect(workbenchPose.position.toArray()).toEqual([1.4, 2.1, 2.6]);
  expect(workbenchPose.target.toArray()).toEqual([-0.2, 0.9, 0]);
  expect(workbenchPose.fov).toBe(38);

  const topPose = cameraPoseFor([], null, "top", 16 / 9, presetLayout);
  expect(topPose.fov).toBe(38);
  expect(topPose.position.y).toBeGreaterThan(presetLayout.bounds.max[1]);

  const selectedEntity = {
    ...entities[0],
    id: "focused-device",
    position: [-0.2, 0.89, 0.5] as [number, number, number],
  };
  const focusPose = cameraPoseFor(
    [selectedEntity],
    "focused-device",
    "focus",
    16 / 9,
    presetLayout,
  );
  expect(focusPose.target.x).toBeCloseTo(-0.2);
  expect(focusPose.target.y).toBeCloseTo(1.19);
  expect(focusPose.target.z).toBeCloseTo(0.5);
});
