import "../__fixtures__/assetIO";
import { StrictMode, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Vector2,
  WebGLRenderTarget,
  WebGLRenderer,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import {
  LaboratoryContactShadows,
  createLaboratoryContactShadows,
} from "./LaboratoryContactShadows";
import {
  CONTACT_SHADOW_EXCLUDED_USER_DATA,
  resolveQualityBudget,
  type CreviceGtaoBudget,
} from "./studio";

const fiberMock = vi.hoisted(() => ({
  state: {
    gl: null as WebGLRenderer | null,
    scene: null as Scene | null,
    camera: null as PerspectiveCamera | null,
    size: { width: 800, height: 600 },
    viewport: { dpr: 1 },
    invalidate: vi.fn(),
  },
  useFrame: vi.fn(),
}));

vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (state: typeof fiberMock.state) => unknown) =>
    selector ? selector(fiberMock.state) : fiberMock.state,
  useFrame: (...args: unknown[]) => fiberMock.useFrame(...args),
}));

const highBudget: CreviceGtaoBudget = resolveQualityBudget("high").creviceGtao!;

it("owns the final pass chain with initial pixel dimensions, avoids redundant resizes, and releases every pass", () => {
  const renderer = {
    getPixelRatio: () => 1.5,
    getSize: (size: Vector2) => size.set(800, 600),
    getContext: () => ({ isContextLost: () => false }),
  } as WebGLRenderer;
  const render = vi
    .spyOn(EffectComposer.prototype, "render")
    .mockImplementation(() => {});
  const setSizeSpy = vi.spyOn(EffectComposer.prototype, "setSize");
  const setPixelRatioSpy = vi.spyOn(EffectComposer.prototype, "setPixelRatio");
  const owner = createLaboratoryContactShadows(
    renderer,
    new Scene(),
    new PerspectiveCamera(),
    highBudget,
  );
  const composer = owner.composer;
  expect(composer.passes).toHaveLength(3);
  expect(composer.renderTarget1.samples).toBe(4);
  expect(composer.renderTarget2.samples).toBe(4);
  const aoPass = composer.passes[1] as GTAOPass;
  expect(aoPass.width).toBe(1200);
  expect(aoPass.height).toBe(900);
  expect(aoPass.blendIntensity).toBeCloseTo(0.42);
  expect(aoPass.gtaoMaterial.uniforms.radius.value).toBeCloseTo(0.095);
  expect(aoPass.gtaoMaterial.uniforms.thickness.value).toBeCloseTo(0.045);
  expect(aoPass.gtaoMaterial.defines.SAMPLES).toBe(12);
  expect(aoPass.pdSamples).toBe(12);
  expect(composer.passes[2]).toBeInstanceOf(OutputPass);

  setSizeSpy.mockClear();
  setPixelRatioSpy.mockClear();
  expect(owner.resize(800, 600, 1.5)).toBe(false);
  expect(setSizeSpy).not.toHaveBeenCalled();
  expect(setPixelRatioSpy).not.toHaveBeenCalled();

  expect(owner.resize(400, 300, 1.5)).toBe(true);
  expect(setPixelRatioSpy).not.toHaveBeenCalled();
  expect(setSizeSpy).toHaveBeenCalledTimes(1);
  expect(composer.renderTarget1.width).toBe(600);

  setSizeSpy.mockClear();
  setPixelRatioSpy.mockClear();
  expect(owner.resize(400, 300, 2)).toBe(true);
  expect(setPixelRatioSpy).toHaveBeenCalledTimes(1);
  expect(setSizeSpy).toHaveBeenCalledTimes(1);
  expect(composer.renderTarget1.width).toBe(800);
  expect(aoPass.width).toBe(800);

  owner.render(0.016);
  expect(render).toHaveBeenCalledExactlyOnceWith(0.016);

  const disposed = [
    composer.renderTarget1,
    composer.renderTarget2,
    aoPass,
    aoPass.gtaoMaterial,
    aoPass.blendMaterial,
    composer.passes[2],
  ].map((resource) => vi.spyOn(resource, "dispose"));
  owner.dispose();
  owner.dispose();
  disposed.forEach((spy) => expect(spy).toHaveBeenCalledOnce());

  setSizeSpy.mockClear();
  setPixelRatioSpy.mockClear();
  expect(owner.resize(1024, 768, 1)).toBe(false);
  expect(setSizeSpy).not.toHaveBeenCalled();
  expect(setPixelRatioSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it("normalizes non-positive initial pixel ratio and guards 0x0 resize, context loss, and owner teardown", () => {
  let lost = true;
  const renderer = {
    getPixelRatio: () => 0,
    getSize: (size: Vector2) => size.set(100, 100),
    getContext: () => ({ isContextLost: () => lost }),
  } as WebGLRenderer;
  const render = vi
    .spyOn(EffectComposer.prototype, "render")
    .mockImplementation(() => {});
  const setSizeSpy = vi.spyOn(EffectComposer.prototype, "setSize");
  const setPixelRatioSpy = vi.spyOn(EffectComposer.prototype, "setPixelRatio");
  const owner = createLaboratoryContactShadows(
    renderer,
    new Scene(),
    new PerspectiveCamera(),
    highBudget,
  );
  expect(setPixelRatioSpy).toHaveBeenCalledExactlyOnceWith(1);
  expect(owner.composer.renderTarget1.width).toBe(100);
  expect(owner.composer.renderTarget1.height).toBe(100);
  owner.render(0.016);
  expect(render).not.toHaveBeenCalled();

  lost = false;
  setSizeSpy.mockClear();
  expect(owner.resize(0, 0, 1)).toBe(true);
  expect(setSizeSpy).not.toHaveBeenCalled();
  expect(owner.composer.renderTarget1.width).toBe(100);
  expect(owner.composer.renderTarget1.height).toBe(100);
  owner.render(0.016);
  expect(render).not.toHaveBeenCalled();

  expect(owner.resize(100, 100, 1)).toBe(true);
  expect(setSizeSpy).not.toHaveBeenCalled();
  owner.render(0.016);
  expect(render).toHaveBeenCalledTimes(1);

  owner.dispose();
  owner.render(0.016);
  expect(render).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});

it("skips EffectComposer in performance and balanced qualities and enables crevice GTAO only in high quality", async () => {
  fiberMock.state.gl = {
    getPixelRatio: () => 1,
    getSize: (size: Vector2) => size.set(640, 480),
    getContext: () => ({ isContextLost: () => false }),
  } as WebGLRenderer;
  fiberMock.state.scene = new Scene();
  fiberMock.state.camera = new PerspectiveCamera();
  fiberMock.state.size = { width: 640, height: 480 };
  fiberMock.state.viewport = { dpr: 1 };
  const composerSpy = vi.spyOn(EffectComposer.prototype, "addPass");
  const updateGtaoSpy = vi.spyOn(GTAOPass.prototype, "updateGtaoMaterial");
  const updatePdSpy = vi.spyOn(GTAOPass.prototype, "updatePdMaterial");
  const composerDisposeSpy = vi.spyOn(EffectComposer.prototype, "dispose");
  const root = createRoot(document.createElement("div"));
  try {
    fiberMock.useFrame.mockClear();
    fiberMock.state.invalidate.mockClear();
    composerSpy.mockClear();
    await act(async () =>
      root.render(
        createElement(LaboratoryContactShadows, { quality: "performance" }),
      ),
    );
    expect(composerSpy).not.toHaveBeenCalled();
    expect(fiberMock.useFrame).not.toHaveBeenCalled();
    expect(fiberMock.state.invalidate).toHaveBeenCalled();

    fiberMock.useFrame.mockClear();
    fiberMock.state.invalidate.mockClear();
    composerSpy.mockClear();
    updateGtaoSpy.mockClear();
    updatePdSpy.mockClear();
    await act(async () =>
      root.render(
        createElement(LaboratoryContactShadows, { quality: "balanced" }),
      ),
    );
    expect(composerSpy).not.toHaveBeenCalled();
    expect(fiberMock.useFrame).not.toHaveBeenCalled();
    expect(fiberMock.state.invalidate).toHaveBeenCalled();

    fiberMock.useFrame.mockClear();
    composerSpy.mockClear();
    updateGtaoSpy.mockClear();
    updatePdSpy.mockClear();
    composerDisposeSpy.mockClear();
    await act(async () =>
      root.render(createElement(LaboratoryContactShadows, { quality: "high" })),
    );
    expect(composerSpy).toHaveBeenCalledTimes(3);
    expect(fiberMock.useFrame).toHaveBeenCalledTimes(1);
    expect(fiberMock.useFrame.mock.calls[0][1]).toBe(1);
    expect(updateGtaoSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        radius: 0.095,
        thickness: 0.045,
        samples: 12,
        screenSpaceRadius: false,
      }),
    );
    expect(updatePdSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        samples: 12,
      }),
    );

    fiberMock.useFrame.mockClear();
    fiberMock.state.invalidate.mockClear();
    composerSpy.mockClear();
    composerDisposeSpy.mockClear();
    await act(async () =>
      root.render(
        createElement(LaboratoryContactShadows, { quality: "balanced" }),
      ),
    );
    expect(composerSpy).not.toHaveBeenCalled();
    expect(composerDisposeSpy).toHaveBeenCalledOnce();
    expect(fiberMock.useFrame).not.toHaveBeenCalled();
    expect(fiberMock.state.invalidate).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
  }
});

it("handles React StrictMode mount, cleanup, and remount cleanly without leaking composers", async () => {
  fiberMock.state.gl = {
    getPixelRatio: () => 1,
    getSize: (size: Vector2) => size.set(640, 480),
    getContext: () => ({ isContextLost: () => false }),
  } as WebGLRenderer;
  fiberMock.state.scene = new Scene();
  fiberMock.state.camera = new PerspectiveCamera();
  fiberMock.state.size = { width: 640, height: 480 };
  fiberMock.state.viewport = { dpr: 1 };
  const addPassSpy = vi.spyOn(EffectComposer.prototype, "addPass");
  const disposeSpy = vi.spyOn(EffectComposer.prototype, "dispose");
  const renderSpy = vi
    .spyOn(EffectComposer.prototype, "render")
    .mockImplementation(() => {});
  const root = createRoot(document.createElement("div"));
  try {
    fiberMock.useFrame.mockClear();
    await act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(LaboratoryContactShadows, { quality: "high" }),
        ),
      ),
    );
    expect(addPassSpy).toHaveBeenCalledTimes(6);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    const latestFrameCallback = fiberMock.useFrame.mock.calls.at(-1)?.[0] as
      | ((state: unknown, delta: number) => void)
      | undefined;
    expect(latestFrameCallback).toBeDefined();
    latestFrameCallback?.(fiberMock.state, 0.016);
    expect(renderSpy).toHaveBeenCalledExactlyOnceWith(0.016);
  } finally {
    await act(async () => root.unmount());
    expect(disposeSpy).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  }
});

it("hides excludeFromContactShadows overlays only during GTAOPass render and restores visibility even on error", () => {
  const renderer = {
    getPixelRatio: () => 1,
    getSize: (size: Vector2) => size.set(640, 480),
    getContext: () => ({ isContextLost: () => false }),
  } as WebGLRenderer;
  const scene = new Scene();
  const geometry = new BoxGeometry(0.1, 0.1, 0.1);
  const material = new MeshBasicMaterial();
  const solidInstrument = new Mesh(geometry, material);
  const shadowPlaneOverlay = new Mesh(geometry, material);
  shadowPlaneOverlay.userData = { ...CONTACT_SHADOW_EXCLUDED_USER_DATA };
  const selectionRingGroup = new Group();
  selectionRingGroup.userData = { ...CONTACT_SHADOW_EXCLUDED_USER_DATA };
  selectionRingGroup.add(new Mesh(geometry, material));
  const preHiddenOverlay = new Mesh(geometry, material);
  preHiddenOverlay.userData = { ...CONTACT_SHADOW_EXCLUDED_USER_DATA };
  preHiddenOverlay.visible = false;
  scene.add(
    solidInstrument,
    shadowPlaneOverlay,
    selectionRingGroup,
    preHiddenOverlay,
  );

  const owner = createLaboratoryContactShadows(
    renderer,
    scene,
    new PerspectiveCamera(),
    highBudget,
  );
  const aoPass = owner.composer.passes[1] as GTAOPass;
  const readBuffer = new WebGLRenderTarget(16, 16);
  const writeBuffer = new WebGLRenderTarget(16, 16);

  const visibilityDuringRender: {
    solid: boolean;
    overlay: boolean;
    ringGroup: boolean;
    preHidden: boolean;
  }[] = [];

  const baseRenderSpy = vi
    .spyOn(GTAOPass.prototype, "render")
    .mockImplementation(() => {
      visibilityDuringRender.push({
        solid: solidInstrument.visible,
        overlay: shadowPlaneOverlay.visible,
        ringGroup: selectionRingGroup.visible,
        preHidden: preHiddenOverlay.visible,
      });
    });

  try {
    aoPass.render(renderer, writeBuffer, readBuffer, 0.016, false);
    expect(visibilityDuringRender).toEqual([
      { solid: true, overlay: false, ringGroup: false, preHidden: false },
    ]);
    expect(solidInstrument.visible).toBe(true);
    expect(shadowPlaneOverlay.visible).toBe(true);
    expect(selectionRingGroup.visible).toBe(true);
    expect(preHiddenOverlay.visible).toBe(false);

    baseRenderSpy.mockImplementationOnce(() => {
      expect(shadowPlaneOverlay.visible).toBe(false);
      expect(selectionRingGroup.visible).toBe(false);
      throw new Error("gtao pass failure");
    });

    expect(() =>
      aoPass.render(renderer, writeBuffer, readBuffer, 0.016, false),
    ).toThrow("gtao pass failure");
    expect(solidInstrument.visible).toBe(true);
    expect(shadowPlaneOverlay.visible).toBe(true);
    expect(selectionRingGroup.visible).toBe(true);
    expect(preHiddenOverlay.visible).toBe(false);
  } finally {
    owner.dispose();
    readBuffer.dispose();
    writeBuffer.dispose();
    geometry.dispose();
    material.dispose();
    vi.restoreAllMocks();
  }
});
