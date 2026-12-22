import { useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import {
  BackSide,
  CircleGeometry,
  Color,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  RGBAFormat,
  ShaderMaterial,
  SphereGeometry,
  UnsignedByteType,
} from "three";
import {
  computeBoundsFromRoom,
  resolveStudioPresetConfig,
  type StudioBackdropPalette,
  type StudioBounds,
  type StudioPreset,
} from "./studioConfig";
import { CONTACT_SHADOW_EXCLUDED_USER_DATA } from "./BenchContactShadows";

export interface StudioCycloramaProps {
  preset?: StudioPreset;
  dark?: boolean;
  floorY?: number;
  radius?: number;
  roomBounds?: StudioBounds;
}

interface CycloramaResources {
  domeGeometry: SphereGeometry;
  domeMaterial: ShaderMaterial;
  floorGeometry: CircleGeometry;
  floorAlphaMap: DataTexture;
  floorMaterial: MeshStandardMaterial;
}

const FLOOR_ROTATION: [number, number, number] = [-Math.PI / 2, 0, 0];

const CYCLORAMA_VERTEX_SHADER = `
varying vec3 vLocalDirection;
void main() {
  vLocalDirection = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CYCLORAMA_FRAGMENT_SHADER = `
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uFloorColor;
varying vec3 vLocalDirection;
void main() {
  float elevation = clamp(vLocalDirection.y, -1.0, 1.0);
  vec3 upperSweep = mix(
    uHorizonColor,
    uZenithColor,
    pow(smoothstep(0.0, 0.78, max(elevation, 0.0)), 0.78)
  );
  vec3 lowerSweep = mix(
    uHorizonColor,
    uFloorColor,
    smoothstep(0.0, 0.32, max(-elevation, 0.0))
  );
  vec3 sweepColor = elevation >= 0.0 ? upperSweep : lowerSweep;
  float depthSubtlety = 0.97 + 0.03 * vLocalDirection.z;
  gl_FragColor = vec4(sweepColor * depthSubtlety, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function createFloorRadialAlphaTexture(): DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);

  for (let row = 0; row < size; row += 1) {
    const coordV = ((row + 0.5) / size) * 2 - 1;
    for (let col = 0; col < size; col += 1) {
      const coordU = ((col + 0.5) / size) * 2 - 1;
      const radial = Math.hypot(coordU, coordV);
      const ratio = Math.max(0, Math.min(1, (radial - 0.52) / 0.46));
      const smoothFade =
        1 - ratio * ratio * ratio * (ratio * (ratio * 6 - 15) + 10);
      const alphaByte = Math.round(smoothFade * 255);
      const offset = (row * size + col) * 4;
      pixels[offset] = alphaByte;
      pixels[offset + 1] = alphaByte;
      pixels[offset + 2] = alphaByte;
      pixels[offset + 3] = 255;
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

function createCycloramaResources(
  backdrop: StudioBackdropPalette,
): CycloramaResources {
  const domeGeometry = new SphereGeometry(1, 48, 32);
  const domeMaterial = new ShaderMaterial({
    vertexShader: CYCLORAMA_VERTEX_SHADER,
    fragmentShader: CYCLORAMA_FRAGMENT_SHADER,
    side: BackSide,
    depthWrite: false,
    toneMapped: true,
    uniforms: {
      uZenithColor: { value: new Color(backdrop.zenith) },
      uHorizonColor: { value: new Color(backdrop.horizon) },
      uFloorColor: { value: new Color(backdrop.floor) },
    },
  });
  const floorGeometry = new CircleGeometry(1, 64);
  const floorAlphaMap = createFloorRadialAlphaTexture();
  const floorMaterial = new MeshStandardMaterial({
    color: new Color(backdrop.floor),
    roughness: backdrop.floorRoughness,
    metalness: backdrop.floorMetalness,
    alphaMap: floorAlphaMap,
    transparent: true,
    depthWrite: false,
    envMapIntensity: 0.65,
  });

  return {
    domeGeometry,
    domeMaterial,
    floorGeometry,
    floorAlphaMap,
    floorMaterial,
  };
}

function disposeCycloramaResources(resources: CycloramaResources): void {
  resources.domeGeometry.dispose();
  resources.domeMaterial.dispose();
  resources.floorGeometry.dispose();
  resources.floorMaterial.dispose();
  resources.floorAlphaMap.dispose();
}

function resolveCycloramaLayout({
  roomBounds,
  floorY,
  radius,
}: {
  readonly roomBounds?: StudioBounds;
  readonly floorY?: number;
  readonly radius?: number;
}) {
  const bounds = roomBounds
    ? computeBoundsFromRoom({ bounds: roomBounds })
    : computeBoundsFromRoom(null);
  const centerX = (bounds.min[0] + bounds.max[0]) * 0.5;
  const centerZ = (bounds.min[2] + bounds.max[2]) * 0.5;
  const resolvedFloorY = floorY ?? bounds.min[1];
  const sceneSpan = Math.hypot(
    bounds.max[0] - bounds.min[0],
    bounds.max[2] - bounds.min[2],
  );
  const domeRadius = Math.max(24, radius ?? sceneSpan * 3.8);
  const floorRadius = domeRadius * 0.72;
  return { centerX, centerZ, resolvedFloorY, domeRadius, floorRadius };
}

export function buildStudioCycloramaGroup({
  backdrop,
  roomBounds,
  floorY,
  radius,
}: {
  readonly backdrop: StudioBackdropPalette;
  readonly roomBounds?: StudioBounds;
  readonly floorY?: number;
  readonly radius?: number;
}): { readonly group: Group; readonly dispose: () => void } {
  const resources = createCycloramaResources(backdrop);
  const { centerX, centerZ, resolvedFloorY, domeRadius, floorRadius } =
    resolveCycloramaLayout({ roomBounds, floorY, radius });
  const group = new Group();
  group.name = "studio_cyclorama";

  const dome = new Mesh(resources.domeGeometry, resources.domeMaterial);
  dome.name = "studio_cyclorama_dome";
  dome.position.set(centerX, resolvedFloorY, centerZ);
  dome.scale.set(domeRadius, domeRadius, domeRadius);
  dome.renderOrder = -2;
  dome.frustumCulled = false;
  Object.assign(dome.userData, CONTACT_SHADOW_EXCLUDED_USER_DATA);

  const floor = new Mesh(resources.floorGeometry, resources.floorMaterial);
  floor.name = "studio_cyclorama_floor";
  floor.position.set(centerX, resolvedFloorY - 0.0004, centerZ);
  floor.rotation.set(FLOOR_ROTATION[0], FLOOR_ROTATION[1], FLOOR_ROTATION[2]);
  floor.scale.set(floorRadius, floorRadius, 1);
  floor.receiveShadow = true;
  floor.renderOrder = -1;
  Object.assign(floor.userData, CONTACT_SHADOW_EXCLUDED_USER_DATA);

  group.add(dome, floor);
  return {
    group,
    dispose: () => disposeCycloramaResources(resources),
  };
}

export function StudioCyclorama({
  preset = "cycles",
  dark = false,
  floorY,
  radius,
  roomBounds,
}: StudioCycloramaProps) {
  const { invalidate } = useThree();
  const config = useMemo(
    () => resolveStudioPresetConfig(preset, dark),
    [preset, dark],
  );
  const backdropRef = useRef(config.backdrop);
  backdropRef.current = config.backdrop;
  const [resources, setResources] = useState<CycloramaResources | null>(null);

  const { centerX, centerZ, resolvedFloorY, domeRadius, floorRadius } = useMemo(
    () => resolveCycloramaLayout({ roomBounds, floorY, radius }),
    [roomBounds, floorY, radius],
  );

  useEffect(() => {
    const created = createCycloramaResources(backdropRef.current);
    setResources(created);
    invalidate();
    return () => {
      disposeCycloramaResources(created);
      setResources((current) => (current === created ? null : current));
    };
  }, [invalidate]);

  useEffect(() => {
    if (!resources) {
      return;
    }
    resources.domeMaterial.uniforms.uZenithColor.value.set(
      config.backdrop.zenith,
    );
    resources.domeMaterial.uniforms.uHorizonColor.value.set(
      config.backdrop.horizon,
    );
    resources.domeMaterial.uniforms.uFloorColor.value.set(
      config.backdrop.floor,
    );
    resources.floorMaterial.color.set(config.backdrop.floor);
    resources.floorMaterial.roughness = config.backdrop.floorRoughness;
    resources.floorMaterial.metalness = config.backdrop.floorMetalness;
    resources.floorMaterial.needsUpdate = true;
    invalidate();
  }, [config, resources, invalidate]);

  if (!resources) {
    return null;
  }

  return (
    <group name="studio_cyclorama">
      <mesh
        name="studio_cyclorama_dome"
        position={[centerX, resolvedFloorY, centerZ]}
        scale={[domeRadius, domeRadius, domeRadius]}
        geometry={resources.domeGeometry}
        material={resources.domeMaterial}
        renderOrder={-2}
        frustumCulled={false}
        userData={CONTACT_SHADOW_EXCLUDED_USER_DATA}
      />
      <mesh
        name="studio_cyclorama_floor"
        position={[centerX, resolvedFloorY - 0.0004, centerZ]}
        rotation={FLOOR_ROTATION}
        scale={[floorRadius, floorRadius, 1]}
        geometry={resources.floorGeometry}
        material={resources.floorMaterial}
        receiveShadow
        renderOrder={-1}
        userData={CONTACT_SHADOW_EXCLUDED_USER_DATA}
      />
    </group>
  );
}
