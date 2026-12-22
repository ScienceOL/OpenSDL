import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { Mesh, Texture } from "three";
import manifest from "../../assets/laboratory/photoreal/manifest.json";
import { laboratoryKitSource } from "../__fixtures__/laboratoryKitFixture";
import { LaboratoryKitBoundary, useLaboratoryKit } from "./LaboratoryKit";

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
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => manifest }),
  );
  io.exr.mockImplementation(async () => new Texture());
});

it("cleans up a late completed real kit without publishing after unmount", async () => {
  const result = laboratoryKitSource(),
    mesh = result.scene.getObjectByProperty("isMesh", true) as Mesh;
  const disposed = vi.spyOn(mesh.geometry, "dispose"),
    published = vi.fn();
  let complete!: (value: typeof result) => void;
  io.gltf.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  function Probe() {
    useLaboratoryKit();
    published();
    return <span>ready</span>;
  }
  const container = document.createElement("div"),
    root = createRoot(container);
  await act(async () =>
    root.render(
      <LaboratoryKitBoundary>
        <Probe />
      </LaboratoryKitBoundary>,
    ),
  );
  await act(async () => root.unmount());
  await act(async () => complete(result));
  expect(disposed).toHaveBeenCalledOnce();
  expect(published).not.toHaveBeenCalled();
});
it("preserves surrounding actions during failure and retries with one fresh load", async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  io.gltf.mockResolvedValue(laboratoryKitSource());
  const onError = vi.fn(),
    container = document.createElement("div"),
    root = createRoot(container);
  function Probe() {
    useLaboratoryKit();
    return <span>ready</span>;
  }
  try {
    await act(async () =>
      root.render(
        <>
          <aside>instrument list</aside>
          <LaboratoryKitBoundary onError={onError}>
            <Probe />
          </LaboratoryKitBoundary>
        </>,
      ),
    );
    expect(container.textContent).toContain("instrument list");
    expect(container.textContent).toContain("capsule.simulation.kitFailed");
    expect(onError).toHaveBeenCalledExactlyOnceWith("render-failed");
    await act(async () => container.querySelector("button")?.click());
    expect(container.textContent).toContain("ready");
    expect(io.gltf).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
  }
});
it("fences late errors after the host retires the scene", async () => {
  let fail!: (value: Error) => void;
  vi.mocked(fetch).mockImplementation(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const onError = vi.fn(),
    root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <LaboratoryKitBoundary onError={onError}>
        <span>ready</span>
      </LaboratoryKitBoundary>,
    ),
  );
  await act(async () => root.unmount());
  await act(async () => fail(new Error("late offline")));
  expect(onError).not.toHaveBeenCalled();
});

it("keeps a disabled localized retry action visible while its new attempt loads", async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  let complete!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  io.gltf.mockResolvedValue(laboratoryKitSource());
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <LaboratoryKitBoundary>
          <span>ready</span>
        </LaboratoryKitBoundary>,
      ),
    );
    const retry = container.querySelector<HTMLButtonElement>("button")!;
    await act(async () => retry.click());
    expect(container.querySelector("button")).toBe(retry);
    expect(retry.disabled).toBe(true);
    expect(container.textContent).toContain("capsule.simulation.kitLoading");
    await act(async () =>
      complete({ ok: true, json: async () => manifest } as Response),
    );
    expect(container.textContent).toContain("ready");
  } finally {
    await act(async () => root.unmount());
  }
});
