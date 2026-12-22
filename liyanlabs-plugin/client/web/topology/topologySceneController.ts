import * as THREE from "three";
import {
  resolveTopologyLineage,
  type TopologyGraphLayout,
  type TopologyLineage,
  type TopologyRadarRings,
  type TopologyViewPreset,
} from "../laboratoryTopologyLayout";
import {
  buildRadarPointCloudBaseplate,
  type RadarPointCloudResult,
} from "./radarPointCloud";
import { createTopologyCameraRig } from "./topologyCamera";
import { createTopologyLinksStore } from "./topologyLinks";
import {
  createTopologyNodeVisualStore,
  type TopologyNodeVisualContext,
} from "./topologyNodeObjects";
import { createDisposableRegistry } from "./topologyResources";
import {
  resolveTopologyThemePalette,
  type TopologyThemeKind,
  type TopologyThemePalette,
} from "./topologyTheme";

const MAX_PIXEL_RATIO = 1.5;
const COMPACT_WIDTH_THRESHOLD = 620;
const IDLE_FRAME_INTERVAL_MS = 1000 / 30;
const POINTER_CLICK_DRAG_THRESHOLD_PX = 6;

interface PrimaryPointerState {
  readonly id: number;
  readonly downX: number;
  readonly downY: number;
  dragged: boolean;
}

export interface TopologySceneSyncState {
  readonly layout: TopologyGraphLayout;
  readonly dark: boolean;
  readonly hubStatusSummary: string;
  readonly thumbnails: ReadonlyMap<string, string>;
  readonly hoveredNodeId: string | null;
  readonly reducedMotion: boolean;
  readonly animationActive: boolean;
  readonly clickableEntries: boolean;
}

export interface TopologySceneCallbacks {
  readonly onSelectEntry: (entryId: string) => void;
  readonly onHoverNode: (nodeId: string | null) => void;
  readonly onContextLost?: () => void;
  readonly onContextRestored?: () => void;
}

export interface TopologyViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface TopologySceneController {
  sync(state: TopologySceneSyncState): void;
  resize(width: number, height: number): void;
  setViewPreset(preset: TopologyViewPreset, animate: boolean): void;
  zoomBy(factor: number, animate: boolean): void;
  fitView(animate: boolean): void;
  dispose(): void;
}

function ringsSignature(rings: TopologyRadarRings): string {
  return `${rings.workerRadius}|${rings.deviceRadius}|${rings.outerRadius}`;
}

function laboratoryKindOf(layout: TopologyGraphLayout): TopologyThemeKind {
  const hub = layout.nodes[0];
  return hub?.kind === "hub" ? hub.laboratoryKind : "physical";
}

function resolveNodeIdFromObject(object: THREE.Object3D | null): string | null {
  let cursor: THREE.Object3D | null = object;
  while (cursor) {
    if (typeof cursor.userData.topologyNodeId === "string") {
      return cursor.userData.topologyNodeId;
    }
    cursor = cursor.parent;
  }
  return null;
}

export function mountTopologyScene(
  container: HTMLElement,
  initialState: TopologySceneSyncState,
  callbacks: TopologySceneCallbacks,
  initialViewPreset: TopologyViewPreset = "oblique",
  initialSize?: TopologyViewportSize,
): TopologySceneController | null {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof WebGLRenderingContext === "undefined"
  ) {
    return null;
  }

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
  } catch {
    container.replaceChildren();
    return null;
  }

  const canvas = renderer.domElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  container.replaceChildren(canvas);

  renderer.setPixelRatio(
    Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO),
  );
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  const initialShouldAnimate =
    initialState.animationActive && !initialState.reducedMotion;

  const linksStore = createTopologyLinksStore();
  scene.add(linksStore.group);

  const radarRegistry = createDisposableRegistry();
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const activePointerIds = new Set<number>();

  let disposed = false;
  let contextLost = false;
  let currentState = initialState;
  let activeViewPreset: TopologyViewPreset = initialViewPreset;
  let currentPalette: TopologyThemePalette = resolveTopologyThemePalette(
    initialState.dark,
    laboratoryKindOf(initialState.layout),
  );
  let activeLineage: TopologyLineage | null = resolveTopologyLineage(
    initialState.hoveredNodeId,
    initialState.layout.links,
  );
  let radarResult: RadarPointCloudResult | null = null;
  let viewportWidth = 0;
  let viewportHeight = 0;
  let hasFramedInitialView = false;
  let hasUserInteracted = false;
  let controlsInteracting = false;
  let tapCandidate: PrimaryPointerState | null = null;
  let lastEmittedHoverId: string | null = initialState.hoveredNodeId;
  let isAnimating = initialShouldAnimate;
  let liveFrameId: number | null = null;
  let staticFrameId: number | null = null;
  let lastLiveRenderMs = 0;
  let lastTickMs = 0;
  let controlsDirtyUntilMs = 0;

  const cancelStaticFrame = () => {
    if (staticFrameId !== null) {
      window.cancelAnimationFrame(staticFrameId);
      staticFrameId = null;
    }
  };

  const cancelLiveFrame = () => {
    if (liveFrameId !== null) {
      window.cancelAnimationFrame(liveFrameId);
      liveFrameId = null;
    }
  };

  const renderNow = () => {
    if (disposed || contextLost || viewportWidth <= 0 || viewportHeight <= 0) {
      return;
    }
    cancelStaticFrame();
    renderer.render(scene, cameraRig.camera);
  };

  const requestStaticRender = () => {
    if (disposed || contextLost || isAnimating || staticFrameId !== null) {
      return;
    }
    staticFrameId = window.requestAnimationFrame(() => {
      staticFrameId = null;
      if (disposed || contextLost || isAnimating) return;
      renderNow();
    });
  };

  const cameraRig = createTopologyCameraRig({
    canvas,
    initialRings: initialState.layout.rings,
    initialShouldAnimate,
    callbacks: {
      onInteractionStart() {
        controlsInteracting = true;
        hasUserInteracted = true;
        controlsDirtyUntilMs = performance.now() + 600;
      },
      onInteractionEnd() {
        controlsInteracting = false;
        activePointerIds.clear();
        tapCandidate = null;
        controlsDirtyUntilMs = performance.now() + 400;
      },
      onUserControlChange() {
        controlsDirtyUntilMs = performance.now() + 400;
        if (!isAnimating) {
          requestStaticRender();
        }
      },
    },
  });

  const visualStore = createTopologyNodeVisualStore({
    maxAnisotropy,
    onVisualMutated: requestStaticRender,
  });
  scene.add(visualStore.group);

  const isCompactViewport = (): boolean =>
    viewportWidth > 0 && viewportWidth < COMPACT_WIDTH_THRESHOLD;

  const buildVisualContext = (): TopologyNodeVisualContext => ({
    palette: currentPalette,
    compact: isCompactViewport(),
    hubStatusSummary: currentState.hubStatusSummary,
    thumbnails: currentState.thumbnails,
  });

  const rebuildBaseplate = () => {
    if (radarResult) {
      scene.remove(radarResult.group);
      radarResult = null;
    }
    radarRegistry.disposeAll();
    radarResult = buildRadarPointCloudBaseplate(
      currentState.layout.rings,
      currentPalette,
      radarRegistry,
    );
    scene.add(radarResult.group);
  };

  const rebuildGraph = (shouldAnimate: boolean) => {
    visualStore.rebuild(
      currentState.layout.nodes,
      buildVisualContext(),
      activeLineage,
    );
    linksStore.rebuild(
      currentState.layout.nodeById,
      currentState.layout.links,
      currentPalette,
      activeLineage,
      shouldAnimate,
    );
  };

  const canAnimateCamera = (): boolean =>
    !contextLost && isAnimating && !currentState.reducedMotion;

  const applyCameraPreset = (
    preset: TopologyViewPreset,
    animate: boolean,
  ): boolean => {
    const snapped = cameraRig.applyPreset(
      currentState.layout.rings,
      preset,
      viewportWidth,
      viewportHeight,
      animate,
      canAnimateCamera(),
    );
    if (snapped) {
      renderNow();
    }
    return snapped && !contextLost;
  };

  const stepLiveFrame = (timestampMs: number) => {
    liveFrameId = null;
    if (disposed || contextLost || !isAnimating) return;
    liveFrameId = window.requestAnimationFrame(stepLiveFrame);

    const interactive =
      controlsInteracting ||
      activePointerIds.size > 0 ||
      cameraRig.hasActiveTransition ||
      timestampMs < controlsDirtyUntilMs;
    if (
      !interactive &&
      lastLiveRenderMs > 0 &&
      timestampMs - lastLiveRenderMs < IDLE_FRAME_INTERVAL_MS
    ) {
      return;
    }

    const deltaSeconds =
      lastTickMs > 0
        ? Math.max(0, Math.min(0.05, (timestampMs - lastTickMs) / 1000))
        : 0;
    lastTickMs = timestampMs;
    lastLiveRenderMs = timestampMs;

    cameraRig.stepTransition(timestampMs);

    if (deltaSeconds > 0) {
      radarResult?.tick(deltaSeconds);
      linksStore.tick(deltaSeconds, isAnimating);
    }
    renderNow();
  };

  const setAnimationMode = (shouldAnimate: boolean): boolean => {
    const changed = isAnimating !== shouldAnimate;
    isAnimating = shouldAnimate;
    if (changed) {
      cameraRig.setAnimationMode(shouldAnimate);
    }
    return changed;
  };

  const reconcileRenderLoop = (
    shouldAnimate: boolean,
    needsStaticRender: boolean,
  ) => {
    if (disposed || contextLost) return;
    if (shouldAnimate) {
      cancelStaticFrame();
      if (liveFrameId === null) {
        lastTickMs = 0;
        lastLiveRenderMs = 0;
        liveFrameId = window.requestAnimationFrame(stepLiveFrame);
      }
    } else {
      cancelLiveFrame();
      if (needsStaticRender) {
        requestStaticRender();
      }
    }
  };

  const pickNodeIdAtEvent = (event: PointerEvent): string | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    visualStore.group.updateMatrixWorld(true);
    cameraRig.camera.updateMatrixWorld();
    raycaster.setFromCamera(pointerNdc, cameraRig.camera);
    const intersections = raycaster.intersectObjects(
      [...visualStore.pickTargets],
      false,
    );
    for (const hit of intersections) {
      if (!hit.object.visible) continue;
      const nodeId = resolveNodeIdFromObject(hit.object);
      if (nodeId) return nodeId;
    }
    return null;
  };

  const emitHover = (nodeId: string | null) => {
    if (nodeId === lastEmittedHoverId) return;
    lastEmittedHoverId = nodeId;
    callbacks.onHoverNode(nodeId);
  };

  const resetPointerInteraction = () => {
    activePointerIds.clear();
    tapCandidate = null;
    controlsInteracting = false;
    canvas.style.cursor = "";
    emitHover(null);
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (disposed || contextLost) return;
    if (activePointerIds.size > 1) {
      tapCandidate = null;
      canvas.style.cursor = "";
      emitHover(null);
      return;
    }
    if (tapCandidate && event.pointerId === tapCandidate.id) {
      if (tapCandidate.dragged) return;
      const moved = Math.hypot(
        event.clientX - tapCandidate.downX,
        event.clientY - tapCandidate.downY,
      );
      if (moved > POINTER_CLICK_DRAG_THRESHOLD_PX) {
        tapCandidate.dragged = true;
        canvas.style.cursor = "";
        emitHover(null);
        return;
      }
    } else if (controlsInteracting) {
      canvas.style.cursor = "";
      emitHover(null);
      return;
    }
    const hitId = pickNodeIdAtEvent(event);
    const hitNode = hitId ? currentState.layout.nodeById.get(hitId) : undefined;
    const isClickableEntry =
      currentState.clickableEntries &&
      (hitNode?.kind === "device" || hitNode?.kind === "camera");
    canvas.style.cursor = isClickableEntry ? "pointer" : "";
    emitHover(hitId);
  };

  const handlePointerReset = () => {
    if (disposed) return;
    resetPointerInteraction();
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (disposed || contextLost) return;
    activePointerIds.add(event.pointerId);
    if (activePointerIds.size > 1 || event.button !== 0) {
      tapCandidate = null;
      return;
    }
    tapCandidate = {
      id: event.pointerId,
      downX: event.clientX,
      downY: event.clientY,
      dragged: false,
    };
  };

  const handlePointerUp = (event: PointerEvent) => {
    if (disposed || contextLost) return;
    activePointerIds.delete(event.pointerId);
    const finishedPointer = tapCandidate;
    if (finishedPointer?.id === event.pointerId) {
      tapCandidate = null;
    }
    if (
      !finishedPointer ||
      finishedPointer.id !== event.pointerId ||
      finishedPointer.dragged ||
      activePointerIds.size > 0 ||
      event.button !== 0 ||
      !currentState.clickableEntries
    ) {
      return;
    }
    const moved = Math.hypot(
      event.clientX - finishedPointer.downX,
      event.clientY - finishedPointer.downY,
    );
    if (moved > POINTER_CLICK_DRAG_THRESHOLD_PX) return;
    const hitId = pickNodeIdAtEvent(event);
    const hitNode = hitId ? currentState.layout.nodeById.get(hitId) : undefined;
    if (hitNode?.kind === "device" || hitNode?.kind === "camera") {
      callbacks.onSelectEntry(hitNode.entry.id);
    } else if (!hitNode) {
      emitHover(null);
    }
  };

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    cameraRig.setEnabled(false);
    resetPointerInteraction();
    cancelLiveFrame();
    cancelStaticFrame();
    callbacks.onContextLost?.();
  };

  const handleContextRestored = () => {
    if (disposed) return;
    contextLost = false;
    cameraRig.setEnabled(true);
    callbacks.onContextRestored?.();
    if (disposed) return;
    reconcileRenderLoop(isAnimating, true);
  };

  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerleave", handlePointerReset);
  canvas.addEventListener("pointercancel", handlePointerReset);
  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointerup", handlePointerUp);
  canvas.addEventListener("webglcontextlost", handleContextLost);
  canvas.addEventListener("webglcontextrestored", handleContextRestored);

  scene.background = new THREE.Color(currentPalette.backgroundHex);
  if (initialSize && initialSize.width > 0 && initialSize.height > 0) {
    viewportWidth = Math.round(initialSize.width);
    viewportHeight = Math.round(initialSize.height);
    cameraRig.resize(viewportWidth, viewportHeight);
    renderer.setSize(viewportWidth, viewportHeight, false);
    hasFramedInitialView = true;
  }
  rebuildBaseplate();
  rebuildGraph(initialShouldAnimate);
  if (hasFramedInitialView) {
    applyCameraPreset(activeViewPreset, false);
  }
  if (initialShouldAnimate) {
    reconcileRenderLoop(true, false);
  }

  return {
    sync(nextState) {
      if (disposed || nextState === currentState) return;
      const prevState = currentState;
      const prevKind = laboratoryKindOf(prevState.layout);
      const nextKind = laboratoryKindOf(nextState.layout);
      const themeChanged =
        prevState.dark !== nextState.dark || prevKind !== nextKind;
      const ringsChanged =
        ringsSignature(prevState.layout.rings) !==
        ringsSignature(nextState.layout.rings);
      const structureChanged =
        prevState.layout.structureSignature !==
        nextState.layout.structureSignature;
      const hoverChanged = prevState.hoveredNodeId !== nextState.hoveredNodeId;
      const nextShouldAnimate =
        nextState.animationActive && !nextState.reducedMotion;

      currentState = nextState;
      lastEmittedHoverId = nextState.hoveredNodeId;
      if (
        !nextState.clickableEntries ||
        (hoverChanged && nextState.hoveredNodeId === null)
      ) {
        canvas.style.cursor = "";
      }
      const animationModeChanged = setAnimationMode(nextShouldAnimate);

      if (themeChanged) {
        currentPalette = resolveTopologyThemePalette(nextState.dark, nextKind);
        scene.background = new THREE.Color(currentPalette.backgroundHex);
      }
      if (hoverChanged || structureChanged) {
        activeLineage = resolveTopologyLineage(
          nextState.hoveredNodeId,
          nextState.layout.links,
        );
      }
      if (themeChanged || ringsChanged) {
        cameraRig.syncBounds(nextState.layout.rings);
        rebuildBaseplate();
      }

      let needsStaticRender =
        themeChanged || ringsChanged || animationModeChanged;
      if (structureChanged) {
        rebuildGraph(nextShouldAnimate);
        const renderedSync =
          ringsChanged && hasFramedInitialView && !hasUserInteracted
            ? applyCameraPreset(activeViewPreset, true)
            : false;
        needsStaticRender = !renderedSync;
      } else {
        const visualsChanged = visualStore.updateInPlace(
          nextState.layout.nodes,
          buildVisualContext(),
          activeLineage,
        );
        const linksChanged = linksStore.sync(
          nextState.layout.nodeById,
          nextState.layout.links,
          currentPalette,
          activeLineage,
          nextShouldAnimate,
        );
        needsStaticRender = needsStaticRender || visualsChanged || linksChanged;
      }

      reconcileRenderLoop(nextShouldAnimate, needsStaticRender);
    },

    resize(width, height) {
      if (disposed || width <= 0 || height <= 0) return;
      const roundedWidth = Math.round(width);
      const roundedHeight = Math.round(height);
      if (roundedWidth === viewportWidth && roundedHeight === viewportHeight) {
        return;
      }
      const previousCompact = isCompactViewport();
      viewportWidth = roundedWidth;
      viewportHeight = roundedHeight;
      cameraRig.resize(roundedWidth, roundedHeight);
      renderer.setSize(roundedWidth, roundedHeight, false);
      if (isCompactViewport() !== previousCompact) {
        visualStore.updateInPlace(
          currentState.layout.nodes,
          buildVisualContext(),
          activeLineage,
        );
      }
      if (!hasFramedInitialView) {
        hasFramedInitialView = true;
        applyCameraPreset(activeViewPreset, false);
      } else {
        renderNow();
      }
    },

    setViewPreset(preset, animate) {
      if (disposed) return;
      activeViewPreset = preset;
      hasUserInteracted = false;
      applyCameraPreset(preset, animate);
    },

    zoomBy(factor, animate) {
      if (disposed || factor <= 0) return;
      hasUserInteracted = true;
      const snapped = cameraRig.zoomBy(
        factor,
        currentState.layout.rings,
        animate,
        canAnimateCamera(),
      );
      if (snapped) {
        renderNow();
      }
    },

    fitView(animate) {
      if (disposed) return;
      hasUserInteracted = false;
      applyCameraPreset(activeViewPreset, animate);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      cancelLiveFrame();
      cancelStaticFrame();
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", handlePointerReset);
      canvas.removeEventListener("pointercancel", handlePointerReset);
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointerup", handlePointerUp);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      cameraRig.dispose();
      if (radarResult) {
        scene.remove(radarResult.group);
        radarResult = null;
      }
      scene.remove(linksStore.group);
      scene.remove(visualStore.group);
      linksStore.dispose();
      radarRegistry.disposeAll();
      visualStore.dispose();
      if (!contextLost) {
        renderer.forceContextLoss();
      }
      renderer.dispose();
      container.replaceChildren();
    },
  };
}
