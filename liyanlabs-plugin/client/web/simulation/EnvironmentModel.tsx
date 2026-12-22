import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  AgXToneMapping,
  SRGBColorSpace,
  Vector3,
  type Texture,
  type ToneMapping,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../assets";
import {
  starterRoom,
  studio516Room,
  usesEmbeddedRoomLighting,
  type ResolvedEnvironment,
} from "../../shared/core/environmentAsset";
import { acquireGltfAsset } from "./gltfAssetPool";
import {
  applyRoomCutaway,
  bakeExrEnvironment,
  computeRoomCenter,
  resolveRoomCutawayGroups,
  restoreRoomCutaway,
  type ResolvedCutawayGroup,
} from "./roomEnvironment";
import { configureAssetShadows } from "./simulationAssetResources";
import {
  BenchContactShadows,
  Studio516Bench,
  StudioCyclorama,
  StudioEnvironment,
  StudioLighting,
  buildRoomContactShadowPlanes,
  enhanceGltfMaterials,
  resolveQualityBudget,
  type RenderQuality,
  type StudioPreset,
} from "./studio";

export interface EnvironmentModelProps {
  room: ResolvedEnvironment;
  dark?: boolean;
  preset?: StudioPreset;
  quality?: RenderQuality;
  contactBakeKey?: string | number;
}

type ExrEnvironmentStatus = "loading" | "ready" | "fallback";

interface SavedEnvironmentState {
  environment: Texture | null;
  environmentIntensity: number;
  toneMapping: ToneMapping;
  toneMappingExposure: number;
  outputColorSpace: WebGLRenderer["outputColorSpace"];
}

interface EventListeningControls {
  addEventListener: (event: string, listener: () => void) => void;
  removeEventListener: (event: string, listener: () => void) => void;
}

function isEventListeningControls(
  value: unknown,
): value is EventListeningControls {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as EventListeningControls).addEventListener === "function" &&
    typeof (value as EventListeningControls).removeEventListener === "function"
  );
}

function RoomCutawayController({
  groups,
  roomCenter,
}: {
  groups: readonly ResolvedCutawayGroup[];
  roomCenter: Vector3;
}) {
  const { camera, controls, invalidate } = useThree();
  const scratchViewDir = useRef(new Vector3());

  useEffect(() => {
    const syncCutaway = () => {
      if (!camera?.position) return;
      if (
        applyRoomCutaway(
          groups,
          camera.position,
          roomCenter,
          scratchViewDir.current,
        )
      ) {
        invalidate();
      }
    };
    syncCutaway();
    if (isEventListeningControls(controls)) {
      controls.addEventListener("change", syncCutaway);
    }
    return () => {
      if (isEventListeningControls(controls)) {
        controls.removeEventListener("change", syncCutaway);
      }
      restoreRoomCutaway(groups);
    };
  }, [camera, controls, groups, invalidate, roomCenter]);

  useFrame(() => {
    if (!camera?.position) return;
    if (
      applyRoomCutaway(
        groups,
        camera.position,
        roomCenter,
        scratchViewDir.current,
      )
    ) {
      invalidate();
    }
  });

  return null;
}

export function EnvironmentModel({
  room,
  dark = false,
  preset = "cycles",
  quality = "high",
  contactBakeKey = "",
}: EnvironmentModelProps) {
  const { scene, gl, invalidate } = useThree();
  const [model, setModel] = useState<GLTF>();
  const [error, setError] = useState<Error>();

  const isStudio516 = room.ref === studio516Room.ref;
  const hasEmbeddedExr =
    !isStudio516 &&
    Number.isInteger(room.layout.environmentBufferView) &&
    room.layout.environmentBufferView >= 0;

  const [exrState, setExrState] = useState<{
    ref: string;
    status: ExrEnvironmentStatus;
  }>(() => ({
    ref: room.ref,
    status: hasEmbeddedExr ? "loading" : "fallback",
  }));

  const maxAnisotropy = useMemo(() => {
    const budgetAnisotropy = resolveQualityBudget(quality).maxAnisotropy;
    const hardwareCap = gl.capabilities?.getMaxAnisotropy?.() ?? 4;
    return Math.max(1, Math.min(budgetAnisotropy, hardwareCap));
  }, [gl, quality]);
  const maxAnisotropyRef = useRef(maxAnisotropy);

  useEffect(() => {
    maxAnisotropyRef.current = maxAnisotropy;
  }, [maxAnisotropy]);

  const contactPlanes = useMemo(
    () => buildRoomContactShadowPlanes(room.layout),
    [room.layout],
  );
  const roomCenter = useMemo(
    () => computeRoomCenter(room.layout),
    [room.layout],
  );
  const resolvedCutawayGroups = useMemo(
    () =>
      model && room.layout.cutawayGroups?.length
        ? resolveRoomCutawayGroups(model.scene, room.layout.cutawayGroups)
        : [],
    [model, room.layout.cutawayGroups],
  );

  useEffect(() => {
    setModel(undefined);
    setExrState({
      ref: room.ref,
      status: hasEmbeddedExr ? "loading" : "fallback",
    });
    setError(undefined);
    if (isStudio516) {
      return undefined;
    }
    let live = true;
    let pmremTarget: WebGLRenderTarget | null = null;
    let exrBytes: ArrayBuffer | null = null;
    let previousState: SavedEnvironmentState | null = null;

    const restoreEnvironment = () => {
      if (
        pmremTarget &&
        scene.environment === pmremTarget.texture &&
        previousState
      ) {
        scene.environment = previousState.environment;
        scene.environmentIntensity = previousState.environmentIntensity;
        gl.toneMapping = previousState.toneMapping;
        gl.toneMappingExposure = previousState.toneMappingExposure;
        gl.outputColorSpace = previousState.outputColorSpace;
      }
    };

    const handleContextRestored = () => {
      if (
        !live ||
        !pmremTarget ||
        !exrBytes ||
        scene.environment !== pmremTarget.texture
      ) {
        return;
      }
      try {
        const replacement = bakeExrEnvironment(gl, exrBytes);
        scene.environment = replacement.texture;
        scene.environmentIntensity = 1;
        gl.toneMapping = AgXToneMapping;
        gl.toneMappingExposure = 2 ** room.layout.exposureStops;
        gl.outputColorSpace = SRGBColorSpace;
        pmremTarget.dispose();
        pmremTarget = replacement;
        invalidate();
      } catch {
        restoreEnvironment();
        pmremTarget?.dispose();
        pmremTarget = null;
        setExrState({ ref: room.ref, status: "fallback" });
        invalidate();
      }
    };

    const release = acquireGltfAsset({
      key: `room:${room.ref}`,
      digest: room.digest,
      manifest:
        room.ref === starterRoom.ref
          ? undefined
          : (room.manifestDigest ?? room.ref.split("@")[1]),
      url:
        room.ref === starterRoom.ref
          ? (signal) => assetUrl(starterRoom.url!, signal)
          : undefined,
      prepare(asset) {
        enhanceGltfMaterials(asset.scene, maxAnisotropyRef.current);
        configureAssetShadows(asset.scene);
      },
      ready(asset) {
        if (!hasEmbeddedExr) {
          if (!live) return;
          setExrState({ ref: room.ref, status: "fallback" });
          setModel(asset);
          invalidate();
          return;
        }
        void asset.parser
          .getDependency("bufferView", room.layout.environmentBufferView)
          .then((bytes: ArrayBuffer) => {
            if (!live) return;
            previousState = {
              environment: scene.environment,
              environmentIntensity: scene.environmentIntensity,
              toneMapping: gl.toneMapping,
              toneMappingExposure: gl.toneMappingExposure,
              outputColorSpace: gl.outputColorSpace,
            };
            const nextTarget = bakeExrEnvironment(gl, bytes);
            if (!live) {
              nextTarget.dispose();
              return;
            }
            pmremTarget = nextTarget;
            exrBytes = bytes;
            scene.environment = nextTarget.texture;
            scene.environmentIntensity = 1;
            gl.toneMapping = AgXToneMapping;
            gl.toneMappingExposure = 2 ** room.layout.exposureStops;
            gl.outputColorSpace = SRGBColorSpace;
            gl.domElement?.addEventListener?.(
              "webglcontextrestored",
              handleContextRestored,
            );
            setExrState({ ref: room.ref, status: "ready" });
            setModel(asset);
            invalidate();
          })
          .catch(() => {
            if (!live) return;
            setExrState({ ref: room.ref, status: "fallback" });
            setModel(asset);
            invalidate();
          });
      },
      failed() {
        if (live) setError(new Error("Environment model unavailable"));
      },
    });
    return () => {
      live = false;
      gl.domElement?.removeEventListener?.(
        "webglcontextrestored",
        handleContextRestored,
      );
      restoreEnvironment();
      pmremTarget?.dispose();
      pmremTarget = null;
      exrBytes = null;
      release();
    };
  }, [
    isStudio516,
    hasEmbeddedExr,
    room.ref,
    room.digest,
    room.layout.environmentBufferView,
    room.layout.exposureStops,
    scene,
    gl,
    invalidate,
  ]);

  if (error) throw error;

  const activeExrStatus: ExrEnvironmentStatus =
    exrState.ref === room.ref
      ? exrState.status
      : hasEmbeddedExr
        ? "loading"
        : "fallback";
  const shouldMountStudioEnvironment =
    !hasEmbeddedExr || activeExrStatus === "fallback";
  const shouldMountStudioLighting =
    !usesEmbeddedRoomLighting(room.layout) ||
    !hasEmbeddedExr ||
    activeExrStatus === "fallback";

  const resolvedBakeKey = `${contactBakeKey}:${
    isStudio516 ? "studio516" : model ? "room-ready" : "room-loading"
  }`;

  return (
    <>
      {shouldMountStudioEnvironment && (
        <StudioEnvironment preset={preset} dark={dark} quality={quality} />
      )}
      {isStudio516 && (
        <StudioCyclorama
          preset={preset}
          dark={dark}
          floorY={room.layout.floorY}
          roomBounds={room.layout.bounds}
        />
      )}
      {shouldMountStudioLighting && (
        <StudioLighting
          roomBounds={room.layout.bounds}
          preset={preset}
          dark={dark}
          quality={quality}
        />
      )}
      <BenchContactShadows
        bakeKey={resolvedBakeKey}
        planes={contactPlanes}
        quality={quality}
        dark={dark}
      />
      {resolvedCutawayGroups.length > 0 && (
        <RoomCutawayController
          groups={resolvedCutawayGroups}
          roomCenter={roomCenter}
        />
      )}
      {isStudio516 ? (
        <Studio516Bench maxAnisotropy={maxAnisotropy} />
      ) : model ? (
        <primitive object={model.scene} dispose={null} />
      ) : null}
    </>
  );
}
