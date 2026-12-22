import { instrumentName } from "../../shared/core/simulationSceneDisplay";
import type { ModelAction } from "@opensdl/instrument-model";
import { assertWorkstationRenderable } from "../../shared/core/simulationWorkstation";
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { AgXToneMapping } from "three";
import { useTranslation } from "react-i18next";
import { Button } from "@liyanlabs/plugin-ui";
import { useSurfaceVisible } from "../../shared/core/viewActive";
import type { SimulationSceneEntity } from "../../shared/core/simulationSceneDisplay";
import type { SimulationSceneError } from "../../shared/core/simulationSceneBridge";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import {
  isSimulationItemSelected,
  type SimulationEntitySource,
} from "../../shared/core/simulationSelection";

import { EnvironmentModel } from "./EnvironmentModel";
import { LaboratoryContactShadows } from "./LaboratoryContactShadows";
import {
  SimulationCamera,
  type SimulationCameraView,
} from "./SimulationCamera";
import { SimulationAsset } from "./SimulationAsset";
import { HardwareTwinAsset } from "./HardwareTwinAsset";
import { SceneOverlay } from "./SceneLabel";
export type { SimulationCameraView } from "./SimulationCamera";

import { HubPlacementPreview } from "./HubPlacementPreview";
import { InstrumentPlacement } from "./InstrumentPlacement";
import {
  defaultRoom,
  type ResolvedEnvironment,
} from "../../shared/core/environmentAsset";
import {
  CONTACT_SHADOW_EXCLUDED_USER_DATA,
  resolveStudioPresetConfig,
  type RenderQuality,
  type StudioPreset,
} from "./studio";

const EMPTY_LIVE_TWINS: readonly LiveTwinSceneEntity[] = [];

export interface SimulationSceneProps {
  room?: ResolvedEnvironment;
  catalogGesture?:
    | import("./HubPlacementPreview").CatalogGesture
    | import("./touchPlacement").TouchPlacement
    | null;
  placement?: {
    revision: number;
    onMove: (
      id: string,
      position: [number, number, number],
      revision: number,
    ) => void;
  };
  entities: SimulationSceneEntity[];
  onError?: (code: SimulationSceneError) => void;
  selectedId: string | null;
  selectedSource?: SimulationEntitySource | null;
  onSelect: (id: string, source?: SimulationEntitySource) => void;
  onModelAction?: (id: string, command: ModelAction) => void;
  available: boolean;
  view: SimulationCameraView;
  viewRevision: number;
  showGrid: boolean;
  dark: boolean;
  reducedMotion: boolean;
  studioPreset?: StudioPreset;
  renderQuality?: RenderQuality;
  showCameraFrustums?: boolean;
  liveTwins?: readonly LiveTwinSceneEntity[];
  onMoveLiveTwin?: (id: string, position: [number, number, number]) => void;
}

class SceneBoundary extends Component<
  { children: ReactNode; fallback: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError?.();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function ContextMonitor({
  onLost,
  onRestore,
}: {
  onLost: () => void;
  onRestore: () => void;
}) {
  const { gl } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const lost = (event: Event) => {
      event.preventDefault();
      onLost();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", onRestore);
    return () => {
      canvas.removeEventListener("webglcontextrestored", onRestore);
      canvas.removeEventListener("webglcontextlost", lost);
    };
  }, [gl, onLost, onRestore]);
  return null;
}

function VisibilityInvalidator({ visible }: { readonly visible: boolean }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (visible) {
      invalidate();
    }
  }, [visible, invalidate]);
  return null;
}

function SceneLayout({
  entities,
  liveTwins,
  children,
}: {
  entities: SimulationSceneEntity[];
  liveTwins: readonly LiveTwinSceneEntity[];
  children: ReactNode;
}) {
  for (const entity of entities) assertWorkstationRenderable(entity.position);
  for (const twin of liveTwins) assertWorkstationRenderable(twin.position);
  return children;
}

function roundCoordinateMillimeters(value: number): number {
  return Math.round(value * 1000);
}

export function SimulationScene(props: SimulationSceneProps) {
  const {
    entities,
    onError,
    selectedId,
    selectedSource = null,
    onSelect,
    onModelAction,
    available,
    view,
    viewRevision,
    showGrid,
    dark,
    reducedMotion,
    studioPreset = "cycles",
    renderQuality = "balanced",
    showCameraFrustums = false,
    liveTwins = EMPTY_LIVE_TWINS,
    onMoveLiveTwin,
  } = props;
  const room = props.room ?? defaultRoom;
  const { t } = useTranslation();
  const surfaceVisible = useSurfaceVisible();
  const [revision, setRevision] = useState(0);
  const [contextState, setContextState] = useState<"ready" | "lost" | "failed">(
    "ready",
  );
  const [overlap, setOverlap] = useState(false);
  const [assetLoadRevision, setAssetLoadRevision] = useState(0);
  const lost = contextState !== "ready";
  const [supported, setSupported] = useState<boolean | null>(null);

  const handleAssetLoaded = useCallback(() => {
    setAssetLoadRevision((current) => current + 1);
  }, []);

  const studioConfig = useMemo(
    () => resolveStudioPresetConfig(studioPreset, dark),
    [studioPreset, dark],
  );

  const contactBakeKey = useMemo(() => {
    const segments: string[] = [room.ref, String(assetLoadRevision)];
    for (const entity of entities) {
      segments.push(
        `s:${entity.id}:${roundCoordinateMillimeters(entity.position[0])},${roundCoordinateMillimeters(entity.position[1])},${roundCoordinateMillimeters(entity.position[2])}:${roundCoordinateMillimeters(entity.rotation[0])},${roundCoordinateMillimeters(entity.rotation[1])},${roundCoordinateMillimeters(entity.rotation[2])}:${entity.asset?.digest ?? ""}`,
      );
    }
    for (const twin of liveTwins) {
      segments.push(
        `t:${twin.id}:${twin.hardwareModelId}:${roundCoordinateMillimeters(twin.position[0])},${roundCoordinateMillimeters(twin.position[1])},${roundCoordinateMillimeters(twin.position[2])}:${roundCoordinateMillimeters(twin.rotation[0])},${roundCoordinateMillimeters(twin.rotation[1])},${roundCoordinateMillimeters(twin.rotation[2])}`,
      );
    }
    return segments.join("|");
  }, [room.ref, assetLoadRevision, entities, liveTwins]);

  const allPeerPositions = useMemo(
    () => [
      ...entities.map((entity) => entity.position),
      ...liveTwins.map((twin) => twin.position),
    ],
    [entities, liveTwins],
  );
  const simulationEntityIds = useMemo(
    () => new Set(entities.map((entity) => entity.id)),
    [entities],
  );

  const gridSpan = Math.max(
    Math.abs(room.layout.bounds.max[0] - room.layout.bounds.min[0]),
    Math.abs(room.layout.bounds.max[2] - room.layout.bounds.min[2]),
  );
  const gridCenterX =
    (room.layout.bounds.min[0] + room.layout.bounds.max[0]) * 0.5;
  const gridCenterZ =
    (room.layout.bounds.min[2] + room.layout.bounds.max[2]) * 0.5;

  useEffect(() => {
    try {
      const context = document.createElement("canvas").getContext("webgl2");
      setSupported(context !== null);
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      setSupported(false);
    }
  }, [revision]);
  useEffect(() => {
    if (supported === false) onError?.("render-failed");
    if (contextState === "lost") onError?.("context-lost");
    if (contextState === "failed") onError?.("render-failed");
  }, [supported, contextState, onError]);
  const retry = () => {
    setSupported(null);
    setContextState("ready");
    setRevision((value) => value + 1);
  };
  const recovery = (message: string) => (
    <div
      role="status"
      className="osdl:absolute osdl:inset-0 osdl:z-20 osdl:flex osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-3 osdl:bg-background/95 osdl:p-6 osdl:text-center osdl:text-sm osdl:text-muted-foreground"
    >
      <p>{message}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        {t("common.retry")}
      </Button>
    </div>
  );
  return (
    <div
      className="osdl:relative osdl:h-full osdl:min-h-0 osdl:w-full osdl:overflow-hidden"
      aria-label={t("capsule.simulation.title")}
    >
      {supported === null ? (
        <div
          role="status"
          className="osdl:absolute osdl:inset-0 osdl:flex osdl:items-center osdl:justify-center osdl:text-sm osdl:text-muted-foreground"
        >
          {t("common.loading")}
        </div>
      ) : supported === false ? (
        recovery(t("capsule.simulation.sceneUnavailable"))
      ) : (
        <SceneOverlay>
          <SceneBoundary
            key={revision}
            onError={() => onError?.("render-failed")}
            fallback={recovery(t("capsule.simulation.sceneUnavailable"))}
          >
            <SceneLayout entities={entities} liveTwins={liveTwins}>
              <Canvas
                aria-hidden="true"
                frameloop={surfaceVisible ? "demand" : "never"}
                shadows="percentage"
                dpr={renderQuality === "performance" ? [1, 1.5] : [1, 2]}
                camera={{
                  fov: 38,
                  position: [8, 7, 10],
                  near: 0.01,
                  far: 200,
                }}
                gl={{
                  antialias: true,
                  alpha: false,
                  powerPreference: "high-performance",
                  toneMapping: AgXToneMapping,
                }}
              >
                <color
                  attach="background"
                  args={[studioConfig.backdrop.background]}
                />
                <ContextMonitor
                  onRestore={retry}
                  onLost={() => setContextState("lost")}
                />
                <VisibilityInvalidator visible={surfaceVisible} />
                {props.catalogGesture && (
                  <HubPlacementPreview
                    gesture={props.catalogGesture}
                    room={room.layout}
                    peers={allPeerPositions}
                  />
                )}
                {(props.placement || onMoveLiveTwin) && (
                  <InstrumentPlacement
                    room={room.layout}
                    revision={props.placement?.revision ?? 0}
                    entities={entities}
                    liveTwins={liveTwins}
                    onMove={props.placement?.onMove}
                    onMoveLiveTwin={onMoveLiveTwin}
                    onOverlap={setOverlap}
                    onSelect={onSelect}
                  />
                )}
                <EnvironmentModel
                  key={room.ref}
                  room={room}
                  dark={dark}
                  preset={studioPreset}
                  quality={renderQuality}
                  contactBakeKey={contactBakeKey}
                />
                {showGrid && (
                  <gridHelper
                    position={[
                      gridCenterX,
                      room.layout.floorY + 0.005,
                      gridCenterZ,
                    ]}
                    args={[
                      gridSpan,
                      16,
                      dark ? "#475569" : "#94a3b8",
                      dark ? "#283240" : "#cbd5e1",
                    ]}
                    userData={CONTACT_SHADOW_EXCLUDED_USER_DATA}
                  />
                )}
                <LaboratoryContactShadows quality={renderQuality} />
                <SimulationCamera
                  room={room.layout}
                  entities={entities}
                  liveTwins={liveTwins}
                  selectedId={selectedId}
                  selectedSource={selectedSource}
                  view={view}
                  viewRevision={viewRevision}
                  reducedMotion={reducedMotion}
                />
                {entities.map((entity) => {
                  const selected = isSimulationItemSelected(
                    entity.id,
                    "simulation",
                    selectedId,
                    selectedSource,
                  );
                  return (
                    <group
                      key={entity.id}
                      userData={{
                        placementId: entity.id,
                        placementSource: "simulation",
                      }}
                      position={entity.position}
                      rotation={entity.rotation}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(entity.id, "simulation");
                      }}
                    >
                      <SimulationAsset
                        key={entity.asset?.identity ?? entity.id}
                        label={instrumentName(t, entity)}
                        identity={entity.asset?.identity ?? entity.id}
                        digest={entity.asset?.digest ?? undefined}
                        url={entity.asset?.url}
                        position={entity.position}
                        rotation={entity.rotation}
                        selected={selected}
                        modelState={entity.modelState}
                        transition={entity.transition}
                        onLoaded={handleAssetLoaded}
                        onAction={
                          selected &&
                          available &&
                          entity.online &&
                          !lost &&
                          onModelAction
                            ? (command) => onModelAction(entity.id, command)
                            : undefined
                        }
                      />
                    </group>
                  );
                })}
                {liveTwins.map((twin) => {
                  const selected = isSimulationItemSelected(
                    twin.id,
                    "live-twin",
                    selectedId,
                    selectedSource,
                    simulationEntityIds.has(twin.id),
                  );
                  return (
                    <group
                      key={`twin:${twin.id}`}
                      userData={{
                        placementId: twin.id,
                        placementSource: "live-twin",
                      }}
                      position={twin.position}
                      rotation={twin.rotation}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(twin.id, "live-twin");
                      }}
                    >
                      <HardwareTwinAsset
                        entity={twin}
                        selected={selected}
                        showFrustum={showCameraFrustums}
                        onLoaded={handleAssetLoaded}
                      />
                    </group>
                  );
                })}
              </Canvas>
            </SceneLayout>
          </SceneBoundary>
        </SceneOverlay>
      )}
      {overlap && (
        <p
          role="alert"
          className="osdl:pointer-events-none osdl:absolute osdl:bottom-16 osdl:left-1/2 osdl:z-10 osdl:-translate-x-1/2 osdl:rounded-sm osdl:bg-background osdl:px-3 osdl:py-2 osdl:text-destructive"
        >
          {t("capsule.simulation.overlap")}
        </p>
      )}
      {lost &&
        recovery(
          t(
            contextState === "lost"
              ? "capsule.simulation.sceneLost"
              : "capsule.simulation.sceneUnavailable",
          ),
        )}
    </div>
  );
}
