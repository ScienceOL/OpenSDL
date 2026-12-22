import { starterRoom } from "../../shared/core/environmentAsset";
import "../__fixtures__/assetIO";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  SimulationCamera,
  resolveCameraBoxCollision,
} from "./SimulationCamera";

const scene = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  frameCallback: null as ((state: unknown, delta: number) => void) | null,
}));
vi.mock("@react-three/fiber", () => {
  const set = (patch: Record<string, unknown>) =>
    Object.assign(scene.state, patch);
  const get = () => scene.state;
  return {
    useThree: () => ({ ...scene.state, set, get }),
    useFrame: (callback: (state: unknown, delta: number) => void) => {
      scene.frameCallback = callback;
    },
  };
});
afterEach(() => vi.restoreAllMocks());
it("preserves the orbit across dock resizes and only reframes on a view command", async () => {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const camera = new PerspectiveCamera(38, 2, 0.1, 100);
  const invalidate = vi.fn();
  scene.state = {
    camera,
    gl: { domElement: canvas },
    size: { width: 900, height: 450 },
    invalidate,
  };
  const add = vi.spyOn(canvas, "addEventListener"),
    remove = vi.spyOn(canvas, "removeEventListener");
  const root = createRoot(document.createElement("div"));
  const render = (viewRevision = 0) =>
    root.render(
      <StrictMode>
        <SimulationCamera
          room={starterRoom.layout}
          entities={[]}
          selectedId={null}
          view="overview"
          viewRevision={viewRevision}
          reducedMotion
        />
      </StrictMode>,
    );
  await act(async () => render());
  const orbit = scene.state.controls as OrbitControls;
  camera.position.set(3, 4, 5);
  camera.zoom = 1.5;
  orbit.target.set(1, 0.5, 2);
  orbit.update();
  const position = camera.position.toArray();
  const target = orbit.target.toArray();
  const listenerCount = add.mock.calls.length;
  for (const size of [
    { width: 300, height: 600 },
    { width: 900, height: 450 },
    { width: 300, height: 600 },
  ]) {
    // Fiber updates the projection when the canvas resizes.
    camera.aspect = size.width / size.height;
    camera.updateProjectionMatrix();
    scene.state = { ...scene.state, size };
    await act(async () => render());
    expect(camera.position.toArray()).toEqual(position);
    expect(orbit.target.toArray()).toEqual(target);
    expect(camera.zoom).toBe(1.5);
    expect(scene.state.controls).toBe(orbit);
    expect(add.mock.calls).toHaveLength(listenerCount);
  }
  await act(async () => render(1));
  expect(camera.position.toArray()).not.toEqual(position);
  expect(orbit.target.toArray()).not.toEqual(target);
  await act(async () => root.unmount());
  for (const [event, listener] of add.mock.calls)
    expect(
      remove.mock.calls.some(
        ([removed, fn]) => removed === event && fn === listener,
      ),
    ).toBe(true);
  canvas.remove();
});

it.each(["overview", "workbench", "front", "top", "focus"] as const)(
  "preserves the user's orbit on telemetry and selection changes in %s view",
  async (view) => {
    const canvas = document.createElement("canvas");
    document.body.append(canvas);
    const camera = new PerspectiveCamera(38, 1, 0.1, 100);
    scene.state = {
      camera,
      gl: { domElement: canvas },
      size: { width: 600, height: 600 },
      invalidate: () => {},
    };
    const entities: SimulationDisplayEntity[] = ["a", "b"].map((id, i) => ({
      id,
      label: id,
      kind: "probe" as const,
      position: [i * 2, 0, 0] as [number, number, number],
      rotation: [0, 0, 0] as [number, number, number],
      parent: null,
      online: true,
      running: false,
      temperature: null,
      targetTemperature: null,
      speed: null,
      valveOpen: null,
    }));
    const root = createRoot(document.createElement("div"));
    const render = (
      items: typeof entities,
      selectedId: string | null = null,
      viewRevision = 0,
    ) =>
      root.render(
        <SimulationCamera
          room={starterRoom.layout}
          entities={items}
          selectedId={selectedId}
          view={view}
          viewRevision={viewRevision}
          reducedMotion
        />,
      );
    try {
      await act(async () => render(entities));
      camera.position.set(3, 4, 5);
      camera.zoom = 1.5;
      const orbit = scene.state.controls as OrbitControls;
      orbit.target.set(1, 0.5, 2);
      orbit.update();
      const position = camera.position.toArray();
      const target = orbit.target.toArray();
      await act(async () =>
        render(
          [...entities]
            .reverse()
            .map((entity) => ({ ...entity, temperature: 72 })),
        ),
      );
      for (const selectedId of ["a", "b", null, "b"]) {
        await act(async () => render(entities, selectedId));
        expect(camera.position.toArray()).toEqual(position);
        expect(orbit.target.toArray()).toEqual(target);
        expect(camera.zoom).toBe(1.5);
      }
      await act(async () => render(entities, "b", 1));
      expect(camera.position.toArray()).not.toEqual(position);
      if (view === "focus") expect(orbit.target.toArray()).toEqual([2, 0.3, 0]);
    } finally {
      await act(async () => root.unmount());
      canvas.remove();
    }
  },
);

it("pushes a camera placed inside an instrument Box3 cleanly outside with clearance", () => {
  const obstacle = new Box3(new Vector3(0, 0, 0), new Vector3(1, 1, 1));
  const target = new Vector3(0.5, 0.5, -1);
  const cameraPosition = new Vector3(0.5, 0.5, 0.4);

  expect(obstacle.containsPoint(cameraPosition)).toBe(true);
  const moved = resolveCameraBoxCollision(cameraPosition, target, [obstacle]);

  expect(moved).toBe(true);
  expect(obstacle.containsPoint(cameraPosition)).toBe(false);
  expect(cameraPosition.x).toBeCloseTo(0.5);
  expect(cameraPosition.y).toBeCloseTo(0.5);
  expect(cameraPosition.z).toBeCloseTo(1.06);
});

it("pushes the live camera outside instrumentBounds on frame update", async () => {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const camera = new PerspectiveCamera(38, 1, 0.1, 100);
  const invalidate = vi.fn();
  const obstacle = new Box3(
    new Vector3(1.5, 0.2, 1.5),
    new Vector3(2.5, 1.4, 2.5),
  );
  scene.state = {
    camera,
    gl: { domElement: canvas },
    scene: { userData: { instrumentBounds: new Set([obstacle]) } },
    size: { width: 600, height: 600 },
    invalidate,
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <SimulationCamera
          room={starterRoom.layout}
          entities={[]}
          selectedId={null}
          view="overview"
          viewRevision={0}
          reducedMotion
        />,
      ),
    );
    const orbit = scene.state.controls as OrbitControls;
    orbit.target.set(0, 0.8, 0);
    camera.position.set(2.0, 0.8, 2.0);
    expect(obstacle.containsPoint(camera.position)).toBe(true);

    invalidate.mockClear();
    scene.frameCallback?.(scene.state, 0.016);

    expect(obstacle.containsPoint(camera.position)).toBe(false);
    expect(invalidate).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    canvas.remove();
  }
});

it("applies preset camera FOV and restores default FOV when switching rooms", async () => {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const camera = new PerspectiveCamera(38, 16 / 9, 0.1, 100);
  scene.state = {
    camera,
    gl: { domElement: canvas },
    scene: { userData: {} },
    size: { width: 1280, height: 720 },
    invalidate: vi.fn(),
  };
  const presetRoomLayout = {
    ...starterRoom.layout,
    cameraPresets: {
      overview: {
        position: [5, 4, 6] as [number, number, number],
        target: [0, 1, 0] as [number, number, number],
        fov: 46,
      },
    },
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <SimulationCamera
          room={presetRoomLayout}
          entities={[]}
          selectedId={null}
          view="overview"
          viewRevision={0}
          reducedMotion
        />,
      ),
    );
    expect(camera.fov).toBe(46);
    expect(camera.position.toArray()).toEqual([5, 4, 6]);

    await act(async () =>
      root.render(
        <SimulationCamera
          room={starterRoom.layout}
          entities={[]}
          selectedId={null}
          view="overview"
          viewRevision={1}
          reducedMotion
        />,
      ),
    );
    expect(camera.fov).toBe(38);
  } finally {
    await act(async () => root.unmount());
    canvas.remove();
  }
});
