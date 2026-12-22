import * as THREE from "three";
import { vi } from "vitest";
import type { OsdlWorkerStatus } from "../../shared/contract";
import type { TopologyThemeKind } from "./topologyTheme";
import type {
  LaboratoryEntry,
  LaboratoryTranslate,
} from "../../shared/core/laboratoryDevices";
import { buildLaboratoryTopologyLayout } from "../laboratoryTopologyLayout";
import type { TopologyNodeObjectRole } from "./topologyNodeObjects";
import type { TopologySceneSyncState } from "./topologySceneController";

export const topologyTestTranslate: LaboratoryTranslate = (key, options) => {
  const fallback =
    typeof options?.defaultValue === "string"
      ? options.defaultValue
      : undefined;
  return fallback ?? key.split(".").at(-1) ?? key;
};

export function createFakeCanvasContext() {
  const gradient = { addColorStop: vi.fn() };
  const fakeContext = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    rect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => {
      const sizeMatch = /(\d+(?:\.\d+)?)px/.exec(fakeContext.font);
      const fontSize = sizeMatch ? Number(sizeMatch[1]) : 16;
      return { width: text.length * fontSize * 0.62 };
    }),
    createRadialGradient: vi.fn(() => gradient),
    createLinearGradient: vi.fn(() => gradient),
    save: vi.fn(),
    restore: vi.fn(),
    clip: vi.fn(),
    roundRect: vi.fn(),
    drawImage: vi.fn(),
    translate: vi.fn(),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    shadowColor: "",
    shadowBlur: 0,
  };
  return fakeContext;
}

export const SAMPLE_TOPOLOGY_WORKERS: readonly OsdlWorkerStatus[] = [
  {
    id: "gamma",
    available: true,
    os: "ubuntu",
    cpu_percent: 22,
    memory_used_bytes: 4 * 2 ** 30,
    memory_total_bytes: 16 * 2 ** 30,
  },
  {
    id: "lab-ctl",
    available: false,
    os: "windows",
  },
];

export const SAMPLE_TOPOLOGY_ENTRIES: readonly LaboratoryEntry[] = [
  {
    id: "gamma:robot-arm",
    device: {
      device_id: "gamma:robot-arm",
      device_type: "elite.es66",
      description: "Elite ES66",
      online: true,
      actions: [],
      last_status: null,
    },
  },
  {
    id: "gamma:axis-x",
    device: {
      device_id: "gamma:axis-x",
      device_type: "stepper_motor.laiyu_xyz.X",
      description: "Axis X",
      online: true,
      actions: [],
      last_status: null,
    },
  },
  {
    id: "lab-ctl:qpcr",
    device: {
      device_id: "lab-ctl:qpcr",
      device_type: "jialeme.qpcr",
      description: "qPCR",
      online: false,
      actions: [],
      last_status: null,
    },
  },
  {
    id: "cam131",
    camera: { id: "cam131", description: "Bench Camera" },
  },
];

export function buildSampleTopologyLayout(
  workers: readonly OsdlWorkerStatus[] = SAMPLE_TOPOLOGY_WORKERS,
  entries: readonly LaboratoryEntry[] = SAMPLE_TOPOLOGY_ENTRIES,
  laboratoryKind: TopologyThemeKind = "physical",
) {
  return buildLaboratoryTopologyLayout({
    laboratoryName: "Lab 516",
    laboratoryKind,
    entries,
    workers,
    t: topologyTestTranslate,
    language: "en",
  });
}

export interface MockImageRecord {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
}

export function installMockImage() {
  const originalImage = globalThis.Image;
  const createdImages: MockImageRecord[] = [];
  class MockImage {
    crossOrigin = "";
    naturalWidth = 200;
    naturalHeight = 100;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private currentSrc = "";

    get src() {
      return this.currentSrc;
    }

    set src(value: string) {
      this.currentSrc = value;
      createdImages.push(this);
    }
  }
  globalThis.Image = MockImage as unknown as typeof Image;
  return {
    createdImages,
    restore() {
      globalThis.Image = originalImage;
    },
  };
}

export interface RafHarness {
  readonly queue: Map<number, FrameRequestCallback>;
  pendingCount(): number;
  flushOne(timestampMs?: number): void;
  restore(): void;
}

export function installRafHarness(): RafHarness {
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;
  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  let restored = false;
  window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    const frameId = nextId;
    nextId += 1;
    queue.set(frameId, callback);
    return frameId;
  });
  window.cancelAnimationFrame = vi.fn((frameId: number) => {
    queue.delete(frameId);
  });
  return {
    queue,
    pendingCount() {
      return queue.size;
    },
    flushOne(timestampMs = performance.now()) {
      const oldestEntry = queue.entries().next();
      if (oldestEntry.done) return;
      const [frameId, callback] = oldestEntry.value;
      queue.delete(frameId);
      callback(timestampMs);
    },
    restore() {
      if (restored) return;
      restored = true;
      queue.clear();
      window.requestAnimationFrame = originalRequestAnimationFrame;
      window.cancelAnimationFrame = originalCancelAnimationFrame;
    },
  };
}

export function stubCanvasRect(
  canvas: HTMLCanvasElement,
  width = 800,
  height = 420,
) {
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  Object.defineProperty(canvas, "clientWidth", {
    configurable: true,
    value: width,
  });
  Object.defineProperty(canvas, "clientHeight", {
    configurable: true,
    value: height,
  });
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

export function dispatchPointer(
  canvas: HTMLCanvasElement,
  type:
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "pointercancel"
    | "pointerleave",
  options: {
    readonly pointerId?: number;
    readonly pointerType?: "mouse" | "touch";
    readonly button?: number;
    readonly clientX?: number;
    readonly clientY?: number;
  } = {},
) {
  const clientX = options.clientX ?? 0;
  const clientY = options.clientY ?? 0;
  const event = new MouseEvent(type, {
    button: options.button ?? 0,
    clientX,
    clientY,
    bubbles: type !== "pointerleave",
  });
  Object.defineProperty(event, "pointerId", {
    configurable: true,
    value: options.pointerId ?? 1,
  });
  Object.defineProperty(event, "pointerType", {
    configurable: true,
    value: options.pointerType ?? "mouse",
  });
  Object.defineProperty(event, "pageX", {
    configurable: true,
    value: clientX,
  });
  Object.defineProperty(event, "pageY", {
    configurable: true,
    value: clientY,
  });
  canvas.dispatchEvent(event);
}

export function induceOrbitMomentum(
  canvas: HTMLCanvasElement,
  stepFrame: () => void,
) {
  dispatchPointer(canvas, "pointerdown", {
    pointerId: 1,
    button: 0,
    clientX: 300,
    clientY: 200,
  });
  dispatchPointer(canvas, "pointermove", {
    pointerId: 1,
    clientX: 520,
    clientY: 200,
  });
  dispatchPointer(canvas, "pointerup", {
    pointerId: 1,
    button: 0,
    clientX: 520,
    clientY: 200,
  });
  stepFrame();
}

export function projectWorldToClient(
  worldPoint: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  width = 800,
  height = 420,
): { readonly clientX: number; readonly clientY: number } {
  camera.updateMatrixWorld();
  const projected = worldPoint.clone().project(camera);
  return {
    clientX: ((projected.x + 1) / 2) * width,
    clientY: ((1 - projected.y) / 2) * height,
  };
}

export function buildTopologySyncState(
  overrides: Partial<TopologySceneSyncState> = {},
): TopologySceneSyncState {
  return {
    layout: buildSampleTopologyLayout(),
    dark: true,
    hubStatusSummary: "3/4 online",
    thumbnails: new Map(),
    hoveredNodeId: null,
    reducedMotion: true,
    animationActive: false,
    clickableEntries: true,
    ...overrides,
  };
}

export function withContainer(run: (container: HTMLDivElement) => void) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  try {
    run(container);
  } finally {
    container.remove();
  }
}

export function collectLinkTubeGeometries(
  scene: THREE.Scene,
): THREE.BufferGeometry[] {
  const linkGroup = scene.getObjectByName("opensdl-topology-links")!;
  return linkGroup.children
    .filter(
      (child): child is THREE.Mesh =>
        child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh),
    )
    .map((mesh) => mesh.geometry);
}

export function findNodeGroup(
  sceneOrRoot: THREE.Object3D,
  nodeId: string,
): THREE.Group {
  const nodeRoot =
    sceneOrRoot.name === "opensdl-topology-nodes"
      ? sceneOrRoot
      : sceneOrRoot.getObjectByName("opensdl-topology-nodes")!;
  return nodeRoot.children.find(
    (child): child is THREE.Group =>
      child instanceof THREE.Group && child.userData.topologyNodeId === nodeId,
  )!;
}

export function findSpriteByRole(
  group: THREE.Object3D,
  role: TopologyNodeObjectRole,
): THREE.Sprite {
  return group.children.find(
    (child): child is THREE.Sprite =>
      child instanceof THREE.Sprite &&
      child.name === role &&
      child.userData.role === role,
  )!;
}

export function findLineByRole(
  group: THREE.Object3D,
  role: TopologyNodeObjectRole,
): THREE.Line {
  return group.children.find(
    (child): child is THREE.Line =>
      child instanceof THREE.Line &&
      child.name === role &&
      child.userData.role === role,
  )!;
}

const HALO_ROLES = new Set<string>(["hub-halo", "worker-halo", "entry-halo"]);

export interface FakeWebGLRendererRecord {
  readonly domElement: HTMLCanvasElement;
  readonly render: ReturnType<typeof vi.fn>;
  readonly setSize: ReturnType<typeof vi.fn>;
  readonly setPixelRatio: ReturnType<typeof vi.fn>;
  readonly dispose: ReturnType<typeof vi.fn>;
  readonly forceContextLoss: ReturnType<typeof vi.fn>;
  lastScene: THREE.Scene | null;
  lastCamera: THREE.PerspectiveCamera | null;
}

export interface FakeWebGLRendererState {
  readonly records: FakeWebGLRendererRecord[];
  shouldThrow: boolean;
}

export function collectDisposableObjects(root: THREE.Object3D): {
  readonly geometries: Set<THREE.BufferGeometry>;
  readonly materials: Set<THREE.Material>;
} {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    if (
      !(object instanceof THREE.Sprite) &&
      "geometry" in object &&
      object.geometry instanceof THREE.BufferGeometry
    ) {
      geometries.add(object.geometry);
    }
    if ("material" in object) {
      const material = object.material;
      if (Array.isArray(material)) {
        for (const item of material) {
          if (item instanceof THREE.Material) {
            materials.add(item);
          }
        }
      } else if (material instanceof THREE.Material) {
        materials.add(material);
      }
    }
  });
  return { geometries, materials };
}

export function findHaloSprites(sceneOrRoot: THREE.Object3D): THREE.Sprite[] {
  const nodeRoot =
    sceneOrRoot.name === "opensdl-topology-nodes"
      ? sceneOrRoot
      : sceneOrRoot.getObjectByName("opensdl-topology-nodes")!;
  return nodeRoot.children
    .flatMap((group) => group.children)
    .filter(
      (child): child is THREE.Sprite =>
        child instanceof THREE.Sprite &&
        typeof child.userData.role === "string" &&
        HALO_ROLES.has(child.userData.role) &&
        child.name === child.userData.role,
    );
}
