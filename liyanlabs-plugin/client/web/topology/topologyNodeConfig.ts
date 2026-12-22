import * as THREE from "three";
import type {
  EntryTopologyNode,
  HubTopologyNode,
  TopologyLineage,
  WorkerTopologyNode,
} from "../laboratoryTopologyLayout";
import { TOPOLOGY_RING_ELEVATIONS } from "./radarPointCloud";
import {
  createDeviceLabelTexture,
  createFallbackDeviceIconTexture,
  createFallbackWorkerHostTexture,
  createHubLabelTexture,
  createWorkerBadgeTexture,
  type SpriteTextureAsset,
} from "./topologySprites";
import {
  entryFallbackSignature,
  entrySignature,
  resolveEntryStyle,
  resolveLineageOpacityFactor,
  resolveWorkerStyle,
  workerHostFallbackSignature,
  workerSignature,
  type HubStyleDescriptor,
  type SatelliteStyleDescriptor,
  type TopologyHaloKey,
} from "./topologyNodeStyles";
import type { TopologyThemePalette } from "./topologyTheme";

export type TopologyNodeObjectRole =
  | "hub-halo"
  | "hub-icon"
  | "hub-label"
  | "worker-halo"
  | "worker-host"
  | "worker-badge"
  | "entry-halo"
  | "entry-icon"
  | "entry-label"
  | "drop-stem"
  | "anchor-socket"
  | "outer-anchor-socket";

export interface NodePedestalSpec {
  readonly haloRole: "hub-halo" | "worker-halo" | "entry-halo";
  readonly haloSize: number;
  readonly haloOpacity: number;
  readonly haloOffsetY: number;
  readonly ringElevationY: number;
  readonly stemOpacity: number;
  readonly socketScale: number;
  readonly socketOpacity: number;
  readonly outerSocketScaleFactor?: number;
  readonly outerSocketOpacity?: number;
}

export const NODE_LAYOUT = {
  hub: {
    pedestal: {
      haloRole: "hub-halo",
      haloSize: 40,
      haloOpacity: 0.68,
      haloOffsetY: 6.5,
      ringElevationY: TOPOLOGY_RING_ELEVATIONS.hub,
      stemOpacity: 0.44,
      socketScale: 1.65,
      socketOpacity: 0.64,
      outerSocketScaleFactor: 1.45,
      outerSocketOpacity: 0.36,
    } satisfies NodePedestalSpec,
    iconSize: 28,
    iconOffsetY: 8,
    labelOffsetY: -12.5,
    coHostedLabelHeightFull: 18.5,
    coHostedLabelHeightCompact: 17,
    dedicatedLabelHeightFull: 13.5,
    dedicatedLabelHeightCompact: 12.5,
    virtualLabelHeight: 11.5,
  },
  worker: {
    pedestal: {
      haloRole: "worker-halo",
      haloSize: 34,
      haloOpacity: 0.88,
      haloOffsetY: 6,
      ringElevationY: TOPOLOGY_RING_ELEVATIONS.worker,
      stemOpacity: 0.38,
      socketScale: 1.2,
      socketOpacity: 0.56,
    } satisfies NodePedestalSpec,
    iconRole: "worker-host",
    iconSize: 24,
    iconOffsetY: 7.5,
    captionRole: "worker-badge",
    badgeHeightCompact: 15.5,
    badgeHeightFull: 16.5,
    captionOffsetY: -10.5,
    captionRenderOrder: 8,
  },
  entry: {
    pedestal: {
      haloRole: "entry-halo",
      haloSize: 32,
      haloOpacity: 0.9,
      haloOffsetY: 5,
      ringElevationY: TOPOLOGY_RING_ELEVATIONS.entry,
      stemOpacity: 0.28,
      socketScale: 0.92,
      socketOpacity: 0.46,
    } satisfies NodePedestalSpec,
    iconRole: "entry-icon",
    iconSize: 25,
    iconOffsetY: 7,
    captionRole: "entry-label",
    labelHeight: 9.5,
    captionOffsetY: -10.5,
    captionRenderOrder: 7,
  },
} as const;

export interface OpacityTrackedMaterial {
  readonly material: THREE.Material & { opacity: number };
  baseOpacity: number;
}

export interface SharedPaletteHalos extends Record<
  TopologyHaloKey,
  THREE.Texture | null
> {
  readonly palette: TopologyThemePalette;
}

export interface PedestalMaterials {
  readonly haloMaterial: THREE.SpriteMaterial | null;
  readonly stemMaterial: THREE.LineBasicMaterial;
  readonly socketMaterial: THREE.MeshBasicMaterial;
  readonly outerSocketMaterial: THREE.MeshBasicMaterial | null;
}

export interface ThumbnailSpriteHandle {
  readonly iconSprite: THREE.Sprite;
  readonly iconMaterial: THREE.SpriteMaterial;
  readonly fallbackAsset: { readonly texture: THREE.Texture } | null;
  readonly spriteSize: number;
  unsubscribeLoad: (() => void) | null;
  appliedThumbnailUrl: string | null;
}

export type SatelliteTopologyNode = WorkerTopologyNode | EntryTopologyNode;
export type FallbackAsset<TNode> = SpriteTextureAsset<
  [TNode, TopologyThemePalette]
>;
export type CaptionAsset<TNode> = SpriteTextureAsset<
  [TNode, boolean, TopologyThemePalette]
>;

export interface NodeCaptionVisual {
  readonly iconOpacityEntry: OpacityTrackedMaterial;
  readonly captionAsset: { readonly aspect: number } | null;
  readonly captionSprite: THREE.Sprite | null;
}

export interface HubVisualHandle
  extends ThumbnailSpriteHandle, PedestalMaterials, NodeCaptionVisual {
  readonly captionAsset: ReturnType<typeof createHubLabelTexture>;
  readonly fallbackAsset: FallbackAsset<HubTopologyNode> | null;
  lastKey: string;
  lastFallbackKey: string;
}

export interface SatelliteVisualHandle<TNode extends SatelliteTopologyNode>
  extends ThumbnailSpriteHandle, PedestalMaterials, NodeCaptionVisual {
  readonly captionAsset: CaptionAsset<TNode> | null;
  readonly fallbackAsset: FallbackAsset<TNode> | null;
  lastKey: string;
  lastFallbackKey: string;
}

export type WorkerVisualHandle = SatelliteVisualHandle<WorkerTopologyNode>;
export type EntryVisualHandle = SatelliteVisualHandle<EntryTopologyNode>;

export interface SatelliteLayoutSpec {
  readonly pedestal: NodePedestalSpec;
  readonly iconRole: "worker-host" | "entry-icon";
  readonly iconSize: number;
  readonly iconOffsetY: number;
  readonly captionRole: "worker-badge" | "entry-label";
  readonly captionOffsetY: number;
  readonly captionRenderOrder: number;
}

export interface SatelliteNodeConfig<TNode extends SatelliteTopologyNode> {
  readonly layout: SatelliteLayoutSpec;
  readonly resolveCaptionHeight: (compact: boolean) => number;
  readonly createFallback: (
    node: TNode,
    palette: TopologyThemePalette,
    maxAnisotropy: number,
  ) => FallbackAsset<TNode> | null;
  readonly createCaption: (
    node: TNode,
    compact: boolean,
    palette: TopologyThemePalette,
    maxAnisotropy: number,
  ) => CaptionAsset<TNode> | null;
  readonly signature: (node: TNode, compact: boolean) => string;
  readonly fallbackSignature: (
    node: TNode,
    palette: TopologyThemePalette,
  ) => string;
  readonly resolveStyle: (
    node: TNode,
    palette: TopologyThemePalette,
  ) => SatelliteStyleDescriptor;
}

export const WORKER_CONFIG: SatelliteNodeConfig<WorkerTopologyNode> = {
  layout: NODE_LAYOUT.worker,
  resolveCaptionHeight: (compact) =>
    compact
      ? NODE_LAYOUT.worker.badgeHeightCompact
      : NODE_LAYOUT.worker.badgeHeightFull,
  createFallback: createFallbackWorkerHostTexture,
  createCaption: createWorkerBadgeTexture,
  signature: workerSignature,
  fallbackSignature: workerHostFallbackSignature,
  resolveStyle: resolveWorkerStyle,
};

export const ENTRY_CONFIG: SatelliteNodeConfig<EntryTopologyNode> = {
  layout: NODE_LAYOUT.entry,
  resolveCaptionHeight: () => NODE_LAYOUT.entry.labelHeight,
  createFallback: createFallbackDeviceIconTexture,
  createCaption: createDeviceLabelTexture,
  signature: entrySignature,
  fallbackSignature: entryFallbackSignature,
  resolveStyle: resolveEntryStyle,
};

export function applySpriteScale(
  sprite: THREE.Sprite,
  aspect: number,
  spriteSize: number,
) {
  const scaleX = aspect >= 1 ? spriteSize : spriteSize * aspect;
  const scaleY = aspect >= 1 ? spriteSize / aspect : spriteSize;
  sprite.scale.set(scaleX, scaleY, 1);
}

export function setSpriteTexture(
  material: THREE.SpriteMaterial,
  texture: THREE.Texture | null,
): boolean {
  if (material.map === texture) return false;
  material.map = texture;
  material.needsUpdate = true;
  return true;
}

export function hasPaletteHalos(halos: SharedPaletteHalos): boolean {
  return Boolean(
    halos.hub && halos.worker && halos.device && halos.camera && halos.offline,
  );
}

export function applyPedestalStyle(
  target: PedestalMaterials,
  style: HubStyleDescriptor,
  halos: SharedPaletteHalos,
) {
  target.stemMaterial.color.set(style.accentColor);
  target.socketMaterial.color.set(style.accentColor);
  target.outerSocketMaterial?.color.set(style.accentColor);
  if (!target.haloMaterial) return;
  const nextHaloTexture = halos[style.haloKey];
  const nextBlending =
    style.haloBlending === "additive"
      ? THREE.AdditiveBlending
      : THREE.NormalBlending;
  if (
    target.haloMaterial.map !== nextHaloTexture ||
    target.haloMaterial.blending !== nextBlending
  ) {
    target.haloMaterial.map = nextHaloTexture;
    target.haloMaterial.blending = nextBlending;
    target.haloMaterial.needsUpdate = true;
  }
}

export function applyNodeStyle(
  handle: PedestalMaterials & NodeCaptionVisual,
  style: HubStyleDescriptor,
  halos: SharedPaletteHalos,
  captionHeight: number,
): boolean {
  applyPedestalStyle(handle, style, halos);
  const baseOpacityChanged =
    handle.iconOpacityEntry.baseOpacity !== style.iconOpacity;
  handle.iconOpacityEntry.baseOpacity = style.iconOpacity;
  if (handle.captionSprite && handle.captionAsset) {
    handle.captionSprite.scale.set(
      captionHeight * handle.captionAsset.aspect,
      captionHeight,
      1,
    );
  }
  return baseOpacityChanged;
}

export function resolveHubLabelHeight(
  node: HubTopologyNode,
  compact: boolean,
): number {
  if (node.controlPlaneHost) {
    return compact
      ? NODE_LAYOUT.hub.coHostedLabelHeightCompact
      : NODE_LAYOUT.hub.coHostedLabelHeightFull;
  }
  if (node.laboratoryKind === "physical") {
    return compact
      ? NODE_LAYOUT.hub.dedicatedLabelHeightCompact
      : NODE_LAYOUT.hub.dedicatedLabelHeightFull;
  }
  return NODE_LAYOUT.hub.virtualLabelHeight;
}

export function applyTrackedListOpacity(
  nodeId: string,
  trackedList: readonly OpacityTrackedMaterial[],
  activeLineage: TopologyLineage | null,
) {
  const factor = resolveLineageOpacityFactor(nodeId, activeLineage);
  for (const item of trackedList) {
    item.material.opacity = item.baseOpacity * factor;
  }
}
