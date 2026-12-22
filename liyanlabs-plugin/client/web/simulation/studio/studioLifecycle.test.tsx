import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Color,
  MeshStandardMaterial,
  PCFShadowMap,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  WebGLRenderTarget,
  type ShadowMapType,
  type WebGLRenderer,
} from "three";

const invalidateMock = vi.fn();
const mockScene = new Scene();
let mockShadowMapType: ShadowMapType = PCFShadowMap;
const mockRenderer = {
  shadowMap: {
    enabled: true,
    autoUpdate: true,
    get type() {
      return mockShadowMapType;
    },
    set type(value: ShadowMapType) {
      mockShadowMapType = value;
    },
    needsUpdate: false,
  },
  getContext: () => ({ isContextLost: () => true }),
  getRenderTarget: () => null,
  setRenderTarget: vi.fn(),
  getClearColor: (target: Color) => target.set("#000000"),
  getClearAlpha: () => 1,
  setClearColor: vi.fn(),
  clear: vi.fn(),
  render: vi.fn(),
} as unknown as WebGLRenderer;

vi.mock("@react-three/fiber", () => ({
  useThree: () => ({
    gl: mockRenderer,
    scene: mockScene,
    invalidate: invalidateMock,
  }),
}));

import { BenchContactShadows } from "./BenchContactShadows";
import { Studio516Bench, Studio516BenchGroup } from "./Studio516Bench";
import { StudioCyclorama } from "./StudioCyclorama";
import { StudioLighting } from "./StudioLighting";

afterEach(() => {
  vi.restoreAllMocks();
  invalidateMock.mockReset();
  mockShadowMapType = PCFShadowMap;
});

describe("Studio React StrictMode GPU lifecycles", () => {
  it("StudioCyclorama allocates fresh resources after StrictMode cleanup and omits scene background", async () => {
    const disposedGeometries = new Set<SphereGeometry>();
    const originalDispose = SphereGeometry.prototype.dispose;
    const disposeSpy = vi
      .spyOn(SphereGeometry.prototype, "dispose")
      .mockImplementation(function (this: SphereGeometry) {
        disposedGeometries.add(this);
        return originalDispose.call(this);
      });
    const shaderDisposeSpy = vi.spyOn(ShaderMaterial.prototype, "dispose");
    const floorDisposeSpy = vi.spyOn(MeshStandardMaterial.prototype, "dispose");

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <StrictMode>
          <StudioCyclorama preset="cycles" dark={false} />
        </StrictMode>,
      );
    });

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(shaderDisposeSpy).toHaveBeenCalledTimes(1);
    expect(floorDisposeSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector("color")).toBeNull();
    expect(container.querySelectorAll("mesh")).toHaveLength(2);

    await act(async () => {
      root.unmount();
    });

    expect(disposeSpy).toHaveBeenCalledTimes(2);
    expect(disposedGeometries.size).toBe(2);
  });

  it("BenchContactShadows disposes StrictMode pass-1 bakers cleanly and retains live pass-2 bakers", async () => {
    const disposedTargets = new Set<WebGLRenderTarget>();
    const originalTargetDispose = WebGLRenderTarget.prototype.dispose;
    const targetDisposeSpy = vi
      .spyOn(WebGLRenderTarget.prototype, "dispose")
      .mockImplementation(function (this: WebGLRenderTarget) {
        disposedTargets.add(this);
        return originalTargetDispose.call(this);
      });
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <StrictMode>
          <BenchContactShadows bakeKey="initial" dark={false} quality="high" />
        </StrictMode>,
      );
    });

    expect(container.querySelectorAll("primitive")).toHaveLength(3);
    expect(targetDisposeSpy).toHaveBeenCalledTimes(6);

    await act(async () => {
      root.render(
        <StrictMode>
          <BenchContactShadows bakeKey="initial" dark={true} quality="high" />
        </StrictMode>,
      );
    });

    expect(container.querySelectorAll("primitive")).toHaveLength(3);
    expect(targetDisposeSpy).toHaveBeenCalledTimes(6);

    await act(async () => {
      root.unmount();
    });
    expect(targetDisposeSpy).toHaveBeenCalledTimes(12);
    expect(disposedTargets.size).toBe(12);
  });

  it("Studio516Bench survives StrictMode without use-after-dispose and updates anisotropy in place", async () => {
    const disposedGroups = new Set<Studio516BenchGroup>();
    const originalBenchDispose = Studio516BenchGroup.prototype.dispose;
    const benchDisposeSpy = vi
      .spyOn(Studio516BenchGroup.prototype, "dispose")
      .mockImplementation(function (this: Studio516BenchGroup) {
        disposedGroups.add(this);
        return originalBenchDispose.call(this);
      });

    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <StrictMode>
          <Studio516Bench maxAnisotropy={2} />
        </StrictMode>,
      );
    });

    expect(benchDisposeSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("primitive")).toHaveLength(1);

    await act(async () => {
      root.render(
        <StrictMode>
          <Studio516Bench maxAnisotropy={8} />
        </StrictMode>,
      );
    });

    expect(benchDisposeSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });

    expect(benchDisposeSpy).toHaveBeenCalledTimes(2);
    expect(disposedGroups.size).toBe(2);
  });

  it("StudioLighting leaves renderer shadowMap type intact and uses one shared target", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const initialShadowType = mockRenderer.shadowMap.type;

    await act(async () => {
      root.render(
        <StudioLighting preset="cycles" quality="high" dark={false} />,
      );
    });

    expect(mockRenderer.shadowMap.type).toBe(initialShadowType);
    expect(container.querySelectorAll("primitive")).toHaveLength(1);

    await act(async () => {
      root.unmount();
    });
    expect(mockRenderer.shadowMap.type).toBe(initialShadowType);
  });
});
