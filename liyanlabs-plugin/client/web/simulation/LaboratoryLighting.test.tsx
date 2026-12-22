import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  PMREMGenerator,
  Scene,
  Texture,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { useLaboratoryEnvironment } from "./LaboratoryLighting";

beforeEach(() => {
  vi.restoreAllMocks();
});

it("owns PMREM output, applies one photographic exposure and restores the prior renderer state", async () => {
  const scene = new Scene(),
    previous = new Texture(),
    source = new Texture(),
    target = new WebGLRenderTarget(16, 16),
    environment = target.texture;
  scene.background = previous;
  scene.backgroundBlurriness = 0.2;
  scene.backgroundIntensity = 0.7;
  scene.environment = previous;
  scene.environmentIntensity = 0.8;
  const renderer = {
    domElement: document.createElement("canvas"),
    toneMapping: ACESFilmicToneMapping,
    toneMappingExposure: 1.2,
  } as WebGLRenderer;
  const disposed = vi.spyOn(target, "dispose"),
    generate = vi
      .spyOn(PMREMGenerator.prototype, "fromEquirectangular")
      .mockReturnValue(target),
    generatorDispose = vi.spyOn(PMREMGenerator.prototype, "dispose");
  function Probe() {
    useLaboratoryEnvironment(renderer, scene, source);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  expect(generate).toHaveBeenCalledExactlyOnceWith(source);
  expect(generatorDispose).toHaveBeenCalledOnce();
  expect(scene.environment).toBe(environment);
  expect(scene.background).toBe(environment);
  expect(scene.backgroundBlurriness).toBe(1);
  expect(scene.backgroundIntensity).toBe(1);
  expect(renderer.toneMapping).toBe(AgXToneMapping);
  expect(renderer.toneMappingExposure).toBe(0.25);
  await act(async () => root.unmount());
  expect(disposed).toHaveBeenCalledOnce();
  expect(scene.environment).toBe(previous);
  expect(scene.background).toBe(previous);
  expect(scene.backgroundBlurriness).toBe(0.2);
  expect(scene.backgroundIntensity).toBe(0.7);
  expect(scene.environmentIntensity).toBe(0.8);
  expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
  expect(renderer.toneMappingExposure).toBe(1.2);
});
it("releases its old target without clobbering a newer scene owner", async () => {
  const scene = new Scene(),
    source = new Texture(),
    target = new WebGLRenderTarget(16, 16),
    disposed = vi.spyOn(target, "dispose");
  const renderer = {
    domElement: document.createElement("canvas"),
    toneMapping: ACESFilmicToneMapping,
    toneMappingExposure: 1,
  } as WebGLRenderer;
  vi.spyOn(PMREMGenerator.prototype, "fromEquirectangular").mockReturnValue(
    target,
  );
  function Probe() {
    useLaboratoryEnvironment(renderer, scene, source);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  const newer = new Texture();
  scene.environment = newer;
  scene.background = newer;
  scene.backgroundBlurriness = 0.3;
  scene.environmentIntensity = 0.6;
  renderer.toneMappingExposure = 0.5;
  renderer.domElement.dispatchEvent(new Event("webglcontextrestored"));
  await act(async () => root.unmount());
  expect(disposed).toHaveBeenCalledOnce();
  expect(scene.environment).toBe(newer);
  expect(scene.background).toBe(newer);
  expect(scene.backgroundBlurriness).toBe(0.3);
  expect(scene.environmentIntensity).toBe(0.6);
  expect(renderer.toneMappingExposure).toBe(0.5);
});

it("rebakes lost PMREM contents from the retained EXR when the context is restored", async () => {
  const scene = new Scene(),
    source = new Texture(),
    first = new WebGLRenderTarget(16, 16),
    restored = new WebGLRenderTarget(16, 16);
  const firstDisposed = vi.spyOn(first, "dispose"),
    restoredDisposed = vi.spyOn(restored, "dispose");
  const generate = vi
    .spyOn(PMREMGenerator.prototype, "fromEquirectangular")
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(restored);
  const renderer = {
    domElement: document.createElement("canvas"),
    toneMapping: ACESFilmicToneMapping,
    toneMappingExposure: 1,
  } as WebGLRenderer;
  function Probe() {
    useLaboratoryEnvironment(renderer, scene, source);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  await act(async () =>
    renderer.domElement.dispatchEvent(new Event("webglcontextrestored")),
  );
  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls[1][0]).toBe(source);
  expect(scene.environment).toBe(restored.texture);
  expect(scene.background).toBe(restored.texture);
  expect(firstDisposed).toHaveBeenCalledOnce();
  expect(restoredDisposed).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  expect(restoredDisposed).toHaveBeenCalledOnce();
  renderer.domElement.dispatchEvent(new Event("webglcontextrestored"));
  expect(generate).toHaveBeenCalledTimes(2);
});

it("contains a failed restore bake, publishes failure and keeps the old target owned until retry or teardown", async () => {
  const scene = new Scene(),
    source = new Texture(),
    target = new WebGLRenderTarget(16, 16);
  const disposed = vi.spyOn(target, "dispose"),
    restored = vi.fn();
  const generate = vi
    .spyOn(PMREMGenerator.prototype, "fromEquirectangular")
    .mockReturnValueOnce(target)
    .mockImplementationOnce(() => {
      throw new Error("GPU rebake failed");
    })
    .mockReturnValueOnce(new WebGLRenderTarget(16, 16));
  const generatorDisposed = vi.spyOn(PMREMGenerator.prototype, "dispose");
  const renderer = {
    domElement: document.createElement("canvas"),
    toneMapping: ACESFilmicToneMapping,
    toneMappingExposure: 1,
  } as WebGLRenderer;
  function Probe() {
    useLaboratoryEnvironment(renderer, scene, source, restored);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  await act(async () =>
    renderer.domElement.dispatchEvent(new Event("webglcontextrestored")),
  );
  expect(restored).toHaveBeenCalledExactlyOnceWith(false);
  expect(scene.environment).toBe(target.texture);
  expect(disposed).not.toHaveBeenCalled();
  expect(generatorDisposed).toHaveBeenCalledTimes(2);
  await act(async () =>
    renderer.domElement.dispatchEvent(new Event("webglcontextrestored")),
  );
  expect(restored).toHaveBeenLastCalledWith(true);
  expect(disposed).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  renderer.domElement.dispatchEvent(new Event("webglcontextrestored"));
  expect(generate).toHaveBeenCalledTimes(3);
});
