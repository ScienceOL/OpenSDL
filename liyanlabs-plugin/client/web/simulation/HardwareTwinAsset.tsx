import { useCallback, useEffect, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { Box3 } from "three";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import {
  BenchSelectionRing,
  computeFootprintRadius,
  useInstrumentObstacleBounds,
} from "./BenchSelectionRing";
import { useHardwareModelInstance } from "./useHardwareModelInstance";

export interface HardwareTwinAssetProps {
  entity: LiveTwinSceneEntity;
  selected?: boolean;
  showFrustum?: boolean;
  onLoaded?: () => void;
}

export function HardwareTwinAsset({
  entity,
  selected = false,
  showFrustum = false,
  onLoaded,
}: HardwareTwinAssetProps) {
  const invalidate = useThree((state) => state.invalidate);
  const instance = useHardwareModelInstance(entity.hardwareModelId);
  const [ringRadius, setRingRadius] = useState(0.24);
  const onLoadedRef = useRef(onLoaded);
  const appliedTelemetryRef = useRef<{
    instance: NonNullable<typeof instance>;
    telemetry: LiveTwinSceneEntity["telemetry"];
  } | null>(null);

  useEffect(() => {
    onLoadedRef.current = onLoaded;
  }, [onLoaded]);

  useEffect(() => {
    if (!instance) {
      appliedTelemetryRef.current = null;
      return;
    }
    const previous = appliedTelemetryRef.current;
    const nextTelemetry =
      previous && previous.instance === instance
        ? replaceEqualDeep(previous.telemetry, entity.telemetry)
        : entity.telemetry;
    if (
      previous &&
      previous.instance === instance &&
      nextTelemetry === previous.telemetry
    ) {
      return;
    }
    appliedTelemetryRef.current = {
      instance,
      telemetry: nextTelemetry,
    };
    instance.applyTelemetry(nextTelemetry);
    invalidate();
  }, [instance, entity.telemetry, invalidate]);

  useEffect(() => {
    if (!instance) return;
    instance.setShowFrustum?.(showFrustum);
    invalidate();
  }, [instance, showFrustum, invalidate]);

  useEffect(() => {
    if (!instance) return undefined;
    instance.root.userData.previewDigest = `twin:${entity.hardwareModelId}`;
    onLoadedRef.current?.();
    invalidate();
    return () => {
      invalidate();
    };
  }, [instance, entity.hardwareModelId, invalidate]);

  const handleBoundsMeasured = useCallback((bounds: Box3) => {
    setRingRadius(
      computeFootprintRadius(bounds, {
        padding: 0.035,
        min: 0.16,
        max: 0.52,
        fallback: 0.24,
      }),
    );
  }, []);

  useInstrumentObstacleBounds(
    instance?.root,
    entity.position,
    entity.rotation,
    handleBoundsMeasured,
  );

  if (!instance) {
    return null;
  }

  return (
    <>
      <primitive object={instance.root} dispose={null} />
      {selected && <BenchSelectionRing radius={ringRadius} />}
    </>
  );
}
