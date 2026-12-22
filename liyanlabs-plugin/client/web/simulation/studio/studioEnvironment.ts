import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import {
  BackSide,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  NoColorSpace,
  PMREMGenerator,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  UnsignedByteType,
  type BufferGeometry,
  type Material,
  type Texture,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import {
  resolveQualityBudget,
  resolveStudioPresetConfig,
  type RenderQuality,
  type StudioEnvironmentDomePalette,
  type StudioPreset,
  type StudioPresetConfig,
  type StudioSoftboxSpec,
} from "./studioConfig";
import { clampUnit } from "./studioTextures";

export interface SoftboxRigHandle {
  scene: Scene;
  dispose: () => void;
}

export interface StudioEnvironmentProps {
  preset?: StudioPreset;
  dark?: boolean;
  quality?: RenderQuality;
  exposureOverride?: number;
  onRestore?: (successful: boolean) => void;
}

const STUDIO_DOME_VERTEX_SHADER = `
varying vec3 vLocalDirection;
void main() {
  vLocalDirection = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const STUDIO_DOME_FRAGMENT_SHADER = `
uniform vec3 uCeilingColor;
uniform vec3 uHorizonColor;
uniform vec3 uFloorBounceColor;
varying vec3 vLocalDirection;
void main() {
  float elevation = clamp(vLocalDirection.y, -1.0, 1.0);
  float upperBlend = smoothstep(0.0, 0.72, max(elevation, 0.0));
  float lowerBlend = smoothstep(0.0, 0.45, max(-elevation, 0.0));
  vec3 upperSweep = mix(uHorizonColor, uCeilingColor, pow(upperBlend, 0.85));
  vec3 lowerSweep = mix(uHorizonColor, uFloorBounceColor, pow(lowerBlend, 0.9));
  vec3 domeColor = elevation >= 0.0 ? upperSweep : lowerSweep;
  float horizonBand = exp(-elevation * elevation * 28.0);
  domeColor *= 0.96 + 0.08 * horizonBand;
  gl_FragColor = vec4(domeColor, 1.0);
}
`;

function createStudioDomeMaterial(
  dome: StudioEnvironmentDomePalette,
): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: STUDIO_DOME_VERTEX_SHADER,
    fragmentShader: STUDIO_DOME_FRAGMENT_SHADER,
    side: BackSide,
    toneMapped: false,
    depthWrite: false,
    uniforms: {
      uCeilingColor: { value: new Color(dome.ceiling) },
      uHorizonColor: { value: new Color(dome.horizon) },
      uFloorBounceColor: { value: new Color(dome.floorBounce) },
    },
  });
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const ratio = clampUnit((value - edge0) / Math.max(1e-5, edge1 - edge0));
  return ratio * ratio * (3 - 2 * ratio);
}

function createSoftboxFalloffTexture(
  shape: StudioSoftboxSpec["shape"],
  feather: number,
): DataTexture {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  const clampedFeather = Math.max(0.1, Math.min(0.49, feather));

  for (let row = 0; row < size; row += 1) {
    const coordV = ((row + 0.5) / size) * 2 - 1;
    for (let col = 0; col < size; col += 1) {
      const coordU = ((col + 0.5) / size) * 2 - 1;
      let weight = 1;

      if (shape === "radial") {
        const radial = Math.hypot(coordU, coordV);
        weight = 1 - smoothstep(1 - clampedFeather * 1.6, 1.0, radial);
        const centerHotspot = 0.84 + 0.16 * (1 - clampUnit(radial));
        weight *= centerHotspot;
      } else if (shape === "strip") {
        const edgeU =
          1 - smoothstep(1 - clampedFeather * 0.8, 1.0, Math.abs(coordU));
        const edgeV =
          1 - smoothstep(1 - clampedFeather * 1.45, 1.0, Math.abs(coordV));
        weight = edgeU * edgeV;
      } else {
        const edgeU = 1 - smoothstep(1 - clampedFeather, 1.0, Math.abs(coordU));
        const edgeV = 1 - smoothstep(1 - clampedFeather, 1.0, Math.abs(coordV));
        const cornerRound =
          1 - smoothstep(1.12, 1.38, Math.hypot(coordU, coordV));
        weight = edgeU * edgeV * (0.7 + 0.3 * cornerRound);
      }

      const luminanceByte = Math.round(clampUnit(weight) * 255);
      const offset = (row * size + col) * 4;
      pixels[offset] = luminanceByte;
      pixels[offset + 1] = luminanceByte;
      pixels[offset + 2] = luminanceByte;
      pixels[offset + 3] = luminanceByte;
    }
  }

  const texture = new DataTexture(
    pixels,
    size,
    size,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.colorSpace = NoColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function createStudioSoftboxScene(
  softboxes: readonly StudioSoftboxSpec[],
  dome: StudioEnvironmentDomePalette,
): SoftboxRigHandle {
  const rigScene = new Scene();
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const textures: Texture[] = [];

  const surroundGeometry = new SphereGeometry(18, 24, 16);
  const surroundMaterial = createStudioDomeMaterial(dome);
  const surroundDome = new Mesh(surroundGeometry, surroundMaterial);
  surroundDome.name = "studio_environment_dome";
  geometries.push(surroundGeometry);
  materials.push(surroundMaterial);
  rigScene.add(surroundDome);

  const falloffByKey = new Map<string, DataTexture>();
  for (const softbox of softboxes) {
    const geometry = new PlaneGeometry(softbox.size[0], softbox.size[1]);
    const falloffKey = `${softbox.shape}:${softbox.feather}`;
    let falloffTexture = falloffByKey.get(falloffKey);
    if (!falloffTexture) {
      falloffTexture = createSoftboxFalloffTexture(
        softbox.shape,
        softbox.feather,
      );
      falloffByKey.set(falloffKey, falloffTexture);
      textures.push(falloffTexture);
    }
    const hdrColor = new Color(softbox.color).multiplyScalar(softbox.intensity);
    const material = new MeshBasicMaterial({
      color: hdrColor,
      map: falloffTexture,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });

    const panel = new Mesh(geometry, material);
    panel.name = `softbox_${softbox.id}`;
    panel.position.set(
      softbox.position[0],
      softbox.position[1],
      softbox.position[2],
    );
    panel.lookAt(softbox.target[0], softbox.target[1], softbox.target[2]);

    geometries.push(geometry);
    materials.push(material);
    rigScene.add(panel);
  }

  let disposed = false;
  return {
    scene: rigScene,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const material of materials) {
        material.dispose();
      }
      for (const geometry of geometries) {
        geometry.dispose();
      }
      for (const texture of textures) {
        texture.dispose();
      }
    },
  };
}

export function bakeStudioEnvironment(
  gl: WebGLRenderer,
  config: StudioPresetConfig,
  sigma = 0.04,
  envMapSize = 256,
): WebGLRenderTarget {
  const rig = createStudioSoftboxScene(
    config.softboxes,
    config.environmentDome,
  );
  const generator = new PMREMGenerator(gl);
  try {
    const resolvedSize = Math.max(64, Math.round(envMapSize));
    return generator.fromScene(rig.scene, sigma, 0.1, 100, {
      size: resolvedSize,
    });
  } finally {
    rig.dispose();
    generator.dispose();
  }
}

export function useStudioEnvironment(
  gl: WebGLRenderer,
  scene: Scene,
  options: {
    preset: StudioPreset;
    dark: boolean;
    quality?: RenderQuality;
    exposureOverride?: number;
    invalidate?: () => void;
    onRestore?: (successful: boolean) => void;
  },
): void {
  const {
    preset,
    dark,
    quality = "high",
    exposureOverride,
    invalidate,
    onRestore,
  } = options;
  const envMapSize = resolveQualityBudget(quality).envMapSize;
  const restoreRef = useRef(onRestore);
  const invalidateRef = useRef(invalidate);
  const exposureOverrideRef = useRef(exposureOverride);
  const ownedTextureRef = useRef<Texture | null>(null);

  useEffect(() => {
    restoreRef.current = onRestore;
  }, [onRestore]);

  useEffect(() => {
    invalidateRef.current = invalidate;
  }, [invalidate]);

  useEffect(() => {
    exposureOverrideRef.current = exposureOverride;
  }, [exposureOverride]);

  useEffect(() => {
    const config = resolveStudioPresetConfig(preset, dark);
    const previousState = {
      environment: scene.environment,
      environmentIntensity: scene.environmentIntensity,
      toneMapping: gl.toneMapping,
      toneMappingExposure: gl.toneMappingExposure,
      outputColorSpace: gl.outputColorSpace,
    };

    let renderTarget: WebGLRenderTarget | null = null;
    try {
      renderTarget = bakeStudioEnvironment(gl, config, 0.04, envMapSize);
    } catch {
      return undefined;
    }

    ownedTextureRef.current = renderTarget.texture;
    scene.environment = renderTarget.texture;
    scene.environmentIntensity = config.toneMapping.environmentIntensity;
    gl.toneMapping = config.toneMapping.toneMapping;
    gl.toneMappingExposure =
      exposureOverrideRef.current ?? config.toneMapping.exposure;
    gl.outputColorSpace = config.toneMapping.outputColorSpace;
    invalidateRef.current?.();

    const handleContextRestored = () => {
      if (!renderTarget || scene.environment !== renderTarget.texture) {
        return;
      }
      try {
        const replacement = bakeStudioEnvironment(gl, config, 0.04, envMapSize);
        ownedTextureRef.current = replacement.texture;
        scene.environment = replacement.texture;
        renderTarget.dispose();
        renderTarget = replacement;
        invalidateRef.current?.();
        restoreRef.current?.(true);
      } catch {
        restoreRef.current?.(false);
      }
    };

    gl.domElement?.addEventListener?.(
      "webglcontextrestored",
      handleContextRestored,
    );

    return () => {
      gl.domElement?.removeEventListener?.(
        "webglcontextrestored",
        handleContextRestored,
      );
      if (renderTarget && scene.environment === renderTarget.texture) {
        scene.environment = previousState.environment;
        scene.environmentIntensity = previousState.environmentIntensity;
        gl.toneMapping = previousState.toneMapping;
        gl.toneMappingExposure = previousState.toneMappingExposure;
        gl.outputColorSpace = previousState.outputColorSpace;
      }
      if (renderTarget && ownedTextureRef.current === renderTarget.texture) {
        ownedTextureRef.current = null;
      }
      renderTarget?.dispose();
      renderTarget = null;
      invalidateRef.current?.();
    };
  }, [gl, scene, preset, dark, envMapSize]);

  useEffect(() => {
    if (
      !ownedTextureRef.current ||
      scene.environment !== ownedTextureRef.current
    ) {
      return;
    }
    const config = resolveStudioPresetConfig(preset, dark);
    gl.toneMapping = config.toneMapping.toneMapping;
    gl.toneMappingExposure = exposureOverride ?? config.toneMapping.exposure;
    gl.outputColorSpace = config.toneMapping.outputColorSpace;
    invalidateRef.current?.();
  }, [gl, scene, preset, dark, exposureOverride]);
}

export function StudioEnvironment({
  preset = "cycles",
  dark = false,
  quality = "high",
  exposureOverride,
  onRestore,
}: StudioEnvironmentProps) {
  const { gl, scene, invalidate } = useThree();
  useStudioEnvironment(gl, scene, {
    preset,
    dark,
    quality,
    exposureOverride,
    invalidate,
    onRestore,
  });
  return null;
}
