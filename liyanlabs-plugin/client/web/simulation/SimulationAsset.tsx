import { useFrame, useThree } from "@react-three/fiber";
import { useInstrumentInteraction } from "./useInstrumentInteraction";
import { SceneChannels } from "../../shared/core/sceneChannels";
import type { ChannelTransition } from "../../shared/core/simulationSceneDisplay";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelState, ModelAction } from "@opensdl/instrument-model";
import { INSTRUMENT_SCALE } from "../../shared/core/simulationWorkstation";
import { useTranslation } from "react-i18next";
import { StatefulButton } from "@liyanlabs/plugin-ui";
import { useSimulationAsset } from "./useSimulationAsset";
import { SceneLabel } from "./SceneLabel";
import type { Box3, Vector3Tuple } from "three";
import {
  BenchSelectionRing,
  computeFootprintRadius,
  useInstrumentObstacleBounds,
} from "./BenchSelectionRing";

function StudioHardwarePlaceholder({ errored }: { errored: boolean }) {
  const shellColor = errored ? "#d8a484" : "#d9e0e8";
  const accentColor = errored ? "#f59e0b" : "#38bdf8";
  return (
    <group scale={INSTRUMENT_SCALE}>
      <mesh position={[0, 0.035, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.08, 0.07, 1.08]} />
        <meshStandardMaterial
          color="#242931"
          roughness={0.42}
          metalness={0.68}
        />
      </mesh>
      <mesh position={[0, 0.088, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.98, 0.036, 0.98]} />
        <meshStandardMaterial
          color="#cbd3dc"
          roughness={0.3}
          metalness={0.78}
        />
      </mesh>
      <mesh position={[0, 0.5, 0]} receiveShadow>
        <boxGeometry args={[0.88, 0.78, 0.84]} />
        <meshPhysicalMaterial
          color={shellColor}
          roughness={0.24}
          metalness={0.36}
          clearcoat={0.45}
          clearcoatRoughness={0.2}
          transparent
          opacity={0.74}
        />
      </mesh>
      <mesh position={[0, 0.62, 0.425]} receiveShadow>
        <boxGeometry args={[0.56, 0.24, 0.02]} />
        <meshStandardMaterial
          color="#1b212a"
          roughness={0.22}
          metalness={0.28}
        />
      </mesh>
      <mesh position={[0, 0.85, 0.425]}>
        <boxGeometry args={[0.38, 0.024, 0.016]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={0.95}
          roughness={0.25}
          metalness={0.1}
        />
      </mesh>
    </group>
  );
}

export function SimulationAsset({
  label,
  identity,
  digest,
  url,
  position,
  rotation,
  selected = false,
  transition,
  modelState,
  onAction,
  onLoaded,
}: {
  label?: string;
  identity: string;
  digest?: string;
  url?: string;
  position: Vector3Tuple;
  rotation: Vector3Tuple;
  selected?: boolean;
  modelState: ModelState | null;
  transition: ChannelTransition | null;
  onAction?: (command: ModelAction) => void;
  onLoaded?: () => void;
}) {
  const { t } = useTranslation();
  const resource = useSimulationAsset(identity, digest, url);
  const [invalid, setInvalid] = useState(false);
  const [ringRadius, setRingRadius] = useState(0.24);
  const invalidate = useThree((state) => state.invalidate);
  const instance = resource.status === "ready" ? resource.instance : undefined;
  const loadedCallbackRef = useRef(onLoaded);
  loadedCallbackRef.current = onLoaded;

  useEffect(() => {
    if (!instance) return;
    loadedCallbackRef.current?.();
  }, [instance]);

  const handleMeasuredBounds = useCallback((bounds: Box3) => {
    setRingRadius(
      computeFootprintRadius(bounds, {
        padding: 0.035,
        min: 0.18,
        max: 0.48,
        fallback: 0.24,
      }),
    );
  }, []);

  useInstrumentObstacleBounds(
    instance?.model,
    position,
    rotation,
    handleMeasuredBounds,
  );

  useEffect(() => {
    if (!instance?.binding || !modelState || !onAction) return;
    const binding = instance.binding;
    instance.model.userData.tapControl = (
      part: import("three").Object3D,
      shift: boolean,
    ) => {
      const command = binding.action(part, modelState.values, shift ? -1 : 1);
      if (command) onAction(command);
      return !!command;
    };
    return () => {
      delete instance.model.userData.tapControl;
    };
  }, [instance, modelState, onAction]);

  const interaction = useInstrumentInteraction(
    instance?.binding,
    modelState,
    onAction,
  );
  const [channels] = useState(() => new SceneChannels());
  const paint = useCallback(() => {
    if (!instance?.binding) return;
    instance.binding.present(channels.values);
    instance.readouts?.update(channels.values);
  }, [instance, channels]);
  const lastPaint = useRef(0);
  useFrame(() => {
    const now = performance.now();
    const elapsedSeconds = (now - lastPaint.current) / 1000;
    lastPaint.current = now;
    if (instance?.binding && !invalid && channels.advance(elapsedSeconds)) {
      paint();
      invalidate();
    }
  });
  useEffect(() => {
    setInvalid(false);
    if (!instance?.binding) return;
    try {
      if (
        modelState &&
        modelState.model_id !== instance.binding.definition.model_id
      )
        throw new Error("Model identity differs");
      lastPaint.current = performance.now();
      invalidate();
      channels.apply(modelState?.run_id, modelState?.values ?? {}, transition);
      paint();
    } catch {
      setInvalid(true);
    }
  }, [instance, modelState, transition, channels, invalidate, paint]);

  if (resource.status === "ready" && !invalid)
    return (
      <>
        <primitive
          object={resource.instance.model}
          dispose={null}
          {...interaction}
        />
        {selected && <BenchSelectionRing radius={ringRadius} />}
      </>
    );

  const errored = invalid || resource.status === "error";
  return (
    <>
      <StudioHardwarePlaceholder errored={errored} />
      {selected && <BenchSelectionRing radius={0.24} />}
      {errored && (
        <SceneLabel>
          <div
            className="osdl:pointer-events-auto osdl:flex osdl:max-w-44 osdl:flex-col osdl:items-center osdl:gap-1 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-background/95 osdl:p-2 osdl:text-center osdl:text-2xs osdl:text-foreground osdl:shadow-sm"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span>{label}</span>
            <span>{t("capsule.simulation.modelFailed")}</span>
            {resource.status === "error" && (
              <StatefulButton
                state="error"
                loadingText={t("capsule.simulation.modelLoading")}
                errorText={t("common.retry")}
                size="sm"
                variant="outline"
                className="osdl:h-6 osdl:text-2xs"
                onClick={(event) => {
                  event.stopPropagation();
                  resource.retry();
                }}
              >
                {t("common.retry")}
              </StatefulButton>
            )}
          </div>
        </SceneLabel>
      )}
    </>
  );
}
