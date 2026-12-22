import "../__fixtures__/assetIO";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { Mesh, type Group } from "three";
import { authoredLaboratoryKit } from "../__fixtures__/authoredLaboratoryKit";
import type { LaboratoryKit } from "./laboratoryKitResources";
import { LabInstrument } from "./LabInstrument";
const io = vi.hoisted(() => ({
  kit: null as LaboratoryKit | null,
  tick: null as null | ((_state: unknown, delta: number) => void),
  root: null as Group | null,
}));
vi.mock("./LaboratoryKit", () => ({ useLaboratoryKit: () => io.kit }));
vi.mock("@react-three/fiber", () => ({
  useFrame: (tick: typeof io.tick) => {
    io.tick = tick;
  },
}));
function Probe(props: Parameters<typeof LabInstrument>[0]) {
  const output = LabInstrument(props);
  io.root = output?.props.object ?? null;
  return null;
}
beforeEach(async () => {
  io.kit = await authoredLaboratoryKit();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect() {},
    fillText() {},
  } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  vi.restoreAllMocks();
  io.kit?.dispose();
});
it("replaces kind-owned display resources in StrictMode and retains the same moving instance on telemetry polls", async () => {
  const root = createRoot(document.createElement("div"));
  const entity = {
    id: "a",
    label: "a",
    kind: "stirrer" as const,
    position: [0, 0, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    parent: null,
    online: true,
    running: true,
    speed: 240,
    temperature: null,
    targetTemperature: null,
    valveOpen: null,
  };
  const render = (
    sample: Parameters<typeof LabInstrument>[0]["entity"],
    available = true,
  ) =>
    root.render(
      <StrictMode>
        <Probe entity={sample} available={available} reducedMotion={false} />
      </StrictMode>,
    );
  try {
    await act(async () => render(entity));
    const first = io.root!,
      bar = first.getObjectByName("stirring_bar")!,
      rest = bar.quaternion.clone();
    const screen = first.getObjectByName("telemetry_display") as Mesh;
    const dispose = vi.spyOn(screen.geometry, "dispose");
    await act(async () => render({ ...entity, speed: 360 }));
    expect(io.root).toBe(first);
    io.tick!(null, 0.05);
    expect(bar.quaternion.angleTo(rest)).toBeCloseTo(0.15);
    await act(async () => render(entity, false));
    const frozen = bar.quaternion.clone();
    io.tick!(null, 1);
    expect(bar.quaternion.equals(frozen)).toBe(true);
    await act(async () =>
      render({ ...entity, kind: "valve", valveOpen: false }),
    );
    expect(io.root).not.toBe(first);
    expect(io.root!.getObjectByName("valve_handle")).toBeDefined();
    expect(dispose).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
  }
});
