import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Canvas, type RootState } from "@react-three/fiber";
import { afterEach, expect, it, vi } from "vitest";
import {
  DirectionalLight,
  PMREMGenerator,
  SpotLight,
  Texture,
  WebGLRenderTarget,
  Vector3,
  Mesh,
  MeshStandardMaterial,
  type WebGLRenderer,
} from "three";
import { laboratoryKitSource } from "../__fixtures__/laboratoryKitFixture";
import manifest from "../../assets/laboratory/photoreal/manifest.json";
import { LaboratoryKitBoundary } from "./LaboratoryKit";
import { LaboratoryLighting } from "./LaboratoryLighting";
import { LabEnvironment } from "./LabEnvironment";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("three/examples/jsm/loaders/GLTFLoader.js", () => ({
  GLTFLoader: class {
    async loadAsync() {
      return laboratoryKitSource();
    }
  },
}));
vi.mock("three/examples/jsm/loaders/EXRLoader.js", () => ({
  EXRLoader: class {
    async loadAsync() {
      return new Texture();
    }
  },
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  [1280, 650, 1024],
  [390, 320, 512],
  [390, 844, 512],
])(
  "emits six shadowed ceiling lights attached to the visible fixtures at %sx%s",
  async (width, height, ceilingMapSize) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: height,
      right: width,
      width,
      height,
      toJSON: () => ({}),
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(
      width,
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
      height,
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: () => void) {}
        observe() {
          queueMicrotask(() => this.callback());
        }
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => manifest }),
    );
    vi.spyOn(
      PMREMGenerator.prototype,
      "fromEquirectangular",
    ).mockImplementation(() => new WebGLRenderTarget(16, 16));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let state: RootState | undefined;
    // GPU calls and asset IO are the seams. Reconciliation, room, targets and lights are real.
    const gl = {
      domElement: document.createElement("canvas"),
      render: () => {},
      setSize: () => {},
      setPixelRatio: () => {},
      renderLists: { dispose: () => {} },
      forceContextLoss: () => {},
      xr: { addEventListener: () => {}, removeEventListener: () => {} },
    } as unknown as WebGLRenderer;
    try {
      await act(async () =>
        root.render(
          <LaboratoryKitBoundary>
            <Canvas
              resize={{ debounce: 0 }}
              frameloop="never"
              gl={gl}
              onCreated={(value) => {
                state = value;
              }}
            >
              <LaboratoryLighting entities={[]} onRestore={() => {}} />
              <LabEnvironment entities={[]} dark={false} showGrid={false} />
            </Canvas>
          </LaboratoryKitBoundary>,
        ),
      );
      expect(state).toBeDefined();
      const lights: SpotLight[] = [];
      const fixtures: number[][] = [];
      let daylight: DirectionalLight | undefined;
      state!.scene.traverse((node) => {
        // R3F's Node CJS entry and the fixture's ESM entry use different constructors.
        if ((node as SpotLight).isSpotLight) lights.push(node as SpotLight);
        if ((node as DirectionalLight).isDirectionalLight)
          daylight = node as DirectionalLight;
        if (
          node.name === "ceiling_panel" &&
          node.parent?.name !== "ceiling_panel"
        )
          fixtures.push(node.position.toArray());
      });
      state!.scene.updateMatrixWorld(true);
      for (const [index, kind] of [
        "loading",
        "preparation",
        "reaction",
        "analysis",
      ].entries()) {
        const root = state!.scene.getObjectByName(`${kind}_base`)!;
        const position = root.getWorldPosition(new Vector3());
        expect(position.toArray()).toEqual([
          index % 2 === 0 ? -2.2 : 2.2,
          -0.94,
          index < 2 ? -1.7 : 1.7,
        ]);
        const mesh = root.getObjectByProperty("isMesh", true) as Mesh<
          import("three").BufferGeometry,
          MeshStandardMaterial
        >;
        expect(mesh.material.name.startsWith(`${kind}_base__`)).toBe(true);
        expect(mesh.material.lightMap).not.toBeNull();
      }
      for (const name of ["floor", "ceiling_structure", "exterior"])
        expect(state!.scene.getObjectByName(name)).toBeDefined();
      expect(lights).toHaveLength(6);
      expect(fixtures).toHaveLength(6);
      for (const light of lights) {
        expect(light.castShadow).toBe(true);
        expect(light.shadow.mapSize.toArray()).toEqual([
          ceilingMapSize,
          ceilingMapSize,
        ]);
        expect(light.target.parent).not.toBeNull();
        expect(light.target.position.y).toBe(0);
        expect(Math.abs(light.target.position.x)).toBeGreaterThanOrEqual(0.899);
        expect(Math.abs(light.target.position.x)).toBeLessThanOrEqual(3.5);
        expect(
          Math.abs(light.target.position.z + 1.7) <= 0.9 ||
            Math.abs(light.target.position.z - 1.7) <= 0.9,
        ).toBe(true);
        expect(
          fixtures.some(
            ([x, y, z]) =>
              x === light.position.x &&
              z === light.position.z &&
              Math.abs(y - light.position.y - 0.04) < 1e-9,
          ),
        ).toBe(true);
      }
      expect(daylight?.castShadow).toBe(true);
      expect(daylight!.position.z).toBeLessThan(-4.4);
      expect(daylight!.target.parent).not.toBeNull();
      if (width === 1280) {
        // Three allocates maps only when null; a viewport policy change must replace
        // the light owner, rather than changing mapSize on an existing allocation.
        const released = lights.map((light) => {
          light.shadow.map = new WebGLRenderTarget(1024, 1024);
          return vi.spyOn(light.shadow.map, "dispose");
        });
        daylight!.shadow.map = new WebGLRenderTarget(2048, 2048);
        const windowReleased = vi.spyOn(daylight!.shadow.map, "dispose");
        await act(async () => state!.setSize(390, 320));
        const compact: SpotLight[] = [];
        state!.scene.traverse((node) => {
          if ((node as SpotLight).isSpotLight) compact.push(node as SpotLight);
        });
        expect(compact).toHaveLength(6);
        for (const light of compact) {
          expect(lights).not.toContain(light);
          expect(light.shadow.mapSize.toArray()).toEqual([512, 512]);
          expect(light.shadow.map).toBeNull();
          expect(light.castShadow).toBe(true);
        }
        for (const dispose of released) expect(dispose).toHaveBeenCalledOnce();
        expect(windowReleased).toHaveBeenCalledOnce();
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  },
);
