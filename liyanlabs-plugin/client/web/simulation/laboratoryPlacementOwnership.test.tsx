import "../__fixtures__/assetIO";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Mesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Group,
} from "three";
import { authoredLaboratoryKit } from "../__fixtures__/authoredLaboratoryKit";
import type { LaboratoryKit } from "./laboratoryKitResources";
import { LabIsland } from "./LabIsland";
import { LabEnvironment } from "./LabEnvironment";
const io = vi.hoisted(() => ({
  kit: null as LaboratoryKit | null,
  root: null as Group | null,
}));
vi.mock("./LaboratoryKit", () => ({ useLaboratoryKit: () => io.kit }));
beforeEach(async () => {
  io.kit = await authoredLaboratoryKit();
});
afterEach(() => {
  io.kit?.dispose();
  vi.restoreAllMocks();
});
const expanded = [
  {
    id: "raised",
    label: "raised",
    kind: "probe" as const,
    position: [12, 4, 6] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    parent: null,
    online: true,
    running: false,
    speed: null,
    temperature: null,
    targetTemperature: null,
    valveOpen: null,
  },
];
it.each([
  [
    "island",
    () =>
      LabIsland({
        island: {
          id: "loading",
          kind: "loading",
          center: [-2.2, 0, -1.7],
          surfaceY: 0,
          size: [2.6, 1.8],
        },
        dark: false,
        decorated: true,
        floorY: -0.94,
        lightingPolicy: "realtime",
      }),
  ],
  [
    "expanded room",
    () => LabEnvironment({ entities: expanded, dark: false, showGrid: false }),
  ],
] as const)(
  "releases the live %s material owner after StrictMode replay",
  async (_name, render) => {
    function Probe() {
      const output = render();
      io.root = output?.props.children[0].props.object ?? null;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <StrictMode>
          <Probe />
        </StrictMode>,
      ),
    );
    const mesh = io.root!.getObjectByProperty("isMesh", true) as Mesh<
      BufferGeometry,
      MeshStandardMaterial
    >;
    const materialDispose = vi.spyOn(mesh.material, "dispose");
    const geometryDispose = vi.spyOn(mesh.geometry, "dispose");
    await act(async () => root.unmount());
    expect(materialDispose).toHaveBeenCalledOnce();
    expect(geometryDispose).not.toHaveBeenCalled();
  },
);
