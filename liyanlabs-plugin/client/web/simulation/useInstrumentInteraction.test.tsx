import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PerspectiveCamera, Object3D } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { ThreeEvent } from "@react-three/fiber";
import type { InstrumentBinding, ModelState } from "@opensdl/instrument-model";
import { useInstrumentInteraction } from "./useInstrumentInteraction";
const fixture = vi.hoisted(() => ({
  controls: null as OrbitControls | null,
  gl: { domElement: null as HTMLCanvasElement | null },
}));
vi.mock("@react-three/fiber", () => ({
  useThree: (select: (s: typeof fixture) => unknown) => select(fixture),
}));
afterEach(() => {
  fixture.controls?.dispose();
  fixture.controls = null;
  fixture.gl.domElement = null;
});
const object = new Object3D();
const binding: InstrumentBinding = {
  definition: {
    schema_version: 1,
    model_id: "test",
    dimensions_m: [1, 1, 1],
    components: [],
    joints: [],
    readouts: [],
    placements: [],
    visibility: [],
  },
  present: vi.fn(),
  apply: vi.fn(),
  animate: vi.fn(),
  inspect: vi.fn(),
  control: () => ({
    kind: "dial",
    action: "set_speed",
    params: {},
    parameter: "rpm",
    state: "target_rpm",
    min: 0,
    max: 1500,
    step: 100,
  }),
  action: vi.fn(() => ({ action: "set_speed", params: { rpm: 800 } })),
};
const state: ModelState = {
  schema_version: 2,
  model_id: "test",
  run_id: "test",
  revision: 0,
  time_s: 0,
  motion: {},
  values: { target_rpm: 600 },
};
it("a single release dispatches once; telemetry rerenders retain the gesture; cancel/unmount restore orbit and capture", async () => {
  const canvas = document.createElement("canvas");
  fixture.gl.domElement = canvas;
  fixture.controls = new OrbitControls(new PerspectiveCamera(), canvas);
  const root = createRoot(document.createElement("div"));
  let handlers!: ReturnType<typeof useInstrumentInteraction>;
  function Harness({ enabled = true }: { enabled?: boolean }) {
    handlers = useInstrumentInteraction(
      binding,
      state,
      enabled ? (command) => action(command) : undefined,
    );
    return null;
  }
  const action = vi.fn();
  let captured = false;
  const target = {
    setPointerCapture: vi.fn(() => {
      captured = true;
    }),
    hasPointerCapture: () => captured,
    releasePointerCapture: vi.fn(() => {
      captured = false;
    }),
  };
  Object.assign(canvas, target);
  const event = (id = 1, y = 100, button = 0) =>
    ({
      pointerId: id,
      clientX: 100,
      clientY: y,
      button,
      object,
      target,
      shiftKey: false,
      stopPropagation: vi.fn(),
    }) as unknown as ThreeEvent<PointerEvent>;
  try {
    await act(async () => root.render(<Harness />));
    handlers.onPointerDown(event());
    expect(fixture.controls.enabled).toBe(false);
    await act(async () => root.render(<Harness />));
    expect(fixture.controls.enabled).toBe(false);
    handlers.onPointerUp(event(1, 76));
    expect(binding.action).toHaveBeenLastCalledWith(object, state.values, 2);
    expect(action).toHaveBeenCalledTimes(1);
    expect(captured).toBe(false);
    expect(fixture.controls.enabled).toBe(true);
    handlers.onClick(event() as unknown as ThreeEvent<MouseEvent>);
    expect(action).toHaveBeenCalledTimes(1);
    handlers.onPointerDown(event());
    await act(async () => root.render(<Harness enabled={false} />));
    expect(captured).toBe(false);
    expect(fixture.controls.enabled).toBe(true);
    await act(async () => root.render(<Harness />));
    handlers.onPointerDown(event());
    await act(async () => root.unmount());
    expect(captured).toBe(false);
    expect(fixture.controls.enabled).toBe(true);
  } finally {
    fixture.controls.dispose();
  }
});
it("secondary buttons and a second pointer cannot replace the active dial gesture", async () => {
  const canvas = document.createElement("canvas");
  fixture.gl.domElement = canvas;
  fixture.controls = new OrbitControls(new PerspectiveCamera(), canvas);
  const root = createRoot(document.createElement("div"));
  let handlers!: ReturnType<typeof useInstrumentInteraction>;
  const action = vi.fn();
  function Harness() {
    handlers = useInstrumentInteraction(binding, state, action);
    return null;
  }
  const target = {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => false,
    releasePointerCapture: vi.fn(),
  };
  Object.assign(canvas, target);
  const event = (id: number, button = 0) =>
    ({
      pointerId: id,
      clientX: 0,
      clientY: 0,
      button,
      object,
      target,
      stopPropagation: vi.fn(),
    }) as unknown as ThreeEvent<PointerEvent>;
  try {
    await act(async () => root.render(<Harness />));
    handlers.onPointerDown(event(1, 2));
    expect(target.setPointerCapture).not.toHaveBeenCalled();
    handlers.onPointerDown(event(1));
    handlers.onPointerDown(event(2));
    expect(target.setPointerCapture).toHaveBeenCalledTimes(1);
    handlers.onPointerUp(event(2));
    expect(action).not.toHaveBeenCalled();
    canvas.dispatchEvent(
      Object.assign(new Event("pointercancel"), { pointerId: 1 }),
    );
    expect(fixture.controls.enabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});

it("native capture loss allows pointerup first and never cancels a later gesture", async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const flushFrames = () => {
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback(0);
    }
  };
  const canvas = document.createElement("canvas");
  fixture.gl.domElement = canvas;
  fixture.controls = new OrbitControls(new PerspectiveCamera(), canvas);
  const root = createRoot(document.createElement("div"));
  let handlers!: ReturnType<typeof useInstrumentInteraction>;
  const action = vi.fn();
  function Harness() {
    handlers = useInstrumentInteraction(binding, state, action);
    return null;
  }
  let captured = false;
  const target = {
    setPointerCapture: () => {
      captured = true;
    },
    hasPointerCapture: () => captured,
    releasePointerCapture: vi.fn(() => {
      captured = false;
    }),
  };
  Object.assign(canvas, target);
  const event = {
    pointerId: 1,
    clientX: 0,
    clientY: 0,
    button: 0,
    object,
    target,
    stopPropagation: vi.fn(),
  } as unknown as ThreeEvent<PointerEvent>;
  const loseCapture = () => {
    captured = false;
    canvas.dispatchEvent(
      Object.assign(new Event("lostpointercapture"), { pointerId: 1 }),
    );
  };
  try {
    await act(async () => root.render(<Harness />));
    handlers.onPointerDown(event);
    loseCapture();
    expect(fixture.controls.enabled).toBe(false);
    handlers.onPointerUp(event);
    expect(action).toHaveBeenCalledTimes(1);
    handlers.onPointerDown(event);
    flushFrames();
    expect(fixture.controls.enabled).toBe(false); // Previous pointerup cannot cancel this gesture.
    loseCapture();
    flushFrames();
    expect(fixture.controls.enabled).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);
    expect(target.releasePointerCapture).not.toHaveBeenCalled(); // DOM already lost its pointer.
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
