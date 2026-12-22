import { createHash, webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { BoxGeometry, Mesh, Group } from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { afterEach, expect, it, vi } from "vitest";
import { configureAssets } from "../assets";
import { configureGltfLoader } from "./gltfAssetPool";
import { useSimulationAsset } from "./useSimulationAsset";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("reads the local immutable model before the registry and refuses tampered bytes before decoding", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const bytes = new Uint8Array([1, 2, 3]);
  const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  const local = vi.fn<() => Promise<Uint8Array>>().mockResolvedValue(bytes);
  const remote = vi
    .fn()
    .mockResolvedValue({ ok: true, arrayBuffer: async () => bytes.buffer });
  vi.stubGlobal("fetch", remote);
  const lifetime = new AbortController();
  configureAssets(vi.fn(), lifetime.signal, local);
  const scene = new Group();
  scene.add(new Mesh(new BoxGeometry()));
  const parse = vi.spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue({
    scene,
    scenes: [scene],
    parser: { json: { materials: [] } },
  } as unknown as GLTF);
  const root = createRoot(document.createElement("div"));
  let current!: ReturnType<typeof useSimulationAsset>;
  function Probe({ id, placed = true }: { id: string; placed?: boolean }) {
    current = useSimulationAsset(
      id,
      digest,
      placed ? undefined : "https://hub.example/model.glb",
    );
    return null;
  }
  async function until(status: string) {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2));
      });
      expect(current.status).toBe(status);
    });
  }
  try {
    await act(() => root.render(<Probe id="one" />));
    await until("ready");
    expect(parse).toHaveBeenCalledTimes(1);
    expect(remote).not.toHaveBeenCalled();
    local.mockResolvedValue(new Uint8Array([4]));
    await act(() => root.render(<Probe id="two" />));
    await until("error");
    expect(parse).toHaveBeenCalledTimes(1);
    expect(remote).not.toHaveBeenCalled();
    local.mockResolvedValue(bytes);
    await act(() => current.retry());
    await until("ready");
    expect(remote).not.toHaveBeenCalled();
    expect(parse).toHaveBeenCalledTimes(2);
    const localReads = local.mock.calls.length;
    await act(() => root.render(<Probe id="catalog" placed={false} />));
    await until("ready");
    expect(local.mock.calls).toHaveLength(localReads);
    expect(remote).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    lifetime.abort();
  }
});

it("reconstructs a scene GLB from the selected Runner even without a Hub URL", async () => {
  const { scenePreviewReader } = await import("../../shared/scenePreview");
  const size = 256 * 1024 * 2 + 17;
  const expected = Uint8Array.from(
    { length: size },
    (_unused, index) => index % 239,
  );
  const read = vi.fn(async ({ offset }: { offset: number }) => {
    const chunk = expected.subarray(offset, offset + 256 * 1024);
    const nextOffset = offset + chunk.byteLength;
    return {
      data_base64: Buffer.from(chunk).toString("base64"),
      total_size: size,
      next_offset: nextOffset,
      eof: nextOffset >= size,
    };
  });
  const result = await scenePreviewReader(read)(
    "room",
    "preview",
    new AbortController().signal,
  );
  expect(Buffer.compare(result, expected)).toBe(0);
  expect(read.mock.calls.map(([request]) => request.offset)).toEqual([
    0, 262144, 524288,
  ]);
});

it("allows scene previews up to 32 MiB and rejects payloads above the 32 MiB limit", async () => {
  const { SCENE_PREVIEW_BYTE_LIMIT, scenePreviewReader } = await import(
    "../../shared/scenePreview"
  );
  expect(SCENE_PREVIEW_BYTE_LIMIT).toBe(32 * 1024 * 1024);

  const oversizedRead = vi.fn(async () => ({
    data_base64: Buffer.from([1, 2, 3, 4]).toString("base64"),
    total_size: SCENE_PREVIEW_BYTE_LIMIT + 1,
    next_offset: 4,
    eof: false,
  }));
  await expect(
    scenePreviewReader(oversizedRead)(
      "room",
      "preview",
      new AbortController().signal,
    ),
  ).rejects.toThrow("Invalid scene preview size");
});

it("wires MeshoptDecoder onto GLTFLoader before decoding", () => {
  const loader = new GLTFLoader();
  const meshoptSpy = vi.spyOn(loader, "setMeshoptDecoder");
  configureGltfLoader(loader);
  if (MeshoptDecoder.supported) {
    expect(meshoptSpy).toHaveBeenCalledExactlyOnceWith(MeshoptDecoder);
  }
});

it("isolates Hub failures from the authorized Runner load of the same digest", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const bytes = new Uint8Array([8, 9, 10]);
  const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  const local = vi.fn().mockResolvedValue(bytes);
  let rejectHub!: (error: Error) => void;
  const remote = vi.fn(
    () =>
      new Promise((_resolve, reject) => {
        rejectHub = reject;
      }),
  );
  vi.stubGlobal("fetch", remote);
  const lifetime = new AbortController();
  configureAssets(vi.fn(), lifetime.signal, local);
  const scene = new Group();
  const parse = vi.spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue({
    scene,
    scenes: [scene],
    parser: { json: { materials: [] } },
  } as unknown as GLTF);

  const status = new Map<string, string>();
  const root = createRoot(document.createElement("div"));
  function Probe({ name, url }: { name: string; url?: string }) {
    status.set(name, useSimulationAsset("installed", digest, url).status);
    return null;
  }
  try {
    await act(() =>
      root.render(
        <>
          <Probe name="catalog" url="https://hub.example/model.glb" />
          <Probe name="saved" />
          <Probe name="saved copy" />
        </>,
      ),
    );
    await act(() => rejectHub(new Error("Hub unavailable")));
    await vi.waitFor(() =>
      expect([...status.values()]).toEqual(["error", "ready", "ready"]),
    );
    expect(remote).toHaveBeenCalledOnce();
    expect(local).toHaveBeenCalledExactlyOnceWith(
      "installed",
      digest,
      expect.any(AbortSignal),
    );
    expect(parse).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
    lifetime.abort();
  }
});

it("transitions immediately to loading when digest changes for the same identity", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const firstBytes = new Uint8Array([1, 2, 3, 4]);
  const firstDigest =
    "sha256:" + createHash("sha256").update(firstBytes).digest("hex");
  const secondBytes = new Uint8Array([5, 6, 7, 8]);
  const secondDigest =
    "sha256:" + createHash("sha256").update(secondBytes).digest("hex");

  let resolveSecond!: (bytes: Uint8Array) => void;
  const local = vi
    .fn<(manifest: string, digest: string) => Promise<Uint8Array>>()
    .mockImplementationOnce(async () => firstBytes)
    .mockImplementationOnce(
      () =>
        new Promise<Uint8Array>((resolve) => {
          resolveSecond = resolve;
        }),
    );
  const lifetime = new AbortController();
  configureAssets(vi.fn(), lifetime.signal, local);
  const firstScene = new Group();
  const secondScene = new Group();
  vi.spyOn(GLTFLoader.prototype, "parseAsync")
    .mockResolvedValueOnce({
      scene: firstScene,
      scenes: [firstScene],
      parser: { json: { materials: [] } },
    } as unknown as GLTF)
    .mockResolvedValueOnce({
      scene: secondScene,
      scenes: [secondScene],
      parser: { json: { materials: [] } },
    } as unknown as GLTF);

  const observedStatuses: string[] = [];
  let current!: ReturnType<typeof useSimulationAsset>;
  function Probe({ activeDigest }: { activeDigest: string }) {
    current = useSimulationAsset("same-instrument", activeDigest);
    observedStatuses.push(`${activeDigest}:${current.status}`);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe activeDigest={firstDigest} />));
    await vi.waitFor(() => expect(current.status).toBe("ready"));
    observedStatuses.length = 0;

    await act(() => root.render(<Probe activeDigest={secondDigest} />));
    expect(observedStatuses[0]).toBe(`${secondDigest}:loading`);
    expect(current.status).toBe("loading");

    await act(async () => {
      resolveSecond(secondBytes);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(current.status).toBe("ready"));
  } finally {
    await act(() => root.unmount());
    lifetime.abort();
  }
});
