import type { QueryClient } from "@tanstack/react-query";
import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  OsdlDevice,
  SavedLaboratoryConnection,
} from "../shared/contract";
import {
  defaultRoom,
  parseOciAssetReference,
  resolveBuiltinRoom,
  resolveRoomCameraPreset,
  selectPrimaryBench,
  starterRoom,
  studio516Room,
  usesEmbeddedRoomLighting,
  type ResolvedEnvironment,
  type RoomLayout,
} from "../shared/core/environmentAsset";
import { resolveHardwareModelId } from "../shared/core/liveLabModels";
import {
  buildLiveLabTwinEntities,
  type LiveTwinPoseOverrides,
} from "../shared/core/liveLabPlacement";
import type { SceneInstrument } from "../shared/core/sceneEdits";
import { projectSavedSimulationScene } from "../shared/core/simulationSceneDisplay";
import {
  fetchGuardedSimulationEnvironment,
  simulationEnvironmentQueryKey,
  type SimulationEnvironmentInspection,
} from "../shared/hooks/simulationMutationReconcile";
import { roomAssetQueryKey } from "../shared/hooks/useRoomAsset";
import { callOpenSDLTool } from "../shared/core/opensdlClient";
import type { OpenSDLContext } from "../shared/runtime";
import { assetUrl } from "./assets";
import { fetchVerifiedDeviceModelGltf } from "./deviceModelThumbnails";
import { configureGltfLoader } from "./simulation/gltfAssetPool";
import { fetchVerifiedScenePreview } from "./simulation/gltfBinary";
import { loadHardwareModelAsset } from "./simulation/hardwareModelAssets";
import { applyLaboratoryPreviewMaterials } from "./simulation/laboratoryPreviewMaterials";
import {
  applyRoomCutaway,
  bakeExrEnvironment,
  computeRoomCenter,
  resolveRoomCutawayGroups,
} from "./simulation/roomEnvironment";
import {
  configureAssetShadows,
  disposeAsset,
} from "./simulation/simulationAssetResources";
import { computeFittedPerspectiveDistance } from "./simulation/simulationGeometry";
import {
  bakeRoomContactShadows,
  buildStudio516BenchGroup,
  buildStudioCycloramaGroup,
  computeBoundsFromRoom,
  computeShadowFrustum,
  createStudioMaterialSet,
  enhanceGltfMaterials,
  resolveQualityBudget,
  resolveStudioPresetConfig,
  type StudioPresetConfig,
} from "./simulation/studio";

export const POSTER_WIDTH = 1920;
export const POSTER_HEIGHT = 1080;
const POSTER_ASPECT = POSTER_WIDTH / POSTER_HEIGHT;
const POSTER_FOV_DEG = 34;
const MAX_POSTER_INSTRUMENTS = 24;
const HERO_CAMERA_DIRECTION = new THREE.Vector3(0.56, 0.42, 1.35).normalize();

interface LoadedSceneResource {
  readonly object: THREE.Object3D;
  readonly asset?: GLTF;
  readonly dispose: () => void;
}

interface PlacedPosterEntity {
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly resource: LoadedSceneResource;
}

export interface HeroPosterCameraPose {
  readonly position: THREE.Vector3;
  readonly target: THREE.Vector3;
  readonly fov: number;
  readonly near: number;
  readonly far: number;
}

export function resolvePosterLiveDevices<
  TDevice extends Pick<OsdlDevice, "device_id" | "device_type">,
>(
  connection: Pick<SavedLaboratoryConnection, "has_physical">,
  liveDevices?: readonly TDevice[],
): readonly TDevice[] | undefined {
  return connection.has_physical && liveDevices && liveDevices.length > 0
    ? liveDevices
    : undefined;
}

export function computeHeroPosterCameraPose(
  positions: readonly (readonly [number, number, number])[],
  layout: RoomLayout,
  aspect = POSTER_ASPECT,
): HeroPosterCameraPose {
  const overviewPreset = resolveRoomCameraPreset(
    layout,
    "overview",
    POSTER_FOV_DEG,
  );
  if (overviewPreset) {
    const position = new THREE.Vector3(...overviewPreset.position);
    const target = new THREE.Vector3(...overviewPreset.target);
    const distance = Math.max(0.1, position.distanceTo(target));
    const near = Math.max(0.05, distance / 200);
    const far = distance * 8 + 60;
    return { position, target, fov: overviewPreset.fov, near, far };
  }
  let bounds: THREE.Box3;
  if (layout.benches.length > 0) {
    const bench = selectPrimaryBench(layout);
    const halfWidth = bench.size[0] * 0.5;
    const halfDepth = bench.size[1] * 0.5;
    bounds = new THREE.Box3(
      new THREE.Vector3(
        bench.center[0] - halfWidth,
        layout.floorY,
        bench.center[2] - halfDepth,
      ),
      new THREE.Vector3(
        bench.center[0] + halfWidth,
        bench.surfaceY + 0.92,
        bench.center[2] + halfDepth,
      ),
    );
  } else {
    bounds = new THREE.Box3(
      new THREE.Vector3(...layout.bounds.min),
      new THREE.Vector3(...layout.bounds.max),
    );
  }
  for (const [posX, posY, posZ] of positions) {
    bounds.expandByPoint(new THREE.Vector3(posX - 0.3, posY, posZ - 0.3));
    bounds.expandByPoint(
      new THREE.Vector3(posX + 0.3, posY + 0.72, posZ + 0.3),
    );
  }

  const target = bounds.getCenter(new THREE.Vector3());
  const direction = HERO_CAMERA_DIRECTION;
  const { distance, right, up, tanX, tanY } = computeFittedPerspectiveDistance(
    bounds,
    target,
    direction,
    POSTER_FOV_DEG,
    aspect,
    1.06,
    1.4,
  );
  const fittedDistance = distance * 0.9;
  const visibleHalfHeight = fittedDistance * tanY;
  const visibleHalfWidth = fittedDistance * tanX;
  const framedTarget = target
    .clone()
    .addScaledVector(up, -visibleHalfHeight * 0.28)
    .addScaledVector(right, -visibleHalfWidth * 0.04);
  const position = framedTarget
    .clone()
    .addScaledVector(direction, fittedDistance);
  const near = Math.max(0.05, fittedDistance / 200);
  const far = fittedDistance * 8 + 60;
  return { position, target: framedTarget, fov: POSTER_FOV_DEG, near, far };
}

async function parseGltfBuffer(buffer: ArrayBuffer): Promise<GLTF> {
  const loader = configureGltfLoader(new GLTFLoader());
  return await loader.parseAsync(buffer, "");
}

function buildStudio516Resource(maxAnisotropy: number): LoadedSceneResource {
  const materials = createStudioMaterialSet({ maxAnisotropy });
  const bench = buildStudio516BenchGroup(materials);
  return {
    object: bench,
    dispose: () => {
      bench.dispose();
      materials.dispose();
    },
  };
}

interface SimulationRoomWireResponse {
  room_ref: string;
  manifest_digest: string;
  preview_digest: string;
  layout: RoomLayout;
}

async function fetchPosterEnvironment(
  context: OpenSDLContext,
  queryClient: QueryClient,
  isActiveConnected: boolean,
  activeSceneId: string | null,
  expectedSceneRevision: number | undefined,
  signal: AbortSignal,
): Promise<SimulationEnvironmentInspection | null> {
  if (!isActiveConnected) {
    return null;
  }
  const queryKey = simulationEnvironmentQueryKey(
    context.identity,
    activeSceneId,
  );
  const cached =
    queryClient.getQueryData<SimulationEnvironmentInspection | null>(queryKey);
  const needsRevisionRefresh =
    expectedSceneRevision !== undefined &&
    (!cached || cached.scene.revision < expectedSceneRevision);
  try {
    const inspection =
      await queryClient.fetchQuery<SimulationEnvironmentInspection | null>({
        queryKey,
        queryFn: ({ signal: querySignal }) =>
          fetchGuardedSimulationEnvironment(
            context,
            queryClient,
            activeSceneId,
            querySignal,
          ),
        staleTime: needsRevisionRefresh ? 0 : Infinity,
        retry: false,
      });
    if (signal.aborted) return null;
    return inspection;
  } catch {
    return null;
  }
}

async function resolvePosterRoom(
  context: OpenSDLContext,
  queryClient: QueryClient,
  roomRef: string,
  savedRoomLayout: RoomLayout | null | undefined,
  previews: Record<string, string> | undefined,
  signal: AbortSignal,
): Promise<ResolvedEnvironment> {
  const builtin = resolveBuiltinRoom(roomRef);
  if (builtin) return builtin;
  if (savedRoomLayout) {
    const atIndex = roomRef.lastIndexOf("@");
    const manifestDigest = atIndex >= 0 ? roomRef.slice(atIndex + 1) : "";
    const previewDigest =
      (manifestDigest ? previews?.[manifestDigest] : undefined) ??
      previews?.[roomRef];
    return {
      ref: roomRef,
      manifestDigest: manifestDigest || undefined,
      digest: previewDigest ?? "",
      layout: savedRoomLayout,
    };
  }
  const queryKey = roomAssetQueryKey(context.identity, roomRef);
  const cached = queryClient.getQueryData<ResolvedEnvironment>(queryKey);
  if (cached) return cached;
  try {
    const raw = await callOpenSDLTool<SimulationRoomWireResponse>(
      context,
      "simulation.room",
      { room: roomRef },
      { signal },
    );
    if (raw?.layout) {
      const resolved: ResolvedEnvironment = {
        ref: raw.room_ref || roomRef,
        manifestDigest: raw.manifest_digest || undefined,
        digest: raw.preview_digest || "",
        layout: raw.layout,
      };
      queryClient.setQueryData(queryKey, resolved);
      return resolved;
    }
  } catch {
    return studio516Room;
  }
  return studio516Room;
}

async function loadRoomObject(
  room: ResolvedEnvironment,
  maxAnisotropy: number,
  signal: AbortSignal,
): Promise<LoadedSceneResource> {
  if (room.ref === studio516Room.ref) {
    return buildStudio516Resource(maxAnisotropy);
  }
  try {
    let buffer: ArrayBuffer;
    if (room.ref === starterRoom.ref && starterRoom.url) {
      const url = await assetUrl(starterRoom.url, signal);
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("Starter room fetch failed");
      buffer = await response.arrayBuffer();
    } else {
      const manifest = room.manifestDigest ?? room.ref.split("@")[1];
      if (!manifest || !room.digest) throw new Error("Missing room preview");
      buffer = await fetchVerifiedScenePreview(manifest, room.digest, signal);
    }
    const asset = await parseGltfBuffer(buffer);
    enhanceGltfMaterials(asset.scene, maxAnisotropy);
    configureAssetShadows(asset.scene);
    return {
      object: asset.scene,
      asset,
      dispose: () => disposeAsset(...asset.scenes),
    };
  } catch {
    return buildStudio516Resource(maxAnisotropy);
  }
}

async function loadInstrumentObject(
  instrument: SceneInstrument,
  deviceHint: string,
  previews: Record<string, string> | undefined,
  maxAnisotropy: number,
  signal: AbortSignal,
): Promise<LoadedSceneResource> {
  const parsed = parseOciAssetReference(instrument.asset);
  const atIndex = instrument.asset.lastIndexOf("@");
  const manifestIdentity =
    atIndex >= 0 ? instrument.asset.slice(atIndex + 1) : "";
  const previewDigest =
    (manifestIdentity ? previews?.[manifestIdentity] : undefined) ??
    previews?.[instrument.asset];
  let buffer: ArrayBuffer | null = null;
  if (parsed && (previewDigest || parsed.digest)) {
    try {
      buffer = await fetchVerifiedDeviceModelGltf(
        {
          namespace: parsed.namespace,
          name: parsed.name,
          version: parsed.version || instrument.version || "1.0.0",
          format: "usd",
          registry: parsed.registry,
          manifestDigest: parsed.digest,
          previewDigest,
        },
        signal,
      );
    } catch {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
  } else if (manifestIdentity && previewDigest) {
    try {
      buffer = await fetchVerifiedScenePreview(
        manifestIdentity,
        previewDigest,
        signal,
      );
    } catch {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
  }
  if (buffer && !signal.aborted) {
    try {
      const asset = await parseGltfBuffer(buffer);
      applyLaboratoryPreviewMaterials(
        asset.scene,
        instrument.asset,
        asset.parser.json.materials?.length ?? 0,
      );
      enhanceGltfMaterials(asset.scene, maxAnisotropy);
      configureAssetShadows(asset.scene);
      return {
        object: asset.scene,
        dispose: () => disposeAsset(...asset.scenes),
      };
    } catch {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
  }
  const modelId = resolveHardwareModelId(
    deviceHint,
    parsed?.name ?? instrument.asset,
  );
  return loadHardwareModelAsset(modelId, signal);
}

function attachStudioLights(
  scene: THREE.Scene,
  room: ResolvedEnvironment,
  config: StudioPresetConfig,
  shadowMapSize: number,
): () => void {
  const bounds = computeBoundsFromRoom({ bounds: room.layout.bounds });
  const frustum = computeShadowFrustum(
    bounds,
    config.lighting.key.direction,
    config.lighting.fill.direction,
    config.lighting.rim.direction,
    0.45,
  );
  const target = new THREE.Object3D();
  target.position.set(frustum.target[0], frustum.target[1], frustum.target[2]);
  target.updateMatrixWorld();
  scene.add(target);

  const keyLight = new THREE.DirectionalLight(
    config.lighting.key.color,
    config.lighting.key.intensity,
  );
  keyLight.position.set(
    frustum.keyPosition[0],
    frustum.keyPosition[1],
    frustum.keyPosition[2],
  );
  keyLight.target = target;
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  keyLight.shadow.camera.left = frustum.left;
  keyLight.shadow.camera.right = frustum.right;
  keyLight.shadow.camera.top = frustum.top;
  keyLight.shadow.camera.bottom = frustum.bottom;
  keyLight.shadow.camera.near = frustum.near;
  keyLight.shadow.camera.far = frustum.far;
  keyLight.shadow.bias = config.lighting.shadowBias;
  keyLight.shadow.normalBias = config.lighting.shadowNormalBias;
  keyLight.shadow.radius = config.lighting.shadowRadius;

  const fillLight = new THREE.DirectionalLight(
    config.lighting.fill.color,
    config.lighting.fill.intensity,
  );
  fillLight.position.set(
    frustum.fillPosition[0],
    frustum.fillPosition[1],
    frustum.fillPosition[2],
  );
  fillLight.target = target;

  const rimLight = new THREE.DirectionalLight(
    config.lighting.rim.color,
    config.lighting.rim.intensity,
  );
  rimLight.position.set(
    frustum.rimPosition[0],
    frustum.rimPosition[1],
    frustum.rimPosition[2],
  );
  rimLight.target = target;

  const hemisphere = new THREE.HemisphereLight(
    config.lighting.hemisphere.skyColor,
    config.lighting.hemisphere.groundColor,
    config.lighting.hemisphere.intensity,
  );

  scene.add(keyLight, fillLight, rimLight, hemisphere);
  return () => {
    keyLight.dispose();
    fillLight.dispose();
    rimLight.dispose();
    hemisphere.dispose();
  };
}

export async function renderLaboratoryPosterSnapshot({
  renderer,
  getEnvTarget,
  context,
  queryClient,
  connection,
  isActiveConnected = false,
  activeSceneId = null,
  expectedSceneRevision,
  dark,
  liveDevices,
  twinOverrides,
  signal,
}: {
  readonly renderer: THREE.WebGLRenderer;
  readonly getEnvTarget: (
    config: StudioPresetConfig,
  ) => THREE.WebGLRenderTarget;
  readonly context: OpenSDLContext;
  readonly queryClient: QueryClient;
  readonly connection: SavedLaboratoryConnection;
  readonly isActiveConnected?: boolean;
  readonly activeSceneId?: string | null;
  readonly expectedSceneRevision?: number;
  readonly dark: boolean;
  readonly liveDevices?: readonly OsdlDevice[];
  readonly twinOverrides?: LiveTwinPoseOverrides;
  readonly signal: AbortSignal;
}): Promise<string | null> {
  const effectiveLiveDevices = resolvePosterLiveDevices(
    connection,
    liveDevices,
  );
  const useLiveTwins = Boolean(effectiveLiveDevices);
  const inspection = useLiveTwins
    ? null
    : await fetchPosterEnvironment(
        context,
        queryClient,
        isActiveConnected,
        activeSceneId,
        expectedSceneRevision,
        signal,
      );
  if (signal.aborted) return null;

  const roomRef = inspection?.scene.room?.trim() || defaultRoom.ref;
  const room = await resolvePosterRoom(
    context,
    queryClient,
    roomRef,
    inspection?.roomLayout,
    inspection?.previews,
    signal,
  );
  if (signal.aborted) return null;

  const qualityBudget = resolveQualityBudget("high");
  const maxAnisotropy = Math.max(
    1,
    Math.min(
      16,
      renderer.capabilities?.getMaxAnisotropy?.() ??
        qualityBudget.maxAnisotropy,
    ),
  );

  const disposers: Array<() => void> = [];
  const trackResource = async (
    promise: Promise<LoadedSceneResource>,
  ): Promise<LoadedSceneResource> => {
    const resource = await promise;
    disposers.push(resource.dispose);
    return resource;
  };

  const entityPromises = effectiveLiveDevices
    ? buildLiveLabTwinEntities(effectiveLiveDevices, room.layout, twinOverrides)
        .slice(0, MAX_POSTER_INSTRUMENTS)
        .map(
          async (twin): Promise<PlacedPosterEntity> => ({
            position: twin.position,
            rotation: twin.rotation,
            resource: await trackResource(
              loadHardwareModelAsset(
                twin.hardwareModelId,
                signal,
                twin.telemetry,
              ),
            ),
          }),
        )
    : (() => {
        const allInstruments = inspection?.scene.instruments ?? [];
        const projectedById = new Map(
          projectSavedSimulationScene(allInstruments, inspection?.previews).map(
            (entity) => [entity.id, entity],
          ),
        );
        return allInstruments
          .slice(0, MAX_POSTER_INSTRUMENTS)
          .map(async (instrument): Promise<PlacedPosterEntity> => {
            const resolvedPose = projectedById.get(instrument.id);
            return {
              position: resolvedPose?.position ?? instrument.position,
              rotation: resolvedPose?.rotation ?? instrument.rotation,
              resource: await trackResource(
                loadInstrumentObject(
                  instrument,
                  resolvedPose?.kind ?? instrument.id,
                  inspection?.previews,
                  maxAnisotropy,
                  signal,
                ),
              ),
            };
          });
      })();

  const previousToneMapping = renderer.toneMapping;
  const previousToneMappingExposure = renderer.toneMappingExposure;
  const previousOutputColorSpace = renderer.outputColorSpace;
  try {
    const [roomSettled, entitySettled] = await Promise.all([
      trackResource(loadRoomObject(room, maxAnisotropy, signal)).then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const }),
      ),
      Promise.allSettled(entityPromises),
    ]);
    if (signal.aborted || !roomSettled.ok) return null;
    const roomResource = roomSettled.value;
    const loadedEntities: PlacedPosterEntity[] = [];
    for (const outcome of entitySettled) {
      if (outcome.status === "fulfilled") {
        loadedEntities.push(outcome.value);
      }
    }
    const scene = new THREE.Scene();
    const config = resolveStudioPresetConfig("cycles", dark);
    let usedEmbeddedExr = false;
    const hasEmbeddedExr =
      room.ref !== studio516Room.ref &&
      Boolean(roomResource.asset) &&
      Number.isInteger(room.layout.environmentBufferView) &&
      room.layout.environmentBufferView >= 0;
    if (hasEmbeddedExr) {
      try {
        const exrBytes = (await roomResource.asset!.parser.getDependency(
          "bufferView",
          room.layout.environmentBufferView,
        )) as ArrayBuffer;
        const exrTarget = bakeExrEnvironment(renderer, exrBytes);
        disposers.push(() => exrTarget.dispose());
        scene.environment = exrTarget.texture;
        scene.environmentIntensity = 1;
        usedEmbeddedExr = true;
      } catch {
        usedEmbeddedExr = false;
      }
    }
    if (!usedEmbeddedExr) {
      const envTarget = getEnvTarget(config);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = config.toneMapping.environmentIntensity;
    }
    scene.background = new THREE.Color(config.backdrop.horizon);

    if (room.layout.topology !== "enclosed") {
      const cyclorama = buildStudioCycloramaGroup({
        backdrop: config.backdrop,
        roomBounds: room.layout.bounds,
        floorY: room.layout.floorY,
        radius: 24,
      });
      disposers.push(cyclorama.dispose);
      scene.add(cyclorama.group);
    }

    scene.add(roomResource.object);
    if (!(usesEmbeddedRoomLighting(room.layout) && usedEmbeddedExr)) {
      disposers.push(
        attachStudioLights(scene, room, config, qualityBudget.shadowMapSize),
      );
    }

    for (const { position, rotation, resource } of loadedEntities) {
      const holder = new THREE.Group();
      holder.position.set(position[0], position[1], position[2]);
      holder.rotation.set(rotation[0], rotation[1], rotation[2]);
      holder.add(resource.object);
      scene.add(holder);
    }

    const pose = computeHeroPosterCameraPose(
      loadedEntities.map((entry) => entry.position),
      room.layout,
      POSTER_ASPECT,
    );
    if (room.layout.cutawayGroups?.length) {
      const cutawayGroups = resolveRoomCutawayGroups(
        roomResource.object,
        room.layout.cutawayGroups,
      );
      applyRoomCutaway(
        cutawayGroups,
        pose.position,
        computeRoomCenter(room.layout),
      );
    }

    disposers.push(
      bakeRoomContactShadows({
        renderer,
        scene,
        layout: room.layout,
        dark,
        quality: "high",
      }),
    );

    const camera = new THREE.PerspectiveCamera(
      pose.fov,
      POSTER_ASPECT,
      pose.near,
      pose.far,
    );
    camera.position.copy(pose.position);
    camera.lookAt(pose.target);
    camera.updateProjectionMatrix();

    if (usedEmbeddedExr) {
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.toneMappingExposure = 2 ** room.layout.exposureStops;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    } else {
      renderer.toneMappingExposure = config.toneMapping.exposure;
    }
    renderer.render(scene, camera);

    const canvas = renderer.domElement;
    const webp = canvas.toDataURL("image/webp", 0.95);
    if (webp.startsWith("data:image/webp")) {
      return webp;
    }
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    renderer.toneMapping = previousToneMapping;
    renderer.toneMappingExposure = previousToneMappingExposure;
    renderer.outputColorSpace = previousOutputColorSpace;
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        continue;
      }
    }
  }
}
