import { starterRoom } from "../../shared/core/environmentAsset";
import { benchesFor } from "../../shared/core/simulationWorkstation";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";
import { expect, it, vi } from "vitest";
import {
  InstrumentPlacement,
  computePhysicalBounds,
} from "./InstrumentPlacement";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";

const fixture = vi.hoisted(() => ({
  state: { invalidate: vi.fn() } as object,
}));
vi.mock("@react-three/fiber", () => ({ useThree: () => fixture.state }));

it("moves the actual model before releasing, commits only on drop and leaves empty space to orbit", async () => {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  const camera = new PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(0, 10, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const scene = new Scene(),
    instrument = new Group();
  instrument.userData.placementId = "sim:lab:balance";
  instrument.position.set(2.2, 0, -1.7);
  instrument.add(new Mesh(new BoxGeometry(0.3, 0.3, 0.3)));
  scene.add(instrument);
  scene.updateMatrixWorld(true);
  fixture.state = {
    invalidate: vi.fn(),
    camera,
    scene,
    gl: { domElement: canvas },
  };
  const move = vi.fn(),
    select = vi.fn(),
    orbit = vi.fn();
  canvas.addEventListener("pointerdown", orbit);
  const room = { ...starterRoom.layout, benches: [...benchesFor("general")] };
  const asset = {
    identity: "sha256:" + "a".repeat(64),
    digest: "sha256:" + "b".repeat(64),
  };
  function Harness({ revision }: { revision: number }) {
    InstrumentPlacement({
      room,
      revision,
      entities: [
        {
          id: instrument.userData.placementId,
          label: "Balance",
          kind: "generic",
          position: [revision === 1 ? 2.2 : 2.45, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: false,
          running: null,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset,
        },
      ],
      onMove: move,
      onSelect: select,
    });
    return null;
  }
  function pointer(type: string, x: number, z: number) {
    const v = new Vector3(x, 0, z).project(camera);
    canvas.dispatchEvent(
      new PointerEvent(type, {
        clientX: (v.x + 1) * 300,
        clientY: (1 - v.y) * 300,
        pointerId: 1,
        button: 0,
        isPrimary: true,
      }),
    );
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Harness revision={1} />));
    pointer("pointerdown", 2.2, -1.7);
    pointer("pointermove", 2.85, -1.68);
    pointer("pointerup", 2.85, -1.68);
    expect(move).not.toHaveBeenCalled();
    expect(orbit).toHaveBeenCalledOnce();
    orbit.mockClear();

    instrument.children[0].userData.previewDigest = asset.digest;
    pointer("pointerdown", 2.2, -1.7);
    pointer("pointerup", 2.2, -1.7);
    expect(select).toHaveBeenCalledWith(
      instrument.userData.placementId,
      "simulation",
    );
    pointer("pointerdown", 2.2, -1.7);
    pointer("pointermove", 2.85, -1.68);
    expect(instrument.position.x).toBeCloseTo(2.85);
    expect(instrument.position.z).toBe(-1.7);
    expect(move).not.toHaveBeenCalled();
    pointer("pointerup", 2.85, -1.68);
    expect(move).toHaveBeenCalledTimes(1);
    expect(move.mock.calls[0][1][0]).toBeCloseTo(2.85);
    expect(instrument.position.x).toBeCloseTo(2.85);
    expect(instrument.position.y).toBe(0);
    expect(instrument.position.z).toBe(-1.7);
    pointer("pointerdown", 2.85, -1.7);
    pointer("pointermove", 3, -1.7);
    pointer("pointercancel", 3, -1.7);
    expect(instrument.position.x).toBeCloseTo(2.85);
    expect(instrument.position.y).toBe(0);
    expect(instrument.position.z).toBe(-1.7);
    expect(move).toHaveBeenCalledTimes(1);
    expect(orbit).not.toHaveBeenCalled();
    pointer("pointerdown", 0, 0);
    expect(orbit).toHaveBeenCalledTimes(1);
    pointer("pointerdown", 2.85, -1.7);
    pointer("pointermove", 3, -1.7);
    instrument.position.set(2.45, 0, -1.7);
    await act(() => root.render(<Harness revision={2} />));
    pointer("pointerup", 3, -1.7);
    expect(move).toHaveBeenCalledTimes(1);
    expect(instrument.position.toArray()).toEqual([2.45, 0, -1.7]);
  } finally {
    await act(() => root.unmount());
  }
});

it("reverts optimistic drops when onMove rejects or when authoritative props reconcile unchanged", async () => {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  const camera = new PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(0, 10, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const scene = new Scene();

  const parentGroup = new Group();
  parentGroup.userData.placementId = "sim:parent";
  parentGroup.position.set(2.2, 0, -1.7);
  parentGroup.add(new Mesh(new BoxGeometry(0.3, 0.3, 0.3)));

  const childGroup = new Group();
  childGroup.userData.placementId = "sim:child";
  childGroup.position.set(2.2, 0.3, -1.7);
  childGroup.add(new Mesh(new BoxGeometry(0.15, 0.15, 0.15)));

  scene.add(parentGroup, childGroup);
  scene.updateMatrixWorld(true);
  const invalidate = vi.fn();
  fixture.state = {
    invalidate,
    camera,
    scene,
    gl: { domElement: canvas },
  };
  const room = { ...starterRoom.layout, benches: [...benchesFor("general")] };

  let rejectMove!: (reason: Error) => void;
  const onMove = vi.fn(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectMove = reject;
      }),
  );

  function Harness({
    moveHandler,
    renderTick,
  }: {
    moveHandler?: (
      id: string,
      position: [number, number, number],
      revision: number,
    ) => void | boolean | Promise<void | boolean>;
    renderTick: number;
  }) {
    InstrumentPlacement({
      room,
      revision: 1,
      entities: [
        {
          id: "sim:parent",
          label: `Parent-${renderTick}`,
          kind: "generic",
          position: [2.2, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: null,
        },
        {
          id: "sim:child",
          label: "Child",
          kind: "generic",
          position: [2.2, 0.3, -1.7],
          rotation: [0, 0, 0],
          parent: "sim:parent",
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: null,
        },
      ],
      onMove: moveHandler,
      onSelect: vi.fn(),
    });
    return null;
  }

  function pointer(type: string, posX: number, posZ: number) {
    const projected = new Vector3(posX, 0, posZ).project(camera);
    canvas.dispatchEvent(
      new PointerEvent(type, {
        clientX: (projected.x + 1) * 300,
        clientY: (1 - projected.y) * 300,
        pointerId: 1,
        button: 0,
        isPrimary: true,
      }),
    );
  }

  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(<Harness moveHandler={onMove} renderTick={1} />),
    );
    pointer("pointerdown", 2.1, -1.7);
    pointer("pointermove", 2.7, -1.7);
    pointer("pointerup", 2.7, -1.7);
    expect(parentGroup.position.x).toBeCloseTo(2.8);
    expect(childGroup.position.x).toBeCloseTo(2.8);

    await act(async () => {
      rejectMove(new Error("Move rejected"));
      await Promise.resolve();
    });
    expect(parentGroup.position.toArray()).toEqual([2.2, 0, -1.7]);
    expect(childGroup.position.toArray()).toEqual([2.2, 0.3, -1.7]);

    const voidMove = vi.fn();
    await act(() =>
      root.render(<Harness moveHandler={voidMove} renderTick={2} />),
    );
    pointer("pointerdown", 2.1, -1.7);
    pointer("pointermove", 2.65, -1.7);
    pointer("pointerup", 2.65, -1.7);
    expect(parentGroup.position.x).toBeCloseTo(2.75);

    await act(() =>
      root.render(<Harness moveHandler={undefined} renderTick={3} />),
    );
    expect(parentGroup.position.x).toBeCloseTo(2.75);

    await act(() =>
      root.render(<Harness moveHandler={voidMove} renderTick={4} />),
    );
    expect(parentGroup.position.toArray()).toEqual([2.2, 0, -1.7]);
    expect(childGroup.position.toArray()).toEqual([2.2, 0.3, -1.7]);
  } finally {
    await act(() => root.unmount());
  }
});

it("computePhysicalBounds skips excludeFromContactShadows nodes and covers all InstancedMesh instances", () => {
  const rootGroup = new Group();
  const body = new Mesh(new BoxGeometry(0.4, 0.4, 0.4));
  rootGroup.add(body);

  const frustum = new Group();
  frustum.userData.excludeFromContactShadows = true;
  const frustumMesh = new Mesh(new BoxGeometry(4, 4, 4));
  frustumMesh.position.set(0, 0, 3);
  frustum.add(frustumMesh);
  rootGroup.add(frustum);

  const instanced = new InstancedMesh(
    new BoxGeometry(0.1, 0.1, 0.1),
    new MeshBasicMaterial(),
    2,
  );
  instanced.setMatrixAt(0, new Matrix4().makeTranslation(-0.5, 0, 0));
  instanced.setMatrixAt(1, new Matrix4().makeTranslation(0.5, 0, 0));
  instanced.instanceMatrix.needsUpdate = true;
  rootGroup.add(instanced);

  const measured = computePhysicalBounds(rootGroup);
  expect(measured.min.x).toBeCloseTo(-0.55);
  expect(measured.max.x).toBeCloseTo(0.55);
  expect(measured.max.z).toBeCloseTo(0.2);
  instanced.geometry.dispose();
  instanced.material.dispose();
  instanced.dispose();
  body.geometry.dispose();
  frustumMesh.geometry.dispose();
});

it("allows dragging a loaded instrument while another instrument is still loading and supports live twins", async () => {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  const camera = new PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(0, 10, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const scene = new Scene();

  const loadedGroup = new Group();
  loadedGroup.userData.placementId = "sim:loaded";
  loadedGroup.position.set(2.2, 0, -1.7);
  const loadedMesh = new Mesh(new BoxGeometry(0.3, 0.3, 0.3));
  loadedMesh.userData.previewDigest = "sha256:" + "b".repeat(64);
  loadedGroup.add(loadedMesh);

  const pendingGroup = new Group();
  pendingGroup.userData.placementId = "sim:pending";
  pendingGroup.position.set(-2.2, 0, -1.7);
  pendingGroup.add(new Mesh(new BoxGeometry(0.3, 0.3, 0.3)));

  const twinGroup = new Group();
  twinGroup.userData.placementId = "twin:qpcr";
  twinGroup.userData.placementSource = "live-twin";
  twinGroup.position.set(2.2, 0, 1.7);
  const twinMesh = new Mesh(new BoxGeometry(0.3, 0.3, 0.3));
  twinMesh.userData.previewDigest = "twin:jlm-qpcr";
  twinGroup.add(twinMesh);

  scene.add(loadedGroup, pendingGroup, twinGroup);
  scene.updateMatrixWorld(true);
  fixture.state = {
    invalidate: vi.fn(),
    camera,
    scene,
    gl: { domElement: canvas },
  };
  const onMove = vi.fn();
  const onMoveLiveTwin = vi.fn();
  const onSelect = vi.fn();
  const room = { ...starterRoom.layout, benches: [...benchesFor("general")] };
  const liveTwin: LiveTwinSceneEntity = {
    id: "twin:qpcr",
    label: "JLM qPCR",
    kind: "heater",
    position: [2.2, 0, 1.7],
    rotation: [0, 0, 0],
    parent: null,
    online: true,
    running: false,
    temperature: 37,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    source: "live-twin",
    hardwareModelId: "jlm-qpcr",
    liveDeviceIds: ["twin:qpcr"],
    deviceType: "jlm_qpcr",
    telemetry: { online: true, running: false, statusText: "Idle" },
  };
  function Harness() {
    InstrumentPlacement({
      room,
      revision: 1,
      entities: [
        {
          id: "sim:loaded",
          label: "Loaded",
          kind: "generic",
          position: [2.2, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: {
            identity: "sha256:" + "a".repeat(64),
            digest: "sha256:" + "b".repeat(64),
          },
        },
        {
          id: "sim:pending",
          label: "Pending",
          kind: "generic",
          position: [-2.2, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: {
            identity: "sha256:" + "c".repeat(64),
            digest: "sha256:" + "d".repeat(64),
          },
        },
      ],
      liveTwins: [liveTwin],
      onMove,
      onMoveLiveTwin,
      onSelect,
    });
    return null;
  }
  function pointer(type: string, posX: number, posZ: number) {
    const projected = new Vector3(posX, 0, posZ).project(camera);
    canvas.dispatchEvent(
      new PointerEvent(type, {
        clientX: (projected.x + 1) * 300,
        clientY: (1 - projected.y) * 300,
        pointerId: 1,
        button: 0,
        isPrimary: true,
      }),
    );
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Harness />));
    pointer("pointerdown", 2.2, -1.7);
    pointer("pointermove", 2.75, -1.7);
    pointer("pointerup", 2.75, -1.7);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(loadedGroup.position.x).toBeCloseTo(2.75);

    pointer("pointerdown", 2.2, 1.7);
    pointer("pointermove", 2.8, 1.7);
    pointer("pointerup", 2.8, 1.7);
    expect(onMoveLiveTwin).toHaveBeenCalledTimes(1);
    expect(onMoveLiveTwin.mock.calls[0][0]).toBe("twin:qpcr");
    expect(onMoveLiveTwin.mock.calls[0][1][0]).toBeCloseTo(2.8);
    expect(twinGroup.position.x).toBeCloseTo(2.8);
    expect(twinGroup.position.y).toBe(0);
  } finally {
    await act(() => root.unmount());
  }
});

it("reverts to the drag start when dropped overlapping another instrument", async () => {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  const camera = new PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(0, 10, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const scene = new Scene();

  const firstGroup = new Group();
  firstGroup.userData.placementId = "sim:first";
  firstGroup.position.set(2.2, 0, -1.7);
  firstGroup.add(new Mesh(new BoxGeometry(0.4, 0.3, 0.4)));

  const secondGroup = new Group();
  secondGroup.userData.placementId = "sim:second";
  secondGroup.position.set(2.85, 0, -1.7);
  secondGroup.add(new Mesh(new BoxGeometry(0.4, 0.3, 0.4)));

  scene.add(firstGroup, secondGroup);
  scene.updateMatrixWorld(true);
  fixture.state = {
    invalidate: vi.fn(),
    camera,
    scene,
    gl: { domElement: canvas },
  };
  const onMove = vi.fn();
  const onOverlap = vi.fn();
  const room = { ...starterRoom.layout, benches: [...benchesFor("general")] };
  function Harness() {
    InstrumentPlacement({
      room,
      revision: 1,
      entities: [
        {
          id: "sim:first",
          label: "First",
          kind: "generic",
          position: [2.2, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: null,
        },
        {
          id: "sim:second",
          label: "Second",
          kind: "generic",
          position: [2.85, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: null,
        },
      ],
      onMove,
      onOverlap,
      onSelect: vi.fn(),
    });
    return null;
  }
  function pointer(type: string, posX: number, posZ: number) {
    const projected = new Vector3(posX, 0, posZ).project(camera);
    canvas.dispatchEvent(
      new PointerEvent(type, {
        clientX: (projected.x + 1) * 300,
        clientY: (1 - projected.y) * 300,
        pointerId: 1,
        button: 0,
        isPrimary: true,
      }),
    );
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Harness />));
    pointer("pointerdown", 2.2, -1.7);
    pointer("pointermove", 2.85, -1.7);
    expect(onOverlap).toHaveBeenCalledWith(true);
    pointer("pointerup", 2.85, -1.7);
    expect(onMove).not.toHaveBeenCalled();
    expect(firstGroup.position.toArray()).toEqual([2.2, 0, -1.7]);
  } finally {
    await act(() => root.unmount());
  }
});

it("keeps colliding simulation entity and live twin IDs isolated during sync, drag, and tap", async () => {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  const camera = new PerspectiveCamera(38, 1, 0.01, 100);
  camera.position.set(0, 10, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const scene = new Scene();

  const simGroup = new Group();
  simGroup.userData.placementId = "shared-id";
  simGroup.userData.placementSource = "simulation";
  simGroup.position.set(2.2, 0, -1.7);
  simGroup.add(new Mesh(new BoxGeometry(0.3, 0.3, 0.3)));

  const twinGroup = new Group();
  twinGroup.userData.placementId = "shared-id";
  twinGroup.userData.placementSource = "live-twin";
  twinGroup.position.set(2.2, 0, 1.7);
  const twinMesh = new Mesh(new BoxGeometry(0.3, 0.3, 0.3));
  twinMesh.userData.previewDigest = "twin:jlm-qpcr";
  twinGroup.add(twinMesh);

  scene.add(simGroup, twinGroup);
  scene.updateMatrixWorld(true);
  fixture.state = {
    invalidate: vi.fn(),
    camera,
    scene,
    gl: { domElement: canvas },
  };
  const onMove = vi.fn();
  const onMoveLiveTwin = vi.fn();
  const onSelect = vi.fn();
  const room = { ...starterRoom.layout, benches: [...benchesFor("general")] };
  const collidingTwin: LiveTwinSceneEntity = {
    id: "shared-id",
    label: "Live qPCR",
    kind: "heater",
    position: [2.2, 0, 1.7],
    rotation: [0, 0, 0],
    parent: null,
    online: true,
    running: false,
    temperature: 37,
    targetTemperature: null,
    speed: null,
    valveOpen: null,
    conditions: [],
    modelState: null,
    transition: null,
    asset: null,
    source: "live-twin",
    hardwareModelId: "jlm-qpcr",
    liveDeviceIds: ["shared-id"],
    deviceType: "jialeme.qpcr",
    telemetry: { online: true, running: false, statusText: "Idle" },
  };
  function Harness() {
    InstrumentPlacement({
      room,
      revision: 1,
      entities: [
        {
          id: "shared-id",
          label: "Sim Balance",
          kind: "generic",
          position: [2.2, 0, -1.7],
          rotation: [0, 0, 0],
          parent: null,
          online: true,
          running: false,
          temperature: null,
          targetTemperature: null,
          speed: null,
          valveOpen: null,
          conditions: [],
          modelState: null,
          transition: null,
          asset: null,
        },
      ],
      liveTwins: [collidingTwin],
      onMove,
      onMoveLiveTwin,
      onSelect,
    });
    return null;
  }
  function pointer(type: string, posX: number, posZ: number) {
    const projected = new Vector3(posX, 0, posZ).project(camera);
    canvas.dispatchEvent(
      new PointerEvent(type, {
        clientX: (projected.x + 1) * 300,
        clientY: (1 - projected.y) * 300,
        pointerId: 1,
        button: 0,
        isPrimary: true,
      }),
    );
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Harness />));
    expect(simGroup.position.toArray()).toEqual([2.2, 0, -1.7]);
    expect(twinGroup.position.toArray()).toEqual([2.2, 0, 1.7]);

    pointer("pointerdown", 2.2, -1.7);
    pointer("pointerup", 2.2, -1.7);
    expect(onSelect).toHaveBeenLastCalledWith("shared-id", "simulation");

    pointer("pointerdown", 2.2, 1.7);
    pointer("pointerup", 2.2, 1.7);
    expect(onSelect).toHaveBeenLastCalledWith("shared-id", "live-twin");

    pointer("pointerdown", 2.2, -1.7);
    pointer("pointermove", 2.75, -1.7);
    pointer("pointerup", 2.75, -1.7);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMoveLiveTwin).not.toHaveBeenCalled();
    expect(simGroup.position.x).toBeCloseTo(2.75);
    expect(twinGroup.position.toArray()).toEqual([2.2, 0, 1.7]);

    pointer("pointerdown", 2.2, 1.7);
    pointer("pointermove", 2.8, 1.7);
    pointer("pointerup", 2.8, 1.7);
    expect(onMoveLiveTwin).toHaveBeenCalledTimes(1);
    expect(twinGroup.position.x).toBeCloseTo(2.8);
    expect(simGroup.position.x).toBeCloseTo(2.75);
  } finally {
    await act(() => root.unmount());
  }
});
