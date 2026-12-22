import { URL as FileURL } from "node:url";
import "../__fixtures__/assetIO";
import { beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  BoxGeometry,
  Mesh,
  MeshStandardMaterial,
  Texture,
  LinearSRGBColorSpace,
  Box3,
  Group,
  Vector2,
  FloatType,
  ShaderLib,
  ShaderChunk,
  type WebGLRenderer,
} from "three";
import manifest from "../../assets/laboratory/photoreal/manifest.json";
import { laboratoryKitSource } from "../__fixtures__/laboratoryKitFixture";
import { loadLaboratoryKit } from "./laboratoryKitResources";

const io = vi.hoisted(() => ({ gltf: vi.fn(), exr: vi.fn() }));
vi.mock("three/examples/jsm/loaders/GLTFLoader.js", () => ({
  GLTFLoader: class {
    loadAsync = io.gltf;
  },
}));
vi.mock("three/examples/jsm/loaders/EXRLoader.js", () => ({
  EXRLoader: class {
    loadAsync = io.exr;
  },
}));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => structuredClone(manifest),
    }),
  );
  io.exr.mockImplementation(async () => new Texture());
});

it("shares immutable resources, restores authored child names and converts baked radiance to irradiance", async () => {
  const scene = laboratoryKitSource().scene;
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  const kit = await loadLaboratoryKit();
  const first = kit.clonePart("loading_top"),
    second = kit.clonePart("loading_top");
  const a = first.getObjectByProperty("isMesh", true) as Mesh<
      BoxGeometry,
      MeshStandardMaterial
    >,
    b = second.getObjectByProperty("isMesh", true) as typeof a;
  expect(a).not.toBe(b);
  expect(a.geometry).toBe(b.geometry);
  expect(a.material).toBe(b.material);
  expect(a.name).toBe("display_surface");
  expect(scene.getObjectByName("loading_top")?.children[0].name).toBe(
    "display_surface_3",
  );
  expect(a.material.lightMap?.channel).toBe(1);
  expect(a.material.lightMap?.colorSpace).toBe(LinearSRGBColorSpace);
  const lightmap = a.material.lightMap!;
  lightmap.updateMatrix();
  // Blender UV=(.2,.7) is exported as glTF UV=(.2,.3); EXRLoader's
  // output data is bottom-up, so the lightmap lookup must restore Blender V.
  const lookup = new Vector2(0.2, 0.3).applyMatrix3(lightmap.matrix);
  expect(lookup.x).toBeCloseTo(0.2);
  expect(lookup.y).toBeCloseTo(0.7);
  expect(a.material.lightMapIntensity).toBeCloseTo(Math.PI);
  expect(
    kit.clonePart("rear_wall").getObjectByName("Window glazing")?.castShadow,
  ).toBe(false);
  const moving = kit
    .clonePart("instrument_stirrer")
    .getObjectByName("stirring_bar") as Mesh<BoxGeometry, MeshStandardMaterial>;
  expect(moving.castShadow).toBe(true);
  expect(moving.material.lightMap).toBeNull();
  const disposed = vi.spyOn(a.geometry, "dispose"),
    mapDisposed = vi.spyOn(a.material.lightMap!, "dispose"),
    envDisposed = vi.spyOn(kit.environment, "dispose");
  kit.dispose();
  kit.dispose();
  expect(disposed).toHaveBeenCalledOnce();
  expect(mapDisposed).toHaveBeenCalledOnce();
  expect(envDisposed).toHaveBeenCalledOnce();
  expect(() => kit.clonePart("loading_top")).toThrow();
});

it("rejects an incomplete manifest before requesting GPU assets", async () => {
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({ ...manifest, groups: ["loading_top"] }),
  } as Response);
  await expect(loadLaboratoryKit()).rejects.toThrow();
  expect(io.gltf).not.toHaveBeenCalled();
});
it("rejects missing geometry and releases every completed load", async () => {
  const scene = laboratoryKitSource().scene;
  scene.remove(scene.getObjectByName("rear_wall")!);
  const mesh = scene.getObjectByProperty("isMesh", true) as Mesh,
    disposed = vi.spyOn(mesh.geometry, "dispose");
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  await expect(loadLaboratoryKit()).rejects.toThrow();
  expect(disposed).toHaveBeenCalledOnce();
});
it("rejects a missing static material lightmap", async () => {
  const scene = laboratoryKitSource().scene;
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({ ...manifest, lightmaps: manifest.lightmaps.slice(1) }),
  } as Response);
  await expect(loadLaboratoryKit()).rejects.toThrow(/lightmap/i);
});
it("waits for late IO after another texture fails, then releases it", async () => {
  const scene = laboratoryKitSource().scene;
  const environment = new Texture(),
    dispose = vi.spyOn(environment, "dispose");
  let complete!: (value: Texture) => void;
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  io.exr.mockImplementation((url: string) =>
    url.endsWith("environment.exr")
      ? new Promise<Texture>((resolve) => {
          complete = resolve;
        })
      : Promise.reject(new Error("image unavailable")),
  );
  const pending = loadLaboratoryKit();
  await vi.waitFor(() => expect(complete).toBeDefined());
  complete(environment);
  await expect(pending).rejects.toThrow();
  expect(dispose).toHaveBeenCalledOnce();
});

it("loads the committed GLB through the installed loader's real geometry/material path", async () => {
  const bytes = readFileSync(
    new FileURL("../../assets/laboratory/photoreal/kit.glb", import.meta.url),
  );
  const jsonLength = bytes.readUInt32LE(12),
    binaryStart = 20 + jsonLength;
  const data = JSON.parse(bytes.subarray(20, binaryStart).toString()) as {
    materials: {
      normalTexture?: unknown;
      occlusionTexture?: unknown;
      emissiveTexture?: unknown;
      pbrMetallicRoughness?: {
        baseColorTexture?: unknown;
        metallicRoughnessTexture?: unknown;
      };
    }[];
  };
  // Image decoding is IO. Preserve the actual nodes, extras, geometry, UVs,
  // optical parameters and material names while omitting only embedded maps.
  for (const material of data.materials) {
    delete material.normalTexture;
    delete material.occlusionTexture;
    delete material.emissiveTexture;
    if (material.pbrMetallicRoughness) {
      delete material.pbrMetallicRoughness.baseColorTexture;
      delete material.pbrMetallicRoughness.metallicRoughnessTexture;
    }
  }
  const json = Buffer.from(JSON.stringify(data)),
    jsonSize = Math.ceil(json.length / 4) * 4;
  const binary = bytes.subarray(binaryStart + 8),
    rebuilt = Buffer.alloc(28 + jsonSize + binary.length);
  rebuilt.writeUInt32LE(0x46546c67, 0);
  rebuilt.writeUInt32LE(2, 4);
  rebuilt.writeUInt32LE(rebuilt.length, 8);
  rebuilt.writeUInt32LE(jsonSize, 12);
  rebuilt.writeUInt32LE(0x4e4f534a, 16);
  rebuilt.fill(0x20, 20, 20 + jsonSize);
  json.copy(rebuilt, 20);
  rebuilt.writeUInt32LE(binary.length, 20 + jsonSize);
  rebuilt.writeUInt32LE(0x004e4942, 24 + jsonSize);
  binary.copy(rebuilt, 28 + jsonSize);
  const buffer = new ArrayBuffer(rebuilt.length);
  new Uint8Array(buffer).set(rebuilt);
  const actual = await vi.importActual<
    typeof import("three/examples/jsm/loaders/GLTFLoader.js")
  >("three/examples/jsm/loaders/GLTFLoader.js");
  const gltf = await new actual.GLTFLoader().parseAsync(buffer, "");
  io.gltf.mockResolvedValue(gltf);
  const kit = await loadLaboratoryKit(),
    top = kit.clonePart("loading_top");
  expect(top).toBeInstanceOf(Group);
  const bounds = new Box3().setFromObject(top);
  expect(bounds.max.y).toBeCloseTo(0);
  expect(bounds.min.y).toBeCloseTo(-0.08);
  expect(
    kit.clonePart("instrument_stirrer").getObjectByName("stirring_bar"),
  ).toBeDefined();
  expect(
    kit.clonePart("instrument_valve").getObjectByName("valve_handle"),
  ).toBeDefined();
  expect(
    kit.clonePart("instrument_generic").getObjectByName("display_surface"),
  ).toBeDefined();
  // Trace actual committed UV1 through the runtime transform into actual EXR
  // pixels. Expected lookup reconstructs Blender's original UV from glTF's V.
  const exrModule = await vi.importActual<
    typeof import("three/examples/jsm/loaders/EXRLoader.js")
  >("three/examples/jsm/loaders/EXRLoader.js");
  const exrBytes = readFileSync(
    new FileURL(
      "../../assets/laboratory/photoreal/rear_wall.exr",
      import.meta.url,
    ),
  );
  const exrBuffer = new ArrayBuffer(exrBytes.length);
  new Uint8Array(exrBuffer).set(exrBytes);
  const decoded = new exrModule.EXRLoader()
    .setDataType(FloatType)
    .parse(exrBuffer);
  const rear = kit.clonePart("rear_wall");
  let samples = 0,
    differentRows = 0;
  rear.traverse((node) => {
    if (
      !(node instanceof Mesh) ||
      !(node.material instanceof MeshStandardMaterial) ||
      !node.material.lightMap
    )
      return;
    const map = node.material.lightMap;
    map.updateMatrix();
    const uv = node.geometry.getAttribute("uv1");
    const read = (u: number, v: number) => {
      const x = Math.min(decoded.width - 1, Math.floor(u * decoded.width));
      const y = Math.min(decoded.height - 1, Math.floor(v * decoded.height));
      return decoded.data[(y * decoded.width + x) * 4];
    };
    for (let index = 0; index < uv.count; index++) {
      const u = uv.getX(index),
        v = uv.getY(index);
      const lookup = new Vector2(u, v).applyMatrix3(map.matrix);
      const expected = read(u, 1 - v);
      expect(read(lookup.x, lookup.y)).toBe(expected);
      if (expected !== read(u, v)) differentRows++;
      samples++;
    }
  });
  expect(samples).toBeGreaterThan(100);
  expect(differentRows).toBeGreaterThan(100);
  expect(kit.environment.repeat.y).toBe(1);
  kit.dispose();
});

it("owns realtime layout material clones without retiring shared GPU resources", async () => {
  const scene = laboratoryKitSource().scene;
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  const kit = await loadLaboratoryKit();
  const baked = kit.clonePart("rear_wall");
  const realtime = kit.clonePart("rear_wall", "realtime");
  const a = baked.getObjectByProperty("isMesh", true) as Mesh<
    BoxGeometry,
    MeshStandardMaterial
  >;
  const b = realtime.getObjectByProperty("isMesh", true) as typeof a;
  expect(a.material.lightMap).not.toBeNull();
  expect(b.material).not.toBe(a.material);
  expect(b.material.lightMap).toBeNull();
  expect(b.geometry).toBe(a.geometry);
  const realtimeShader = { ...ShaderLib.physical } as Parameters<
    typeof b.material.onBeforeCompile
  >[0];
  b.material.onBeforeCompile(realtimeShader, {} as WebGLRenderer);
  expect(realtimeShader.fragmentShader).toBe(ShaderLib.physical.fragmentShader);
  const ownDispose = vi.spyOn(b.material, "dispose");
  const sharedDispose = vi.spyOn(a.material, "dispose");
  const geometryDispose = vi.spyOn(a.geometry, "dispose");
  realtime.dispose();
  realtime.dispose();
  expect(ownDispose).toHaveBeenCalledOnce();
  expect(sharedDispose).not.toHaveBeenCalled();
  expect(geometryDispose).not.toHaveBeenCalled();
  kit.dispose();
});

it("suppresses only environment diffuse in the installed Three physical shader for baked receivers", async () => {
  const scene = laboratoryKitSource().scene;
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  const kit = await loadLaboratoryKit();
  const mesh = kit
    .clonePart("rear_wall")
    .getObjectByProperty("isMesh", true) as Mesh<
    BoxGeometry,
    MeshStandardMaterial
  >;
  const shader = { ...ShaderLib.physical } as Parameters<
    typeof mesh.material.onBeforeCompile
  >[0];
  mesh.material.onBeforeCompile(shader, {} as WebGLRenderer);
  const physical = ShaderChunk.lights_physical_pars_fragment;
  const expected = physical.replace(
    "reflectedLight.indirectDiffuse += indirectDiffuse;",
    "#ifndef USE_LIGHTMAP\n\treflectedLight.indirectDiffuse += indirectDiffuse;\n\t#endif",
  );
  expect(expected).not.toBe(physical);
  expect(shader.fragmentShader).toContain(expected);
  expect(shader.fragmentShader).toContain("#include <lights_fragment_maps>");
  expect(shader.fragmentShader).toContain("#include <lights_fragment_end>");
  kit.dispose();
});

it("rejects one island borrowing another island's valid atlas", async () => {
  const scene = laboratoryKitSource().scene;
  io.gltf.mockResolvedValue({ scene, scenes: [scene] });
  const wrong = structuredClone(manifest);
  const entry = wrong.lightmaps.find((map) =>
    map.material.startsWith("preparation_base__"),
  )!;
  entry.path = "loading_base.exr";
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => wrong,
  } as Response);
  await expect(loadLaboratoryKit()).rejects.toThrow(/atlas ownership/i);
});
