import * as THREE from "three";
import type {
  HubTopologyNode,
  TopologyGraphNode,
  TopologyLineage,
} from "../laboratoryTopologyLayout";
import {
  createDisposableRegistry,
  createTopologyImageCache,
} from "./topologyResources";
import {
  createFallbackHubIconTexture,
  createHaloTexture,
  createHubLabelTexture,
} from "./topologySprites";
import {
  hubHostFallbackSignature,
  hubSignature,
  nodeLineageEquals,
  resolveHubStyle,
} from "./topologyNodeStyles";
import {
  applyNodeStyle,
  applySpriteScale,
  applyTrackedListOpacity,
  ENTRY_CONFIG,
  hasPaletteHalos,
  NODE_LAYOUT,
  resolveHubLabelHeight,
  setSpriteTexture,
  WORKER_CONFIG,
  type EntryVisualHandle,
  type HubVisualHandle,
  type NodePedestalSpec,
  type OpacityTrackedMaterial,
  type PedestalMaterials,
  type SatelliteNodeConfig,
  type SatelliteTopologyNode,
  type SatelliteVisualHandle,
  type SharedPaletteHalos,
  type ThumbnailSpriteHandle,
  type TopologyNodeObjectRole,
  type WorkerVisualHandle,
} from "./topologyNodeConfig";
import type { TopologyThemePalette } from "./topologyTheme";

export type { TopologyNodeObjectRole } from "./topologyNodeConfig";

interface NodeUpdatePass {
  readonly context: TopologyNodeVisualContext;
  readonly halos: SharedPaletteHalos;
  readonly paletteChanged: boolean;
  readonly activeLineage: TopologyLineage | null;
  readonly lineageChanged: boolean;
}

export interface TopologyNodeVisualContext {
  readonly palette: TopologyThemePalette;
  readonly compact: boolean;
  readonly hubStatusSummary: string;
  readonly thumbnails: ReadonlyMap<string, string>;
}

export interface TopologyNodeVisualStore {
  readonly group: THREE.Group;
  readonly pickTargets: readonly THREE.Object3D[];
  rebuild(
    nodes: readonly TopologyGraphNode[],
    context: TopologyNodeVisualContext,
    activeLineage: TopologyLineage | null,
  ): void;
  updateInPlace(
    nodes: readonly TopologyGraphNode[],
    context: TopologyNodeVisualContext,
    activeLineage: TopologyLineage | null,
  ): boolean;
  dispose(): void;
}

export function createTopologyNodeVisualStore(options: {
  readonly maxAnisotropy: number;
  readonly onVisualMutated: () => void;
}): TopologyNodeVisualStore {
  const { maxAnisotropy, onVisualMutated } = options;
  const group = new THREE.Group();
  group.name = "opensdl-topology-nodes";
  const pickTargets: THREE.Object3D[] = [];
  const nodeRegistry = createDisposableRegistry();
  const paletteHaloRegistry = createDisposableRegistry();
  const imageCache = createTopologyImageCache(maxAnisotropy);
  const sharedSocketGeometry = new THREE.RingGeometry(1.7, 3.0, 24);
  sharedSocketGeometry.rotateX(-Math.PI / 2);
  const sharedOuterHubSocketGeometry = new THREE.RingGeometry(2.75, 3.25, 32);
  sharedOuterHubSocketGeometry.rotateX(-Math.PI / 2);
  const sharedStemGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -1, 0),
  ]);

  let disposed = false;
  let sharedHalos: SharedPaletteHalos | null = null;
  let appliedPalette: TopologyThemePalette | null = null;
  let appliedLineage: TopologyLineage | null = null;
  let hubVisual: HubVisualHandle | null = null;
  const workerVisuals = new Map<string, WorkerVisualHandle>();
  const entryVisuals = new Map<string, EntryVisualHandle>();
  const nodeOpacityMaterials = new Map<string, OpacityTrackedMaterial[]>();

  const ensurePaletteHalos = (
    palette: TopologyThemePalette,
  ): SharedPaletteHalos => {
    if (sharedHalos && sharedHalos.palette === palette) {
      return sharedHalos;
    }
    paletteHaloRegistry.disposeAll();
    const halo = (inner: string, mid: string) => {
      const texture = createHaloTexture(inner, mid);
      return texture ? paletteHaloRegistry.trackTexture(texture) : null;
    };
    sharedHalos = {
      palette,
      hub: halo(palette.hubHaloInner, palette.hubHaloMid),
      worker: halo(palette.workerHaloInner, palette.workerHaloMid),
      device: halo(palette.deviceHaloInner, palette.deviceHaloMid),
      camera: halo(palette.cameraHaloInner, palette.cameraHaloMid),
      offline: halo(palette.offlineHaloInner, palette.offlineHaloMid),
    };
    return sharedHalos;
  };

  const trackNodeOpacity = (
    nodeId: string,
    material: THREE.Material & { opacity: number },
    baseOpacity: number,
  ): OpacityTrackedMaterial => {
    const entry: OpacityTrackedMaterial = { material, baseOpacity };
    const existing = nodeOpacityMaterials.get(nodeId) ?? [];
    existing.push(entry);
    nodeOpacityMaterials.set(nodeId, existing);
    return entry;
  };

  const addTrackedSprite = (
    nodeGroup: THREE.Group,
    nodeId: string,
    spec: {
      readonly role: TopologyNodeObjectRole;
      readonly map: THREE.Texture | null | undefined;
      readonly width: number;
      readonly height: number;
      readonly offsetY: number;
      readonly opacity?: number;
      readonly renderOrder: number;
      readonly pickable?: boolean;
    },
  ) => {
    const opacity = spec.opacity ?? 1;
    const material = nodeRegistry.trackMaterial(
      new THREE.SpriteMaterial({
        map: spec.map ?? null,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
    );
    const opacityEntry = trackNodeOpacity(nodeId, material, opacity);
    const sprite = new THREE.Sprite(material);
    sprite.name = spec.role;
    sprite.userData.role = spec.role;
    sprite.scale.set(spec.width, spec.height, 1);
    sprite.position.set(0, spec.offsetY, 0);
    sprite.renderOrder = spec.renderOrder;
    nodeGroup.add(sprite);
    if (spec.pickable) {
      pickTargets.push(sprite);
    }
    return { sprite, material, opacityEntry };
  };

  const buildNodePedestal = (
    nodeGroup: THREE.Group,
    nodeId: string,
    elevationY: number,
    spec: NodePedestalSpec,
    includeHalo: boolean,
  ): PedestalMaterials => {
    const haloMaterial = includeHalo
      ? addTrackedSprite(nodeGroup, nodeId, {
          role: spec.haloRole,
          map: null,
          width: spec.haloSize,
          height: spec.haloSize,
          offsetY: spec.haloOffsetY,
          opacity: spec.haloOpacity,
          renderOrder: 4,
          pickable: false,
        }).material
      : null;

    const stemMaterial = nodeRegistry.trackMaterial(
      new THREE.LineBasicMaterial({
        transparent: true,
        opacity: spec.stemOpacity,
        depthWrite: false,
      }),
    );
    trackNodeOpacity(nodeId, stemMaterial, spec.stemOpacity);
    const line = new THREE.Line(sharedStemGeometry, stemMaterial);
    line.name = "drop-stem";
    line.userData.role = "drop-stem";
    line.scale.set(1, Math.max(0.5, elevationY - spec.ringElevationY), 1);
    line.renderOrder = 3;
    nodeGroup.add(line);

    const socketMaterial = nodeRegistry.trackMaterial(
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: spec.socketOpacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    trackNodeOpacity(nodeId, socketMaterial, spec.socketOpacity);
    const mesh = new THREE.Mesh(sharedSocketGeometry, socketMaterial);
    mesh.name = "anchor-socket";
    mesh.userData.role = "anchor-socket";
    mesh.position.set(0, spec.ringElevationY - elevationY, 0);
    mesh.scale.set(spec.socketScale, 1, spec.socketScale);
    mesh.renderOrder = 3;
    nodeGroup.add(mesh);

    let outerSocketMaterial: THREE.MeshBasicMaterial | null = null;
    if (
      spec.outerSocketScaleFactor !== undefined &&
      spec.outerSocketOpacity !== undefined
    ) {
      outerSocketMaterial = nodeRegistry.trackMaterial(
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: spec.outerSocketOpacity,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      trackNodeOpacity(nodeId, outerSocketMaterial, spec.outerSocketOpacity);
      const outerMesh = new THREE.Mesh(
        sharedOuterHubSocketGeometry,
        outerSocketMaterial,
      );
      const outerScale = spec.socketScale * spec.outerSocketScaleFactor;
      outerMesh.name = "outer-anchor-socket";
      outerMesh.userData.role = "outer-anchor-socket";
      outerMesh.position.set(0, spec.ringElevationY - elevationY, 0);
      outerMesh.scale.set(outerScale, 1, outerScale);
      outerMesh.renderOrder = 3;
      nodeGroup.add(outerMesh);
    }

    return { haloMaterial, stemMaterial, socketMaterial, outerSocketMaterial };
  };

  const cancelActiveSubscriptions = () => {
    if (hubVisual?.unsubscribeLoad) {
      hubVisual.unsubscribeLoad();
      hubVisual.unsubscribeLoad = null;
    }
    for (const handle of [
      ...workerVisuals.values(),
      ...entryVisuals.values(),
    ]) {
      handle.unsubscribeLoad?.();
      handle.unsubscribeLoad = null;
    }
  };

  const revertSpriteToFallback = (handle: ThumbnailSpriteHandle): boolean => {
    const fallbackTexture = handle.fallbackAsset?.texture ?? null;
    const nextVisible = Boolean(fallbackTexture);
    const mapChanged = setSpriteTexture(handle.iconMaterial, fallbackTexture);
    const changed = mapChanged || handle.iconSprite.visible !== nextVisible;
    handle.iconSprite.visible = nextVisible;
    handle.iconSprite.scale.set(handle.spriteSize, handle.spriteSize, 1);
    return changed;
  };

  const subscribeAsyncImage = (
    url: string,
    handlers: {
      readonly onLoaded: (
        loaded: { readonly texture: THREE.Texture; readonly aspect: number },
        isAsync: boolean,
      ) => void;
      readonly onError: (isAsync: boolean) => void;
    },
  ) => {
    let synchronous = true;
    const subscription = imageCache.request(url, {
      onLoaded(loaded) {
        handlers.onLoaded(loaded, !synchronous);
      },
      onError() {
        handlers.onError(!synchronous);
      },
    });
    synchronous = false;
    return {
      settled: subscription.settled,
      unsubscribe: subscription.settled ? null : subscription.unsubscribe,
    };
  };

  const applyThumbnailToSprite = (
    handle: ThumbnailSpriteHandle,
    thumbnailUrl: string | undefined,
  ): boolean => {
    if (!thumbnailUrl) {
      handle.unsubscribeLoad?.();
      handle.unsubscribeLoad = null;
      if (handle.appliedThumbnailUrl !== null) {
        handle.appliedThumbnailUrl = null;
        return revertSpriteToFallback(handle);
      }
      return false;
    }

    if (handle.appliedThumbnailUrl === thumbnailUrl) return false;
    handle.unsubscribeLoad?.();
    handle.unsubscribeLoad = null;
    handle.appliedThumbnailUrl = thumbnailUrl;

    let mutated = false;
    const subscription = subscribeAsyncImage(thumbnailUrl, {
      onLoaded(loaded, isAsync) {
        if (disposed || handle.appliedThumbnailUrl !== thumbnailUrl) return;
        handle.unsubscribeLoad = null;
        setSpriteTexture(handle.iconMaterial, loaded.texture);
        handle.iconSprite.visible = true;
        applySpriteScale(handle.iconSprite, loaded.aspect, handle.spriteSize);
        mutated = true;
        if (isAsync) {
          onVisualMutated();
        }
      },
      onError(isAsync) {
        if (disposed || handle.appliedThumbnailUrl !== thumbnailUrl) return;
        handle.unsubscribeLoad = null;
        if (revertSpriteToFallback(handle)) {
          mutated = true;
          if (isAsync) {
            onVisualMutated();
          }
        }
      },
    });
    handle.unsubscribeLoad = subscription.unsubscribe;
    if (!subscription.settled && revertSpriteToFallback(handle)) {
      mutated = true;
    }
    return mutated;
  };

  const buildHubNode = (
    node: HubTopologyNode,
    context: TopologyNodeVisualContext,
  ): THREE.Group => {
    const nodeGroup = new THREE.Group();
    const { palette, compact, hubStatusSummary, thumbnails } = context;
    const halos = ensurePaletteHalos(palette);
    const layout = NODE_LAYOUT.hub;
    const pedestal = buildNodePedestal(
      nodeGroup,
      node.id,
      node.y,
      layout.pedestal,
      hasPaletteHalos(halos),
    );

    const fallbackAsset = createFallbackHubIconTexture(
      node,
      palette,
      maxAnisotropy,
    );
    if (fallbackAsset) {
      nodeRegistry.trackTexture(fallbackAsset.texture);
    }
    const iconLayer = addTrackedSprite(nodeGroup, node.id, {
      role: "hub-icon",
      map: fallbackAsset?.texture ?? null,
      width: layout.iconSize,
      height: layout.iconSize,
      offsetY: layout.iconOffsetY,
      renderOrder: 6,
      pickable: true,
    });
    iconLayer.sprite.visible = Boolean(fallbackAsset);

    const captionAsset = createHubLabelTexture(
      node,
      hubStatusSummary,
      compact,
      palette,
      maxAnisotropy,
    );
    const labelHeight = resolveHubLabelHeight(node, compact);
    let captionSprite: THREE.Sprite | null = null;
    if (captionAsset) {
      nodeRegistry.trackTexture(captionAsset.texture);
      captionSprite = addTrackedSprite(nodeGroup, node.id, {
        role: "hub-label",
        map: captionAsset.texture,
        width: labelHeight * captionAsset.aspect,
        height: labelHeight,
        offsetY: layout.labelOffsetY,
        renderOrder: 8,
        pickable: true,
      }).sprite;
    }

    const handle: HubVisualHandle = {
      ...pedestal,
      iconSprite: iconLayer.sprite,
      iconMaterial: iconLayer.material,
      iconOpacityEntry: iconLayer.opacityEntry,
      fallbackAsset,
      spriteSize: layout.iconSize,
      unsubscribeLoad: null,
      appliedThumbnailUrl: null,
      captionAsset,
      captionSprite,
      lastKey: hubSignature(node, hubStatusSummary, compact),
      lastFallbackKey: hubHostFallbackSignature(node, palette),
    };
    applyNodeStyle(handle, resolveHubStyle(node, palette), halos, labelHeight);
    hubVisual = handle;
    applyThumbnailToSprite(handle, thumbnails.get(node.id));
    return nodeGroup;
  };

  const buildSatelliteNode = <TNode extends SatelliteTopologyNode>(
    node: TNode,
    context: TopologyNodeVisualContext,
    config: SatelliteNodeConfig<TNode>,
    targetMap: Map<string, SatelliteVisualHandle<TNode>>,
  ): THREE.Group => {
    const nodeGroup = new THREE.Group();
    const { palette, compact, thumbnails } = context;
    const { layout } = config;
    const halos = ensurePaletteHalos(palette);
    const pedestal = buildNodePedestal(
      nodeGroup,
      node.id,
      node.y,
      layout.pedestal,
      hasPaletteHalos(halos),
    );

    const fallbackAsset = config.createFallback(node, palette, maxAnisotropy);
    if (fallbackAsset) {
      nodeRegistry.trackTexture(fallbackAsset.texture);
    }
    const iconLayer = addTrackedSprite(nodeGroup, node.id, {
      role: layout.iconRole,
      map: fallbackAsset?.texture,
      width: layout.iconSize,
      height: layout.iconSize,
      offsetY: layout.iconOffsetY,
      renderOrder: 6,
      pickable: true,
    });
    iconLayer.sprite.visible = Boolean(fallbackAsset);

    const captionAsset = config.createCaption(
      node,
      compact,
      palette,
      maxAnisotropy,
    );
    const captionHeight = config.resolveCaptionHeight(compact);
    let captionSprite: THREE.Sprite | null = null;
    if (captionAsset) {
      nodeRegistry.trackTexture(captionAsset.texture);
      captionSprite = addTrackedSprite(nodeGroup, node.id, {
        role: layout.captionRole,
        map: captionAsset.texture,
        width: captionHeight * captionAsset.aspect,
        height: captionHeight,
        offsetY: layout.captionOffsetY,
        renderOrder: layout.captionRenderOrder,
        pickable: true,
      }).sprite;
    }

    const handle: SatelliteVisualHandle<TNode> = {
      ...pedestal,
      iconSprite: iconLayer.sprite,
      iconMaterial: iconLayer.material,
      iconOpacityEntry: iconLayer.opacityEntry,
      spriteSize: layout.iconSize,
      unsubscribeLoad: null,
      appliedThumbnailUrl: null,
      captionAsset,
      captionSprite,
      fallbackAsset,
      lastKey: config.signature(node, compact),
      lastFallbackKey: config.fallbackSignature(node, palette),
    };
    applyNodeStyle(
      handle,
      config.resolveStyle(node, palette),
      halos,
      captionHeight,
    );
    targetMap.set(node.id, handle);
    applyThumbnailToSprite(handle, thumbnails.get(node.id));
    return nodeGroup;
  };

  const updateHubNode = (
    node: HubTopologyNode,
    pass: NodeUpdatePass,
  ): boolean => {
    const handle = hubVisual;
    if (!handle) return false;
    const { palette, compact, hubStatusSummary, thumbnails } = pass.context;
    let mutated = false;
    const nextKey = hubSignature(node, hubStatusSummary, compact);
    if (nextKey !== handle.lastKey || pass.paletteChanged) {
      handle.captionAsset?.repaint(node, hubStatusSummary, compact, palette);
      const nextFallbackKey = hubHostFallbackSignature(node, palette);
      if (nextFallbackKey !== handle.lastFallbackKey) {
        handle.fallbackAsset?.repaint(node, palette);
        handle.lastFallbackKey = nextFallbackKey;
      }
      const baseOpacityChanged = applyNodeStyle(
        handle,
        resolveHubStyle(node, palette),
        pass.halos,
        resolveHubLabelHeight(node, compact),
      );
      if (baseOpacityChanged && !pass.lineageChanged) {
        applyTrackedListOpacity(
          node.id,
          [handle.iconOpacityEntry],
          pass.activeLineage,
        );
      }
      handle.lastKey = nextKey;
      mutated = true;
    }
    if (applyThumbnailToSprite(handle, thumbnails.get(node.id))) {
      mutated = true;
    }
    return mutated;
  };

  const updateSatelliteNode = <TNode extends SatelliteTopologyNode>(
    node: TNode,
    pass: NodeUpdatePass,
    config: SatelliteNodeConfig<TNode>,
    targetMap: Map<string, SatelliteVisualHandle<TNode>>,
  ): boolean => {
    const handle = targetMap.get(node.id);
    if (!handle) return false;
    const { palette, compact, thumbnails } = pass.context;
    let mutated = false;
    const nextKey = config.signature(node, compact);
    if (nextKey !== handle.lastKey || pass.paletteChanged) {
      handle.captionAsset?.repaint(node, compact, palette);
      const nextFallbackKey = config.fallbackSignature(node, palette);
      if (nextFallbackKey !== handle.lastFallbackKey) {
        handle.fallbackAsset?.repaint(node, palette);
        handle.lastFallbackKey = nextFallbackKey;
      }
      const baseOpacityChanged = applyNodeStyle(
        handle,
        config.resolveStyle(node, palette),
        pass.halos,
        config.resolveCaptionHeight(compact),
      );
      if (baseOpacityChanged && !pass.lineageChanged) {
        applyTrackedListOpacity(
          node.id,
          [handle.iconOpacityEntry],
          pass.activeLineage,
        );
      }
      handle.lastKey = nextKey;
      mutated = true;
    }
    if (applyThumbnailToSprite(handle, thumbnails.get(node.id))) {
      mutated = true;
    }
    return mutated;
  };

  const buildNodeObject = (
    node: TopologyGraphNode,
    context: TopologyNodeVisualContext,
  ): THREE.Group => {
    const nodeGroup =
      node.kind === "hub"
        ? buildHubNode(node, context)
        : node.kind === "worker"
          ? buildSatelliteNode(node, context, WORKER_CONFIG, workerVisuals)
          : buildSatelliteNode(node, context, ENTRY_CONFIG, entryVisuals);
    nodeGroup.position.set(node.x, node.y, node.z);
    nodeGroup.userData.topologyNodeId = node.id;
    return nodeGroup;
  };

  const clearNodes = () => {
    cancelActiveSubscriptions();
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    pickTargets.length = 0;
    nodeRegistry.disposeAll();
    appliedPalette = null;
    appliedLineage = null;
    hubVisual = null;
    workerVisuals.clear();
    entryVisuals.clear();
    nodeOpacityMaterials.clear();
  };

  const pruneUnusedTextures = (thumbnails: ReadonlyMap<string, string>) => {
    imageCache.prune(new Set<string>(thumbnails.values()));
  };

  const applyLineageOpacity = (activeLineage: TopologyLineage | null) => {
    if (disposed) return;
    appliedLineage = activeLineage;
    for (const [nodeId, trackedList] of nodeOpacityMaterials) {
      applyTrackedListOpacity(nodeId, trackedList, activeLineage);
    }
  };

  return {
    group,
    pickTargets,
    rebuild(nodes, context, activeLineage) {
      if (disposed) return;
      clearNodes();
      appliedPalette = context.palette;
      for (const node of nodes) {
        group.add(buildNodeObject(node, context));
      }
      pruneUnusedTextures(context.thumbnails);
      applyLineageOpacity(activeLineage);
    },
    updateInPlace(nodes, context, activeLineage) {
      if (disposed) return false;
      const { palette, thumbnails } = context;
      const paletteChanged =
        appliedPalette !== null && appliedPalette !== palette;
      const lineageChanged = !nodeLineageEquals(appliedLineage, activeLineage);
      const halos = ensurePaletteHalos(palette);
      const pass: NodeUpdatePass = {
        context,
        halos,
        paletteChanged,
        activeLineage,
        lineageChanged,
      };
      let visualsChanged = false;

      for (const node of nodes) {
        if (node.kind === "hub") {
          visualsChanged = updateHubNode(node, pass) || visualsChanged;
        } else if (node.kind === "worker") {
          visualsChanged =
            updateSatelliteNode(node, pass, WORKER_CONFIG, workerVisuals) ||
            visualsChanged;
        } else if (node.kind === "device" || node.kind === "camera") {
          visualsChanged =
            updateSatelliteNode(node, pass, ENTRY_CONFIG, entryVisuals) ||
            visualsChanged;
        }
      }

      if (lineageChanged) {
        applyLineageOpacity(activeLineage);
        visualsChanged = true;
      }
      appliedPalette = palette;
      pruneUnusedTextures(thumbnails);
      return visualsChanged;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearNodes();
      paletteHaloRegistry.disposeAll();
      imageCache.dispose();
      sharedSocketGeometry.dispose();
      sharedOuterHubSocketGeometry.dispose();
      sharedStemGeometry.dispose();
      sharedHalos = null;
    },
  };
}
