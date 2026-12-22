import { URL as FileURL } from "node:url";
import "../__fixtures__/assetIO";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { StrictMode, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  Box3,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
  TextureLoader,
  Vector3,
} from "three";
import type { HardwareModelId } from "../../shared/core/liveLabSimulation";
import {
  acquireEc66Asset,
  createEc66Rig,
  EC66_DEFAULT_JOINTS_RAD,
  EC66_GRIPPER_MAX_WIDTH_MM,
  validateEc66Hierarchy,
} from "./ec66Rig";
import type { HardwareModelInstance } from "./models";
import { usePooledGltfRig } from "./pooledGltfRig";
import { enhanceGltfMaterials } from "./studio";
import { useHardwareModelInstance } from "./useHardwareModelInstance";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error("Expected ArrayBuffer from FileReader"));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("FileReader failed"));
    };
    reader.readAsArrayBuffer(blob);
  });
}

function parsePngDimensions(bytes: Uint8Array): {
  width: number;
  height: number;
} {
  for (let byteIndex = 0; byteIndex < PNG_SIGNATURE.length; byteIndex += 1) {
    if (bytes[byteIndex] !== PNG_SIGNATURE[byteIndex]) {
      throw new Error("Invalid embedded PNG signature");
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

async function loadEc66Gltf() {
  const bytes = readFileSync(
    new FileURL("../../assets/laboratory/ec66/ec66.glb", import.meta.url),
  );
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);

  const blobRegistry = new Map<string, Blob>();
  let blobSequence = 0;
  const originalCreateObjectURL = Object.getOwnPropertyDescriptor(
    URL,
    "createObjectURL",
  );
  const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(
    URL,
    "revokeObjectURL",
  );
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: (blob: Blob) => {
      blobSequence += 1;
      const objectUrl = `blob:ec66-test-${blobSequence}`;
      blobRegistry.set(objectUrl, blob);
      return objectUrl;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: (objectUrl: string) => {
      blobRegistry.delete(objectUrl);
    },
  });

  const textureLoadSpy = vi
    .spyOn(TextureLoader.prototype, "load")
    .mockImplementation((url, onLoad, _onProgress, onError) => {
      const texture = new Texture<HTMLImageElement>();
      const blob = blobRegistry.get(url);
      if (!blob) {
        queueMicrotask(() => onError?.(new Error(`Missing blob for ${url}`)));
        return texture;
      }
      void readBlobBytes(blob)
        .then((pngBytes) => {
          const dimensions = parsePngDimensions(pngBytes);
          texture.image = dimensions as unknown as HTMLImageElement;
          texture.needsUpdate = true;
          onLoad?.(texture);
        })
        .catch((error) => {
          onError?.(error);
        });
      return texture;
    });

  try {
    return await new GLTFLoader().parseAsync(buffer, "");
  } finally {
    textureLoadSpy.mockRestore();
    if (originalCreateObjectURL) {
      Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
    } else {
      delete (URL as { createObjectURL?: unknown }).createObjectURL;
    }
    if (originalRevokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
    } else {
      delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    }
  }
}

async function loadEc66Scene() {
  return (await loadEc66Gltf()).scene;
}

describe("ec66Rig", () => {
  it("matches URDF forward kinematics across zero, upright, and articulated poses while keeping base fixed", async () => {
    const source = await loadEc66Scene();
    const rig = createEc66Rig(source);
    const fixedBase = rig.basePosition();
    expect(fixedBase.distanceTo(new Vector3(0, 0, 0))).toBeLessThan(1e-8);

    rig.setJoints([0, 0, 0, 0, 0, 0]);
    expect(
      rig.toolPosition().distanceTo(new Vector3(0.816, -0.00152339, -0.033)),
    ).toBeLessThan(1e-6);

    rig.setJoints([0, -Math.PI / 2, 0, -Math.PI / 2, 0, 0]);
    expect(
      rig.toolPosition().distanceTo(new Vector3(0, 1.00952339, -0.033)),
    ).toBeLessThan(1e-6);
    expect(rig.basePosition().distanceTo(fixedBase)).toBe(0);

    rig.setJoints([0.35, -1.25, 0.95, -0.85, 0.65, -0.55]);
    expect(
      rig
        .toolPosition()
        .distanceTo(
          new Vector3(
            0.526586271057522,
            0.5214449222575182,
            -0.24650817906565764,
          ),
        ),
    ).toBeLessThan(1e-6);

    const toolAxisX = rig.tool.localToWorld(new Vector3(0.1, 0, 0));
    expect(
      toolAxisX.distanceTo(
        new Vector3(
          0.6151366283889533,
          0.5620413561163907,
          -0.2239080955609887,
        ),
      ),
    ).toBeLessThan(1e-6);

    const toolAxisZ = rig.tool.localToWorld(new Vector3(0, 0, 0.1));
    expect(
      toolAxisZ.distanceTo(
        new Vector3(
          0.530661478859295,
          0.46620568942834517,
          -0.16324942674605591,
        ),
      ),
    ).toBeLessThan(1e-6);
    rig.dispose();
  });

  it("starts in a grounded Lab 516 ready pose with tool0 pointing straight downward", async () => {
    const source = await loadEc66Scene();
    const rig = createEc66Rig(source);
    rig.root.updateMatrixWorld(true);

    const sceneBounds = new Box3().setFromObject(rig.scene);
    expect(sceneBounds.min.y).toBeGreaterThanOrEqual(-0.005);
    expect(sceneBounds.min.y).toBeLessThanOrEqual(0.005);
    expect(sceneBounds.max.y).toBeGreaterThan(0.5);

    const fullBounds = new Box3().setFromObject(rig.root);
    expect(fullBounds.min.y).toBeGreaterThanOrEqual(-0.005);
    expect(fullBounds.max.z).toBeLessThan(0.325);
    expect(fullBounds.min.z).toBeGreaterThan(-0.325);

    const toolOrigin = rig.toolPosition();
    const toolApproachTip = rig.tool.localToWorld(new Vector3(0, 0, 0.122));
    const toolDirection = toolApproachTip.clone().sub(toolOrigin).normalize();
    expect(toolDirection.distanceTo(new Vector3(0, -1, 0))).toBeLessThan(1e-5);
    expect(toolApproachTip.y).toBeGreaterThanOrEqual(0.25);
    expect(toolApproachTip.y).toBeLessThanOrEqual(0.38);

    const nameplateBezel = rig.root.getObjectByName(
      "ec66-base-nameplate-bezel",
    );
    expect(nameplateBezel).toBeInstanceOf(Mesh);
    const bezelBounds = new Box3().setFromObject(nameplateBezel!);
    expect(bezelBounds.min.y).toBeGreaterThanOrEqual(0.0055);
    expect(bezelBounds.max.y).toBeLessThanOrEqual(0.0165);
    rig.dispose();
  });

  it("exposes smooth normals, uniform UVs, and calibrated PBR materials across every GLB mesh", async () => {
    const rawBytes = readFileSync(
      new FileURL("../../assets/laboratory/ec66/ec66.glb", import.meta.url),
    );
    expect(rawBytes.length).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(createHash("sha256").update(rawBytes).digest("hex")).toBe(
      "03093956c56422da3eeec7652e40f9822b36a9459d2ec040571e4691604b8774",
    );
    const source = await loadEc66Scene();
    const materialsByName = new Map<string, MeshStandardMaterial>();
    source.traverse((node) => {
      if (
        node instanceof Mesh &&
        node.material instanceof MeshStandardMaterial
      ) {
        materialsByName.set(node.material.name, node.material);
      }
    });

    const shellWhite = materialsByName.get("ec66_shell_white");
    expect(shellWhite).toBeInstanceOf(MeshPhysicalMaterial);
    const physicalShellWhite = shellWhite as MeshPhysicalMaterial;
    expect(physicalShellWhite.userData.studioEnhanced).toBeUndefined();
    expect(physicalShellWhite.clearcoat).toBeGreaterThan(0);
    expect(physicalShellWhite.clearcoat).toBeCloseTo(0.38, 4);
    expect(physicalShellWhite.clearcoatRoughness).toBeCloseTo(0.16, 4);
    expect(physicalShellWhite.ior).toBeCloseTo(1.52, 4);
    expect(physicalShellWhite.metalness).toBeCloseTo(0.04, 4);
    expect(physicalShellWhite.roughness).toBeCloseTo(0.34, 4);
    expect(physicalShellWhite.roughnessMap).toBeInstanceOf(Texture);
    expect(physicalShellWhite.normalMap).toBeInstanceOf(Texture);
    expect(
      (
        physicalShellWhite.roughnessMap!.image as {
          width: number;
          height: number;
        }
      ).width,
    ).toBe(128);
    expect(
      (physicalShellWhite.normalMap!.image as { width: number; height: number })
        .height,
    ).toBe(128);

    const preEnhanceRoughnessMap = physicalShellWhite.roughnessMap;
    const preEnhanceNormalMap = physicalShellWhite.normalMap;
    const preEnhanceEnvIntensity = physicalShellWhite.envMapIntensity;

    enhanceGltfMaterials(source);

    expect(physicalShellWhite.roughnessMap).toBe(preEnhanceRoughnessMap);
    expect(physicalShellWhite.normalMap).toBe(preEnhanceNormalMap);
    expect(physicalShellWhite.roughness).toBeCloseTo(0.34, 4);
    expect(physicalShellWhite.metalness).toBeCloseTo(0.04, 4);
    expect(physicalShellWhite.clearcoat).toBeCloseTo(0.38, 4);
    expect(physicalShellWhite.clearcoatRoughness).toBeCloseTo(0.16, 4);
    expect(physicalShellWhite.envMapIntensity).toBeCloseTo(
      preEnhanceEnvIntensity,
      4,
    );
    expect(physicalShellWhite.roughnessMap!.anisotropy).toBe(4);
    expect(physicalShellWhite.normalMap!.anisotropy).toBe(4);

    let meshCount = 0;
    let totalTriangles = 0;
    const materialNames = new Set<string>();

    source.traverse((node) => {
      if (node instanceof Mesh) {
        meshCount += 1;
        const geometry = node.geometry;
        expect(geometry.attributes.position).toBeDefined();
        expect(geometry.attributes.normal).toBeDefined();
        expect(geometry.attributes.uv).toBeDefined();
        totalTriangles += geometry.index
          ? geometry.index.count / 3
          : geometry.attributes.position.count / 3;
        if (node.material instanceof MeshStandardMaterial) {
          materialNames.add(node.material.name);
          expect(node.material.userData.studioEnhanced).toBe(true);
          expect(node.material.roughnessMap).toBeInstanceOf(Texture);
          expect(node.material.normalMap).toBeInstanceOf(Texture);
        }
      }
    });

    expect(meshCount).toBeGreaterThanOrEqual(7);
    expect(totalTriangles).toBe(125501);
    expect(materialNames).toEqual(
      new Set([
        "ec66_base_anodized",
        "ec66_shell_white",
        "ec66_joint_cap",
        "ec66_brand_blue",
        "ec66_flange_metal",
      ]),
    );
  });

  it("drives articulated joints, parallel gripper jaws, and status LEDs from telemetry", async () => {
    const source = await loadEc66Scene();
    const rig = createEc66Rig(source);
    const leftJaw = rig.root.getObjectByName("ec66-gripper-jaw-left");
    const rightJaw = rig.root.getObjectByName("ec66-gripper-jaw-right");
    const statusRing = rig.root.getObjectByName("ec66-status-ring");
    expect(leftJaw).toBeDefined();
    expect(rightJaw).toBeDefined();
    expect(statusRing).toBeInstanceOf(Mesh);

    rig.applyTelemetry({
      online: true,
      running: true,
      statusText: "Running",
      jointsRad: [0, -Math.PI / 2, 0, -Math.PI / 2, 0, 0],
      gripperRatio: 1,
    });
    expect(
      rig.toolPosition().distanceTo(new Vector3(0, 1.00952339, -0.033)),
    ).toBeLessThan(1e-6);
    const openLeftX = leftJaw!.position.x;
    const openRightX = rightJaw!.position.x;
    expect(openLeftX).toBeCloseTo(-openRightX, 6);

    rig.setGripperWidthMm(0);
    expect(Math.abs(leftJaw!.position.x)).toBeLessThan(Math.abs(openLeftX));

    rig.setGripperWidthMm(EC66_GRIPPER_MAX_WIDTH_MM);
    expect(leftJaw!.position.x).toBeCloseTo(openLeftX, 6);

    const runningMaterial = (statusRing as Mesh)
      .material as MeshStandardMaterial;
    expect(runningMaterial.color.getHex()).toBe(0x38bdf8);

    rig.applyTelemetry({
      online: false,
      running: false,
      statusText: "Offline",
    });
    expect(runningMaterial.color.getHex()).toBe(0x64748b);
    expect(rig.joints[1].rotation.y).toBeCloseTo(EC66_DEFAULT_JOINTS_RAD[1], 6);
    rig.dispose();
  });

  it("validates EC66 hierarchy without cloning scenes or allocating canvas textures", async () => {
    const source = await loadEc66Scene();
    const cloneSpy = vi.spyOn(Group.prototype, "clone");
    const canvasSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    try {
      const hierarchy = validateEc66Hierarchy(source);
      expect(hierarchy.base.name).toBe("base_link");
      expect(hierarchy.tool.name).toBe("tool0");
      expect(hierarchy.joints).toHaveLength(6);
      expect(cloneSpy).not.toHaveBeenCalled();
      expect(canvasSpy).not.toHaveBeenCalled();
    } finally {
      cloneSpy.mockRestore();
      canvasSpy.mockRestore();
    }
  });

  it("isolates cloned transforms and disposes only instance attachments without releasing pooled GLB resources", async () => {
    const source = await loadEc66Scene();
    const firstRig = createEc66Rig(source);
    const secondRig = createEc66Rig(source);

    firstRig.setJoints([0.4, -1.0, 0.8, -0.7, 0.5, 0.3]);
    expect(firstRig.joints[1]).not.toBe(secondRig.joints[1]);
    expect(secondRig.joints[1].rotation.y).toBeCloseTo(
      EC66_DEFAULT_JOINTS_RAD[1],
      6,
    );

    const sourceMesh = source.getObjectByProperty("isMesh", true);
    expect(sourceMesh).toBeInstanceOf(Mesh);
    const pooledGeometry = (sourceMesh as Mesh).geometry;
    const pooledGeometryDispose = vi.spyOn(pooledGeometry, "dispose");

    const attachmentMesh = firstRig.root.getObjectByName("ec66-gripper-body");
    expect(attachmentMesh).toBeInstanceOf(Mesh);
    const attachmentDispose = vi.spyOn(
      (attachmentMesh as Mesh).geometry,
      "dispose",
    );

    firstRig.dispose();
    expect(attachmentDispose).toHaveBeenCalledOnce();
    expect(pooledGeometryDispose).not.toHaveBeenCalled();
    expect(
      secondRig.toolPosition().distanceTo(secondRig.basePosition()),
    ).toBeLessThan(1.2);
    secondRig.dispose();
  });

  it("rejects non-finite joint poses atomically and throws on malformed node hierarchies", async () => {
    const source = await loadEc66Scene();
    const rig = createEc66Rig(source);
    const beforeTool = rig.toolPosition();
    expect(() => rig.setJoints([0, -1, 1, Number.NaN, 0, 0])).toThrow(
      /Invalid EC66 joint angles/,
    );
    expect(rig.toolPosition().distanceTo(beforeTool)).toBe(0);
    rig.dispose();

    source.getObjectByName("joint5")?.removeFromParent();
    expect(() => createEc66Rig(source)).toThrow(/joint5/);
  });

  it("shares one pooled GLB load, enhances materials once, and makes repeated releases idempotent", async () => {
    const pendingLoads: {
      ready: (gltf: GLTF) => void;
      failed: (error: unknown) => void;
    }[] = [];
    const loadSpy = vi
      .spyOn(GLTFLoader.prototype, "load")
      .mockImplementation((_url, onLoad, _onProgress, onError) => {
        pendingLoads.push({ ready: onLoad, failed: onError! });
      });
    const readyRigs: ReturnType<typeof createEc66Rig>[] = [];
    const failedSpy = vi.fn();
    const releaseFirst = acquireEc66Asset(
      (rig) => readyRigs.push(rig),
      failedSpy,
    );
    const releaseSecond = acquireEc66Asset(
      (rig) => readyRigs.push(rig),
      failedSpy,
    );
    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(pendingLoads).toHaveLength(1);
      const loaded = await loadEc66Gltf();
      const pooledMesh = loaded.scene.getObjectByProperty(
        "isMesh",
        true,
      ) as Mesh;
      const geometryDispose = vi.spyOn(pooledMesh.geometry, "dispose");
      pendingLoads[0].ready(loaded);

      expect(failedSpy).not.toHaveBeenCalled();
      expect(readyRigs).toHaveLength(2);
      expect(readyRigs[0].joints[0]).not.toBe(readyRigs[1].joints[0]);
      expect(loaded.scene.userData.studioEnhanced).toBe(true);

      releaseFirst();
      releaseFirst();
      expect(geometryDispose).not.toHaveBeenCalled();
      releaseSecond();
      releaseSecond();
      releaseFirst();
      expect(geometryDispose).toHaveBeenCalledOnce();
    } finally {
      releaseFirst();
      releaseSecond();
      loadSpy.mockRestore();
    }
  });

  it("guards StrictMode double-mount in gltfAssetPool and resolves CAD or fallback cleanly via useHardwareModelInstance", async () => {
    const pendingLoads: {
      ready: (gltf: GLTF) => void;
      failed: (error: unknown) => void;
    }[] = [];
    const loadSpy = vi
      .spyOn(GLTFLoader.prototype, "load")
      .mockImplementation((_url, onLoad, _onProgress, onError) => {
        pendingLoads.push({ ready: onLoad, failed: onError! });
      });
    const canvasSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const container = document.createElement("div");
    const root = createRoot(container);
    let currentInstance: HardwareModelInstance | null = null;

    function HardwareProbe({ modelId }: { modelId: HardwareModelId }) {
      currentInstance = useHardwareModelInstance(modelId);
      return null;
    }

    try {
      await act(async () => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(HardwareProbe, { modelId: "elite-es66-robot" }),
          ),
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(pendingLoads).toHaveLength(1);
      expect(currentInstance).toBeNull();
      expect(canvasSpy).not.toHaveBeenCalled();

      const loaded = await loadEc66Gltf();
      const pooledMesh = loaded.scene.getObjectByProperty(
        "isMesh",
        true,
      ) as Mesh;
      const geometryDispose = vi.spyOn(pooledMesh.geometry, "dispose");

      await act(async () => {
        pendingLoads[0].ready(loaded);
      });

      expect(currentInstance).not.toBeNull();
      expect(currentInstance!.id).toBe("elite-es66-robot");
      expect(
        currentInstance!.root.getObjectByName("ec66_zup_root"),
      ).toBeDefined();

      await act(async () => {
        root.unmount();
      });
      expect(geometryDispose).toHaveBeenCalledOnce();
    } finally {
      loadSpy.mockRestore();
      canvasSpy.mockRestore();
      container.remove();
    }
  });

  it("falls back to procedural EC66 when CAD load fails and cleanly disposes fallback on unmount", async () => {
    const pendingLoads: {
      ready: (gltf: GLTF) => void;
      failed: (error: unknown) => void;
    }[] = [];
    const loadSpy = vi
      .spyOn(GLTFLoader.prototype, "load")
      .mockImplementation((_url, onLoad, _onProgress, onError) => {
        pendingLoads.push({ ready: onLoad, failed: onError! });
      });
    const container = document.createElement("div");
    const root = createRoot(container);
    let currentInstance: HardwareModelInstance | null = null;

    function HardwareProbe({ modelId }: { modelId: HardwareModelId }) {
      currentInstance = useHardwareModelInstance(modelId);
      return null;
    }

    try {
      await act(async () => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(HardwareProbe, { modelId: "elite-es66-robot" }),
          ),
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(pendingLoads).toHaveLength(1);
      expect(currentInstance).toBeNull();

      await act(async () => {
        pendingLoads[0].failed(new Error("asset offline"));
      });

      expect(currentInstance).not.toBeNull();
      expect(currentInstance!.id).toBe("elite-es66-robot");
      expect(
        currentInstance!.root.getObjectByName("ec66_zup_root"),
      ).toBeUndefined();

      const fallbackMesh = currentInstance!.root.getObjectByProperty(
        "isMesh",
        true,
      ) as Mesh;
      const fallbackGeometryDispose = vi.spyOn(
        fallbackMesh.geometry,
        "dispose",
      );

      await act(async () => {
        root.unmount();
      });
      expect(fallbackGeometryDispose).toHaveBeenCalledOnce();
    } finally {
      loadSpy.mockRestore();
      container.remove();
    }
  });

  it("synchronously transitions usePooledGltfRig to idle when disabled and ignores retry while disabled", async () => {
    const pendingLoads: {
      ready: (gltf: GLTF) => void;
      failed: (error: unknown) => void;
    }[] = [];
    const loadSpy = vi
      .spyOn(GLTFLoader.prototype, "load")
      .mockImplementation((_url, onLoad, _onProgress, onError) => {
        pendingLoads.push({ ready: onLoad, failed: onError! });
      });
    const container = document.createElement("div");
    const root = createRoot(container);
    const observedStatuses: string[] = [];
    let latestState!: ReturnType<typeof usePooledGltfRig>;

    function RigProbe({ enabled }: { enabled: boolean }) {
      latestState = usePooledGltfRig(enabled ? acquireEc66Asset : undefined);
      observedStatuses.push(latestState.status);
      return null;
    }

    try {
      await act(async () => {
        root.render(createElement(RigProbe, { enabled: true }));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(pendingLoads).toHaveLength(1);

      const loaded = await loadEc66Gltf();
      await act(async () => {
        pendingLoads[0].ready(loaded);
      });
      expect(latestState.status).toBe("ready");

      observedStatuses.length = 0;
      await act(async () => {
        root.render(createElement(RigProbe, { enabled: false }));
      });
      expect(observedStatuses[0]).toBe("idle");
      expect(latestState.status).toBe("idle");

      await act(async () => {
        latestState.retry();
      });
      expect(latestState.status).toBe("idle");
      expect(pendingLoads).toHaveLength(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      loadSpy.mockRestore();
      container.remove();
    }
  });

  it("disposes newly created rig if ready callback throws synchronously", async () => {
    const pendingLoads: {
      ready: (gltf: GLTF) => void;
      failed: (error: unknown) => void;
    }[] = [];
    const loadSpy = vi
      .spyOn(GLTFLoader.prototype, "load")
      .mockImplementation((_url, onLoad, _onProgress, onError) => {
        pendingLoads.push({ ready: onLoad, failed: onError! });
      });
    let disposeSpy: ReturnType<typeof vi.spyOn> | undefined;
    const failedSpy = vi.fn();
    const release = acquireEc66Asset((rig) => {
      const attachmentMesh = rig.root.getObjectByName(
        "ec66-gripper-body",
      ) as Mesh;
      disposeSpy = vi.spyOn(attachmentMesh.geometry, "dispose");
      throw new Error("consumer ready failed");
    }, failedSpy);
    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(pendingLoads).toHaveLength(1);
      const loaded = await loadEc66Gltf();
      pendingLoads[0].ready(loaded);
      expect(disposeSpy).toHaveBeenCalledOnce();
      expect(failedSpy).toHaveBeenCalledOnce();
      release();
      expect(disposeSpy).toHaveBeenCalledOnce();
    } finally {
      release();
      loadSpy.mockRestore();
    }
  });
});
