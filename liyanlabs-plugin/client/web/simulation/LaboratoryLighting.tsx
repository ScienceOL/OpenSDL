import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import {
  AgXToneMapping,
  Object3D,
  PMREMGenerator,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";
import { laboratorySceneRecipe } from "../../shared/core/laboratoryScene";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import { laboratoryRoomFor } from "./laboratoryRoom";
import { useLaboratoryKit } from "./LaboratoryKit";

/** Own the environment output and renderer calibration for this scene lifetime. */
export function useLaboratoryEnvironment(
  gl: WebGLRenderer,
  scene: Scene,
  source: Texture,
  onRestore?: (successful: boolean) => void,
) {
  const restoreCallback = useRef(onRestore);
  useEffect(() => {
    restoreCallback.current = onRestore;
  }, [onRestore]);
  useEffect(() => {
    const previous = {
      environment: scene.environment,
      background: scene.background,
      backgroundBlurriness: scene.backgroundBlurriness,
      backgroundIntensity: scene.backgroundIntensity,
      intensity: scene.environmentIntensity,
      toneMapping: gl.toneMapping,
      exposure: gl.toneMappingExposure,
    };
    const bake = () => {
      const generator = new PMREMGenerator(gl);
      try {
        return generator.fromEquirectangular(source);
      } finally {
        generator.dispose();
      }
    };
    let environment = bake();
    scene.environment = environment.texture;
    scene.environmentIntensity =
      laboratorySceneRecipe.lighting.environmentIntensity;
    // Reuse the owned cube-UV output; a blurred source panorama would cause
    // WebGLEnvironments to allocate a second cached PMREM for the background.
    scene.background = environment.texture;
    scene.backgroundBlurriness =
      laboratorySceneRecipe.lighting.backgroundBlurriness;
    scene.backgroundIntensity =
      laboratorySceneRecipe.lighting.backgroundIntensity;
    gl.toneMapping = AgXToneMapping;
    gl.toneMappingExposure = 2 ** laboratorySceneRecipe.lighting.exposureStops;
    // Three recreates empty render-target storage after context loss. Unlike
    // source EXR textures, rendered PMREM pixels must be generated again.
    const restore = () => {
      if (scene.environment !== environment.texture) return;
      try {
        const replacement = bake();
        if (scene.background === environment.texture)
          scene.background = replacement.texture;
        scene.environment = replacement.texture;
        environment.dispose();
        environment = replacement;
      } catch {
        restoreCallback.current?.(false);
        return;
      }
      restoreCallback.current?.(true);
    };
    gl.domElement.addEventListener("webglcontextrestored", restore);
    return () => {
      gl.domElement.removeEventListener("webglcontextrestored", restore);
      if (scene.environment === environment.texture) {
        scene.environment = previous.environment;
        scene.environmentIntensity = previous.intensity;
        gl.toneMapping = previous.toneMapping;
        gl.toneMappingExposure = previous.exposure;
      }
      if (scene.background === environment.texture) {
        scene.background = previous.background;
        scene.backgroundBlurriness = previous.backgroundBlurriness;
        scene.backgroundIntensity = previous.backgroundIntensity;
      }
      environment.dispose();
    };
  }, [gl, scene, source]);
}

export function LaboratoryLighting({
  entities,
  roomType,
  onRestore,
}: {
  entities: SimulationDisplayEntity[];
  roomType?: import("../../shared/core/simulationWorkstation").LaboratoryRoom;
  onRestore: (successful: boolean) => void;
}) {
  const kit = useLaboratoryKit(),
    { gl, scene, size } = useThree();
  const room = laboratoryRoomFor(entities, roomType);
  const { min, max } = room.bounds;
  const radius = Math.hypot(max[0] - min[0], max[2] - min[2]) / 2;
  const { lighting } = laboratorySceneRecipe;
  const policy =
    size.width <= lighting.shadows.compactWidth
      ? lighting.shadows.compact
      : lighting.shadows.desktop;
  const targetCount = room.luminaires.length + 1;
  const targets = useMemo(
    () => Array.from({ length: targetCount }, () => new Object3D()),
    [targetCount],
  );
  const placements = [room.windowLight, ...room.luminaires];
  placements.forEach(({ target }, index) =>
    targets[index].position.set(...target),
  );
  const shadowFar = Math.max(30, radius * 4 + room.roomTopY - room.floorY);
  useLaboratoryEnvironment(gl, scene, kit.environment, onRestore);
  return (
    <>
      {targets.map((target) => (
        <primitive key={target.uuid} object={target} />
      ))}
      <directionalLight
        key={policy.windowMapSize}
        position={room.windowLight.position}
        target={targets[0]}
        color={lighting.color}
        intensity={lighting.window.intensity}
        castShadow
        shadow-mapSize={[policy.windowMapSize, policy.windowMapSize]}
        shadow-camera-left={-radius}
        shadow-camera-right={radius}
        shadow-camera-top={radius}
        shadow-camera-bottom={-radius}
        shadow-camera-near={lighting.shadows.near}
        shadow-camera-far={shadowFar}
        shadow-normalBias={lighting.shadows.normalBias}
        shadow-bias={lighting.shadows.bias}
      />
      {room.luminaires.map(({ position }, index) => (
        <spotLight
          key={`${index}:${policy.ceilingMapSize}`}
          position={position}
          target={targets[index + 1]}
          color={lighting.color}
          intensity={lighting.ceiling.intensityCandela}
          angle={lighting.ceiling.halfAngleRadians}
          penumbra={lighting.ceiling.penumbra}
          decay={lighting.ceiling.decay}
          distance={0}
          castShadow
          shadow-mapSize={[policy.ceilingMapSize, policy.ceilingMapSize]}
          shadow-camera-near={lighting.shadows.near}
          shadow-camera-far={shadowFar}
          shadow-normalBias={lighting.shadows.normalBias}
          shadow-bias={lighting.shadows.bias}
        />
      ))}
    </>
  );
}
