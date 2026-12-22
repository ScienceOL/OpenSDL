import { URL as FileURL } from "node:url";
import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { Mesh, Line, Texture, MeshStandardMaterial } from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { useUr5eAsset } from "./useUr5eAsset";

async function model() {
  const bytes = readFileSync(
    new FileURL("../../assets/laboratory/ur5e/ur5e.glb", import.meta.url),
  );
  const data = new ArrayBuffer(bytes.length);
  new Uint8Array(data).set(bytes);
  return new GLTFLoader().parseAsync(data, "");
}

it("shares a load between arms, fences retry/unmount completions and releases the final owned resources", async () => {
  const requests: {
    ready: (gltf: GLTF) => void;
    failed: (error: unknown) => void;
  }[] = [];
  const load = vi
    .spyOn(GLTFLoader.prototype, "load")
    .mockImplementation((_url, ready, _progress, failed) => {
      requests.push({ ready, failed: failed! });
    });
  const root = createRoot(document.createElement("div"));
  let left!: ReturnType<typeof useUr5eAsset>,
    right!: ReturnType<typeof useUr5eAsset>;
  function Probe({ two = false }: { two?: boolean }) {
    left = useUr5eAsset();
    return two ? <Second /> : null;
  }
  function Second() {
    right = useUr5eAsset();
    return null;
  }
  try {
    await act(async () => root.render(<Probe two />));
    expect(requests).toHaveLength(1);
    await act(async () => requests[0].failed(new Error("network")));
    expect(left.status).toBe("error");
    expect(right.status).toBe("error");
    await act(async () => root.render(<Probe />));
    await act(async () => left.retry());
    expect(left.status).toBe("loading");
    const stale = await model();
    const staleDisposed = vi.spyOn(
      (stale.scene.getObjectByProperty("isMesh", true) as Mesh).geometry,
      "dispose",
    );
    await act(async () => requests[0].ready(stale));
    expect(left.status).toBe("loading");
    expect(staleDisposed).toHaveBeenCalledOnce();
    const ready = await model();
    const disposed = vi.spyOn(
      (ready.scene.getObjectByProperty("isMesh", true) as Mesh).geometry,
      "dispose",
    );
    const line = ready.scene.getObjectByProperty("isLine", true) as Line;
    const lineDisposed = vi.spyOn(line.geometry, "dispose");
    await act(async () => requests[1].ready(ready));
    await act(async () => root.render(<Probe two />));
    expect(left.status).toBe("ready");
    expect(right.status).toBe("ready");
    if (left.status !== "ready" || right.status !== "ready")
      throw new Error("Expected ready arms");
    expect(left.rig.joints[0]).not.toBe(right.rig.joints[0]);
    await act(async () => root.render(<Probe />));
    expect(disposed).not.toHaveBeenCalled();
    await act(async () => left.retry());
    expect(disposed).toHaveBeenCalledOnce();
    expect(lineDisposed).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
    const late = await model();
    const lateDisposed = vi.spyOn(
      (late.scene.getObjectByProperty("isMesh", true) as Mesh).geometry,
      "dispose",
    );
    requests[2].ready(late);
    expect(lateDisposed).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    load.mockRestore();
  }
});

it("can retry one arm while the other retains its error and closes loaded texture bitmaps on last release", async () => {
  const requests: {
    ready: (gltf: GLTF) => void;
    failed: (error: unknown) => void;
  }[] = [];
  const load = vi
    .spyOn(GLTFLoader.prototype, "load")
    .mockImplementation((_url, ready, _progress, failed) => {
      requests.push({ ready, failed: failed! });
    });
  class Bitmap {
    close = vi.fn();
  }
  vi.stubGlobal("ImageBitmap", Bitmap);
  const root = createRoot(document.createElement("div"));
  let left!: ReturnType<typeof useUr5eAsset>,
    right!: ReturnType<typeof useUr5eAsset>;
  function Pair() {
    left = useUr5eAsset();
    right = useUr5eAsset();
    return null;
  }
  try {
    await act(async () => root.render(<Pair />));
    await act(async () => requests[0].failed(new Error("network")));
    await act(async () => left.retry());
    expect(left.status).toBe("loading");
    expect(right.status).toBe("error");
    expect(requests).toHaveLength(2);
    const result = await model();
    const image = new Bitmap(),
      texture = new Texture(image as unknown as ImageBitmap);
    const mesh = result.scene.getObjectByProperty("isMesh", true) as Mesh;
    (mesh.material as MeshStandardMaterial).map = texture;
    const disposed = vi.spyOn(texture, "dispose");
    await act(async () => requests[1].ready(result));
    expect(left.status).toBe("ready");
    await act(async () => right.retry());
    expect(right.status).toBe("ready");
    expect(image.close).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    expect(image.close).toHaveBeenCalledOnce();
    expect(disposed).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    load.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("reports malformed manufacturer rigs as recoverable errors and disposes their resources", async () => {
  const requests: { ready: (gltf: GLTF) => void }[] = [];
  const load = vi
    .spyOn(GLTFLoader.prototype, "load")
    .mockImplementation((_url, ready) => {
      requests.push({ ready });
    });
  const root = createRoot(document.createElement("div"));
  let state!: ReturnType<typeof useUr5eAsset>;
  function Probe() {
    state = useUr5eAsset();
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    const malformed = await model();
    malformed.scene.getObjectByName("tool0")!.name = "missing_tool";
    const disposed = vi.spyOn(
      (malformed.scene.getObjectByProperty("isMesh", true) as Mesh).geometry,
      "dispose",
    );
    await act(async () => requests[0].ready(malformed));
    expect(state.status).toBe("error");
    expect(disposed).toHaveBeenCalledOnce();
    await act(async () => state.retry());
    const valid = await model();
    await act(async () => requests[1].ready(valid));
    expect(state.status).toBe("ready");
  } finally {
    await act(async () => root.unmount());
    load.mockRestore();
  }
});
