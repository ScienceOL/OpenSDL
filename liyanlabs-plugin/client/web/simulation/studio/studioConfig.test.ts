import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  BackSide,
  BoxGeometry,
  Color,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PMREMGenerator,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Texture,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import {
  starterRoom,
  studio516Room,
} from "../../../shared/core/environmentAsset";
import {
  CONTACT_SHADOW_EXCLUDED_USER_DATA,
  buildRoomContactShadowPlanes,
  createContactShadowBaker,
  resolveContactShadowAppearance,
} from "./BenchContactShadows";
import { buildStudioCycloramaGroup } from "./StudioCyclorama";
import {
  DEFAULT_STUDIO_BOUNDS,
  computeBoundsFromRoom,
  computeShadowFrustum,
  resolveQualityBudget,
  resolveStudioPresetConfig,
  type RenderQuality,
  type StudioPreset,
} from "./studioConfig";
import {
  createStudioSoftboxScene,
  useStudioEnvironment,
} from "./studioEnvironment";
import { STUDIO_516_ROOM_BOUNDS } from "./Studio516Bench";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolveStudioPresetConfig", () => {
  const presets: readonly StudioPreset[] = [
    "cycles",
    "clean_lab",
    "dark_showcase",
  ];

  it("configures AgX tone mapping, sRGB output, tuned exposure, and studio contrast softboxes for every preset", () => {
    for (const preset of presets) {
      for (const dark of [false, true]) {
        const config = resolveStudioPresetConfig(preset, dark);
        expect(config.toneMapping.toneMapping).toBe(AgXToneMapping);
        expect(config.toneMapping.outputColorSpace).toBe(SRGBColorSpace);
        expect(config.toneMapping.exposure).toBeGreaterThanOrEqual(0.98);
        expect(config.toneMapping.exposure).toBeLessThanOrEqual(1.05);
        expect(config.toneMapping.environmentIntensity).toBeGreaterThanOrEqual(
          0.95,
        );
        expect(config.toneMapping.environmentIntensity).toBeLessThanOrEqual(
          1.12,
        );
        expect(config.lighting.shadowBias).toBe(-0.0002);
        expect(config.lighting.shadowNormalBias).toBe(0.005);
        expect(config.lighting.shadowRadius).toBe(2.2);
        expect(config.softboxes).toHaveLength(7);
      }
    }

    const cyclesLight = resolveStudioPresetConfig("cycles", false);
    const cyclesDark = resolveStudioPresetConfig("cycles", true);
    expect(cyclesLight.backdrop.horizon).not.toBe(cyclesDark.backdrop.horizon);

    const byId = new Map(
      cyclesLight.softboxes.map((softbox) => [softbox.id, softbox]),
    );
    expect(byId.get("overhead_spec_strip")?.intensity).toBeCloseTo(4.8, 4);
    expect(byId.get("right_rear_rim_strip")?.intensity).toBeCloseTo(3.6, 4);
    expect(byId.get("left_front_key")?.intensity).toBeCloseTo(2.6, 4);
    expect(byId.get("negative_fill_left")?.color).toBe("#10151d");
    expect(byId.get("negative_fill_left")?.intensity).toBeCloseTo(1.0, 4);
    expect(byId.get("negative_fill_left")?.shape).toBe("rect");
    expect(byId.get("negative_fill_right")?.color).toBe("#10151d");
    expect(byId.get("negative_fill_right")?.intensity).toBeCloseTo(1.0, 4);
  });
});

describe("computeShadowFrustum", () => {
  it("tightly encloses RoomLayout.bounds without wasting shadow texels", () => {
    expect(DEFAULT_STUDIO_BOUNDS.min).toEqual(studio516Room.layout.bounds.min);
    expect(DEFAULT_STUDIO_BOUNDS.max).toEqual(studio516Room.layout.bounds.max);

    const config = resolveStudioPresetConfig("cycles", false);
    for (const bounds of [
      computeBoundsFromRoom(starterRoom.layout),
      STUDIO_516_ROOM_BOUNDS,
    ]) {
      const frustum = computeShadowFrustum(
        bounds,
        config.lighting.key.direction,
        config.lighting.fill.direction,
        config.lighting.rim.direction,
        0.45,
      );

      const shadowCamera = new OrthographicCamera(
        frustum.left,
        frustum.right,
        frustum.top,
        frustum.bottom,
        frustum.near,
        frustum.far,
      );
      shadowCamera.position.set(...frustum.keyPosition);
      shadowCamera.lookAt(...frustum.target);
      shadowCamera.updateMatrixWorld(true);
      shadowCamera.updateProjectionMatrix();

      for (const cornerX of [bounds.min[0], bounds.max[0]]) {
        for (const cornerY of [bounds.min[1], bounds.max[1]]) {
          for (const cornerZ of [bounds.min[2], bounds.max[2]]) {
            const projected = new Vector3(cornerX, cornerY, cornerZ).project(
              shadowCamera,
            );
            expect(projected.x).toBeGreaterThanOrEqual(-1.0);
            expect(projected.x).toBeLessThanOrEqual(1.0);
            expect(projected.y).toBeGreaterThanOrEqual(-1.0);
            expect(projected.y).toBeLessThanOrEqual(1.0);
            expect(projected.z).toBeGreaterThanOrEqual(-1.0);
            expect(projected.z).toBeLessThanOrEqual(1.0);
          }
        }
      }

      const maxDimension = Math.max(
        bounds.max[0] - bounds.min[0],
        bounds.max[1] - bounds.min[1],
        bounds.max[2] - bounds.min[2],
      );
      expect(frustum.right - frustum.left).toBeLessThan(maxDimension * 2.2);
      expect(frustum.far - frustum.near).toBeLessThan(maxDimension * 2.5);
    }
  });

  it("handles degenerate zero-volume bounds safely", () => {
    const frustum = computeShadowFrustum(
      { min: [1, 1, 1], max: [1, 1, 1] },
      [-1, 1, 1],
      [1, 1, 0],
      [0, 1, -1],
    );
    expect(frustum.right).toBeGreaterThan(0.5);
    expect(frustum.top).toBeGreaterThan(0.5);
    expect(frustum.far).toBeGreaterThan(frustum.near);
  });
});

describe("resolveQualityBudget", () => {
  it("scales shadow map, contact shadow resolution, anisotropy, and creviceGtao by quality tier", () => {
    const high = resolveQualityBudget("high");
    const balanced = resolveQualityBudget("balanced");
    const performance = resolveQualityBudget("performance");

    expect(high.shadowMapSize).toBe(2048);
    expect(balanced.shadowMapSize).toBe(2048);
    expect(performance.shadowMapSize).toBe(1024);
    expect(high.contactShadowResolution).toBeGreaterThan(
      balanced.contactShadowResolution,
    );
    expect(balanced.contactShadowResolution).toBeGreaterThan(
      performance.contactShadowResolution,
    );
    expect(high.maxAnisotropy).toBe(8);
    expect(performance.maxAnisotropy).toBe(2);
    expect(performance.creviceGtao).toBeNull();
    expect(balanced.creviceGtao).toBeNull();
    expect(high.creviceGtao).toEqual({
      radius: 0.095,
      thickness: 0.045,
      samples: 12,
      pdSamples: 12,
      blendIntensity: 0.42,
      msaaSamples: 4,
    });
  });
});

describe("studioEnvironment & contact shadows", () => {
  it("creates vertical-gradient studio dome, specular accent strips, negative-fill flags, and disposes cleanly", () => {
    const config = resolveStudioPresetConfig("cycles", false);
    const rig = createStudioSoftboxScene(
      config.softboxes,
      config.environmentDome,
    );
    expect(rig.scene.children).toHaveLength(config.softboxes.length + 1);

    const lightSurround = rig.scene.children[0] as Mesh;
    expect(lightSurround.name).toBe("studio_environment_dome");
    const lightSurroundMaterial = lightSurround.material as ShaderMaterial;
    expect(lightSurroundMaterial).toBeInstanceOf(ShaderMaterial);
    expect(lightSurroundMaterial.side).toBe(BackSide);
    expect(lightSurroundMaterial.toneMapped).toBe(false);
    expect(lightSurroundMaterial.depthWrite).toBe(false);
    const lightCeiling = lightSurroundMaterial.uniforms.uCeilingColor
      .value as Color;
    const lightHorizon = lightSurroundMaterial.uniforms.uHorizonColor
      .value as Color;
    const lightFloorBounce = lightSurroundMaterial.uniforms.uFloorBounceColor
      .value as Color;
    expect(lightCeiling.getHexString()).toBe("98a4b2");
    expect(lightHorizon.getHexString()).toBe("7c8692");
    expect(lightFloorBounce.getHexString()).toBe("5b5955");

    const darkConfig = resolveStudioPresetConfig("cycles", true);
    const darkRig = createStudioSoftboxScene(
      darkConfig.softboxes,
      darkConfig.environmentDome,
    );
    const darkSurround = darkRig.scene.children[0] as Mesh;
    const darkSurroundMaterial = darkSurround.material as ShaderMaterial;
    expect(darkSurroundMaterial).toBeInstanceOf(ShaderMaterial);
    expect(
      (
        darkSurroundMaterial.uniforms.uCeilingColor.value as Color
      ).getHexString(),
    ).toBe("475261");
    expect(
      (
        darkSurroundMaterial.uniforms.uHorizonColor.value as Color
      ).getHexString(),
    ).toBe("333c48");
    expect(
      (
        darkSurroundMaterial.uniforms.uFloorBounceColor.value as Color
      ).getHexString(),
    ).toBe("292a2c");
    darkRig.dispose();

    const overhead = rig.scene.getObjectByName(
      "softbox_overhead_spec_strip",
    ) as Mesh;
    expect(overhead).toBeInstanceOf(Mesh);
    const material = overhead.material as MeshBasicMaterial;
    expect(material.toneMapped).toBe(false);
    expect(material.color.r).toBeGreaterThan(4.0);
    expect(material.map).not.toBeNull();

    const negativeFill = rig.scene.getObjectByName(
      "softbox_negative_fill_left",
    ) as Mesh;
    expect(negativeFill).toBeInstanceOf(Mesh);
    const negativeMaterial = negativeFill.material as MeshBasicMaterial;
    expect(negativeMaterial.color.getHexString()).toBe("10151d");
    const negativeFillRight = rig.scene.getObjectByName(
      "softbox_negative_fill_right",
    ) as Mesh;
    const negativeRightMaterial =
      negativeFillRight.material as MeshBasicMaterial;
    expect(negativeRightMaterial.map).toBe(negativeMaterial.map);
    const sharedFalloffDisposeSpy = vi.spyOn(negativeMaterial.map!, "dispose");

    const disposeSpy = vi.spyOn(material, "dispose");
    rig.dispose();
    rig.dispose();
    expect(disposeSpy).toHaveBeenCalledOnce();
    expect(sharedFalloffDisposeSpy).toHaveBeenCalledOnce();
  });

  it("owns PMREM environment lifecycle, applies AgX exposure, rebakes on restore, and restores prior state", async () => {
    const scene = new Scene();
    const previousTexture = new Texture();
    scene.environment = previousTexture;
    scene.environmentIntensity = 0.5;

    const firstTarget = new WebGLRenderTarget(16, 16);
    const restoredTarget = new WebGLRenderTarget(16, 16);
    const firstDispose = vi.spyOn(firstTarget, "dispose");
    const restoredDispose = vi.spyOn(restoredTarget, "dispose");
    const fromSceneSpy = vi
      .spyOn(PMREMGenerator.prototype, "fromScene")
      .mockReturnValueOnce(firstTarget)
      .mockReturnValueOnce(restoredTarget);
    const generatorDispose = vi.spyOn(PMREMGenerator.prototype, "dispose");
    const invalidate = vi.fn();
    const onRestore = vi.fn();

    const renderer = {
      domElement: document.createElement("canvas"),
      toneMapping: ACESFilmicToneMapping,
      toneMappingExposure: 0.9,
      outputColorSpace: SRGBColorSpace,
    } as unknown as WebGLRenderer;

    function Probe({
      preset,
      quality,
    }: {
      preset: StudioPreset;
      quality?: RenderQuality;
    }) {
      useStudioEnvironment(renderer, scene, {
        preset,
        dark: false,
        quality,
        invalidate,
        onRestore,
      });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        createElement(Probe, { preset: "cycles", quality: "performance" }),
      ),
    );

    expect(fromSceneSpy).toHaveBeenCalledTimes(1);
    expect(fromSceneSpy).toHaveBeenCalledWith(
      expect.anything(),
      0.04,
      0.1,
      100,
      { size: 128 },
    );
    expect(generatorDispose).toHaveBeenCalledTimes(1);
    expect(scene.environment).toBe(firstTarget.texture);
    expect(renderer.toneMapping).toBe(AgXToneMapping);
    expect(renderer.toneMappingExposure).toBeCloseTo(1.02, 4);
    expect(renderer.outputColorSpace).toBe(SRGBColorSpace);

    await act(async () => {
      renderer.domElement.dispatchEvent(new Event("webglcontextrestored"));
    });

    expect(fromSceneSpy).toHaveBeenCalledTimes(2);
    expect(scene.environment).toBe(restoredTarget.texture);
    expect(firstDispose).toHaveBeenCalledOnce();
    expect(onRestore).toHaveBeenCalledWith(true);

    await act(async () => root.unmount());
    expect(restoredDispose).toHaveBeenCalledOnce();
    expect(scene.environment).toBe(previousTexture);
    expect(renderer.toneMapping).toBe(ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBeCloseTo(0.9, 4);
    previousTexture.dispose();
  });

  it("bakes demand contact shadows safely, hides excluded meshes, guards lost contexts, and disposes cleanly", () => {
    const baker = createContactShadowBaker({
      spec: {
        id: "benchtop",
        center: [0, -0.75],
        size: [5.55, 1.5],
        planeY: 0.8608,
        captureHeight: 0.28,
        opacity: 0.48,
        darkness: 1.55,
      },
      resolution: 256,
      blurScale: 2.0,
      shadowColor: "#0f141c",
    });

    const scene = new Scene();
    scene.background = new Color("#d5dde4");
    const excludedDome = new Mesh(
      new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial(),
    );
    excludedDome.userData.excludeFromContactShadows = true;
    scene.add(excludedDome, baker.mesh);

    let contextLost = true;
    let activeTarget: WebGLRenderTarget | null = null;
    const clearColor = new Color("#abcdef");
    let clearAlpha = 1;
    let domeVisibleDuringDepthPass = true;

    const renderCalls: number[] = [];
    const renderer = {
      shadowMap: { autoUpdate: true },
      getContext: () => ({ isContextLost: () => contextLost }),
      getRenderTarget: () => activeTarget,
      setRenderTarget: (target: WebGLRenderTarget | null) => {
        activeTarget = target;
      },
      getClearColor: (target: Color) => target.copy(clearColor),
      getClearAlpha: () => clearAlpha,
      setClearColor: (color: Color | number, alpha?: number) => {
        clearColor.set(color as number);
        if (alpha !== undefined) {
          clearAlpha = alpha;
        }
      },
      clear: vi.fn(),
      render: vi.fn((renderedScene: Scene) => {
        renderCalls.push(renderCalls.length);
        if (renderedScene === scene) {
          domeVisibleDuringDepthPass = excludedDome.visible;
        }
      }),
    } as unknown as WebGLRenderer;

    expect(baker.bake(renderer, scene)).toBe(false);
    expect(renderCalls).toHaveLength(0);
    expect(baker.renderTarget.width).toBe(256);
    expect(baker.renderTarget.height).toBeLessThan(100);
    expect(baker.renderTarget.height).toBeGreaterThanOrEqual(64);

    const frontRightSample = new Vector3(2.775, 0.9, 0.0).project(baker.camera);
    expect(frontRightSample.x).toBeCloseTo(1.0, 4);
    expect(frontRightSample.y).toBeCloseTo(1.0, 4);

    contextLost = false;
    expect(baker.bake(renderer, scene)).toBe(true);
    expect(renderCalls).toHaveLength(5);
    expect(domeVisibleDuringDepthPass).toBe(false);
    expect(excludedDome.visible).toBe(true);
    expect(baker.mesh.visible).toBe(true);
    expect(scene.overrideMaterial).toBeNull();
    expect(scene.background).toEqual(new Color("#d5dde4"));
    expect(activeTarget).toBeNull();

    const targetSpy = vi.spyOn(baker.renderTarget, "dispose");
    const blurSpy = vi.spyOn(baker.blurTarget, "dispose");
    baker.dispose();
    baker.dispose();
    expect(targetSpy).toHaveBeenCalledOnce();
    expect(blurSpy).toHaveBeenCalledOnce();
    expect(baker.bake(renderer, scene)).toBe(false);

    excludedDome.geometry.dispose();
    (excludedDome.material as MeshBasicMaterial).dispose();
  });

  it("applies dark-mode contact shadow boost consistently and marks cyclorama meshes excluded from contact shadow depth passes", () => {
    const planes = buildRoomContactShadowPlanes(studio516Room.layout);
    expect(planes.length).toBeGreaterThanOrEqual(2);
    const lightAppearance = resolveContactShadowAppearance(planes[0]!, false);
    const darkAppearance = resolveContactShadowAppearance(planes[0]!, true);
    expect(lightAppearance.color).toBe("#0f141c");
    expect(darkAppearance.color).toBe("#05070a");
    expect(darkAppearance.opacity).toBeCloseTo(
      Math.min(0.85, planes[0]!.opacity * 1.3),
      6,
    );
    expect(lightAppearance.opacity).toBeCloseTo(planes[0]!.opacity, 6);

    const config = resolveStudioPresetConfig("cycles", true);
    const cyclorama = buildStudioCycloramaGroup({
      backdrop: config.backdrop,
      roomBounds: studio516Room.layout.bounds,
      floorY: studio516Room.layout.floorY,
      radius: 24,
    });
    const taggedMeshes: Mesh[] = [];
    cyclorama.group.traverse((node) => {
      if (node instanceof Mesh) {
        taggedMeshes.push(node);
      }
    });
    expect(taggedMeshes).toHaveLength(2);
    for (const mesh of taggedMeshes) {
      expect(mesh.userData).toMatchObject(CONTACT_SHADOW_EXCLUDED_USER_DATA);
    }
    cyclorama.dispose();
  });

  it("emits one tight contact-shadow plane per bench without spanning empty aisles and fits enclosed floors to bounds", () => {
    const multiBenchPlanes = buildRoomContactShadowPlanes({
      benches: [
        {
          id: "west-bench",
          center: [-3.2, 0.89, 0.4],
          size: [0.75, 4.0],
          surfaceY: 0.89,
        },
        {
          id: "east-bench",
          center: [3.0, 0.89, 0.6],
          size: [0.76, 4.4],
          surfaceY: 0.89,
        },
      ],
      floorY: 0.04,
      bounds: { min: [-3.7, 0, -3.7], max: [3.7, 2.84, 3.7] },
      exposureStops: 0,
      environmentBufferView: 12,
      topology: "enclosed",
      lightingMode: "baked-ibl",
    });

    expect(multiBenchPlanes).toHaveLength(3);
    expect(multiBenchPlanes[0]).toMatchObject({
      id: "benchtop_west-bench",
      center: [-3.2, 0.4],
      planeY: 0.89 + 0.0008,
    });
    expect(multiBenchPlanes[0]!.size[0]).toBeCloseTo(0.87, 6);
    expect(multiBenchPlanes[0]!.size[1]).toBeCloseTo(4.12, 6);
    expect(multiBenchPlanes[1]).toMatchObject({
      id: "benchtop_east-bench",
      center: [3.0, 0.6],
      planeY: 0.89 + 0.0008,
    });
    expect(multiBenchPlanes[1]!.size[0]).toBeCloseTo(0.88, 6);
    expect(multiBenchPlanes[1]!.size[1]).toBeCloseTo(4.52, 6);
    expect(multiBenchPlanes[2]).toMatchObject({
      id: "studio_floor",
      center: [0, 0],
      planeY: 0.04 + 0.0008,
    });
    expect(multiBenchPlanes[2]!.size[0]).toBeCloseTo(7.4, 6);
    expect(multiBenchPlanes[2]!.size[1]).toBeCloseTo(7.4, 6);
  });
});
