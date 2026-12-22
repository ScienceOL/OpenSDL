import {
  CylinderGeometry,
  InstancedMesh,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  type BufferGeometry,
  type Group,
  type Material,
  type Texture,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type {
  HardwareModelId,
  HardwareTwinTelemetry,
} from "../../../shared/core/liveLabSimulation";
import { isMaterialTranslucent } from "../simulationAssetResources";
import {
  createIndustrialTexturePair,
  type IndustrialFinish,
  type IndustrialTexturePair,
} from "../studio";

export { isMaterialTranslucent };

export interface HardwareModelInstance {
  readonly id: HardwareModelId;
  readonly root: Group;
  applyTelemetry(telemetry: HardwareTwinTelemetry): void;
  setShowFrustum?(visible: boolean): void;
  dispose(): void;
}

export interface MeshBuildOptions {
  name?: string;
  position?: readonly [number, number, number];
  rotation?: readonly [number, number, number];
  scale?: readonly [number, number, number];
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface HardwareMaterialPalette {
  readonly satinWhite: MeshPhysicalMaterial;
  readonly labSageCowl: MeshPhysicalMaterial;
  readonly darkAnodized: MeshPhysicalMaterial;
  readonly charcoalHousing: MeshPhysicalMaterial;
  readonly brushedAluminum: MeshPhysicalMaterial;
  readonly machinedSteel: MeshPhysicalMaterial;
  readonly brassAccent: MeshPhysicalMaterial;
  readonly rubberMatte: MeshStandardMaterial;
  readonly brandBlue: MeshPhysicalMaterial;
  readonly lensGlass: MeshPhysicalMaterial;
  readonly polycarbonateShield: MeshPhysicalMaterial;
  readonly translucentPcr: MeshPhysicalMaterial;
  readonly statusLed: MeshStandardMaterial;
  readonly recessShadow: MeshStandardMaterial;
}

export interface RubberFeetOptions {
  offsetX: number;
  offsetZ: number;
  radiusTop: number;
  radiusBottom: number;
  height: number;
  radialSegments?: number;
}

type PaletteKey = keyof HardwareMaterialPalette;

type FinishTextureResolver = (
  finish: IndustrialFinish,
) => IndustrialTexturePair;

const PALETTE_FACTORIES: {
  readonly [Key in PaletteKey]: (
    getFinishTextures: FinishTextureResolver,
  ) => HardwareMaterialPalette[Key];
} = {
  satinWhite: (getFinishTextures) => {
    const pair = getFinishTextures("powderCoat");
    return new MeshPhysicalMaterial({
      color: 0xeef1f5,
      roughness: 0.34,
      metalness: 0.04,
      clearcoat: 0.26,
      clearcoatRoughness: 0.24,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0012,
      envMapIntensity: 1.08,
    });
  },
  labSageCowl: (getFinishTextures) => {
    const pair = getFinishTextures("powderCoat");
    return new MeshPhysicalMaterial({
      color: 0xd4dce4,
      roughness: 0.38,
      metalness: 0.06,
      clearcoat: 0.2,
      clearcoatRoughness: 0.28,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0012,
      envMapIntensity: 1.02,
    });
  },
  darkAnodized: (getFinishTextures) => {
    const pair = getFinishTextures("beadBlast");
    return new MeshPhysicalMaterial({
      color: 0x1d222a,
      roughness: 0.36,
      metalness: 0.74,
      clearcoat: 0.12,
      clearcoatRoughness: 0.34,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0015,
      envMapIntensity: 1.28,
    });
  },
  charcoalHousing: (getFinishTextures) => {
    const pair = getFinishTextures("beadBlast");
    return new MeshPhysicalMaterial({
      color: 0x2a303a,
      roughness: 0.44,
      metalness: 0.26,
      clearcoat: 0.14,
      clearcoatRoughness: 0.36,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0014,
      envMapIntensity: 1.05,
    });
  },
  brushedAluminum: (getFinishTextures) => {
    const pair = getFinishTextures("brushedMetal");
    return new MeshPhysicalMaterial({
      color: 0xcfd6df,
      roughness: 0.26,
      metalness: 0.88,
      clearcoat: 0.08,
      clearcoatRoughness: 0.28,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0018,
      envMapIntensity: 1.38,
    });
  },
  machinedSteel: (getFinishTextures) => {
    const pair = getFinishTextures("brushedMetal");
    return new MeshPhysicalMaterial({
      color: 0xe0e6ee,
      roughness: 0.18,
      metalness: 0.94,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.001,
      envMapIntensity: 1.42,
    });
  },
  brassAccent: (getFinishTextures) => {
    const pair = getFinishTextures("brushedMetal");
    return new MeshPhysicalMaterial({
      color: 0xd0a34b,
      roughness: 0.25,
      metalness: 0.9,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.001,
      envMapIntensity: 1.32,
    });
  },
  rubberMatte: (getFinishTextures) => {
    const pair = getFinishTextures("polymer");
    return new MeshStandardMaterial({
      color: 0x161a20,
      roughness: 0.86,
      metalness: 0.02,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0022,
      envMapIntensity: 0.72,
    });
  },
  brandBlue: (getFinishTextures) => {
    const pair = getFinishTextures("powderCoat");
    return new MeshPhysicalMaterial({
      color: 0x1664d6,
      roughness: 0.26,
      metalness: 0.32,
      clearcoat: 0.52,
      clearcoatRoughness: 0.16,
      roughnessMap: pair.roughness,
      bumpMap: pair.bump,
      bumpScale: 0.0009,
      envMapIntensity: 1.18,
    });
  },
  lensGlass: () =>
    new MeshPhysicalMaterial({
      color: 0x08101c,
      roughness: 0.04,
      metalness: 0.1,
      ior: 1.52,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      iridescence: 0.35,
      iridescenceIOR: 1.38,
      envMapIntensity: 1.55,
    }),
  polycarbonateShield: () =>
    new MeshPhysicalMaterial({
      color: 0xe6f2ff,
      transparent: true,
      opacity: 0.24,
      roughness: 0.04,
      metalness: 0.02,
      ior: 1.49,
      reflectivity: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      depthWrite: false,
      envMapIntensity: 1.55,
    }),
  translucentPcr: () =>
    new MeshPhysicalMaterial({
      color: 0xf5f9ff,
      transparent: true,
      opacity: 0.66,
      roughness: 0.16,
      metalness: 0.0,
      clearcoat: 0.5,
      clearcoatRoughness: 0.16,
      ior: 1.48,
      envMapIntensity: 1.25,
    }),
  statusLed: () =>
    new MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 1.25,
      roughness: 0.2,
      metalness: 0.1,
    }),
  recessShadow: () =>
    new MeshStandardMaterial({
      color: 0x0d1016,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.35,
    }),
};

const PALETTE_KEYS = Object.keys(PALETTE_FACTORIES) as PaletteKey[];

export function sanitizeFinite(
  value: number | undefined,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function clampRange(
  value: number,
  minValue: number,
  maxValue: number,
): number {
  if (!Number.isFinite(value)) return minValue;
  return Math.max(minValue, Math.min(maxValue, value));
}

export function updateStatusLedMaterial(
  material: MeshStandardMaterial,
  telemetry: HardwareTwinTelemetry,
  hotThresholdC?: number,
): void {
  if (!telemetry.online) {
    material.color.setHex(0x64748b);
    material.emissive.setHex(0x334155);
    material.emissiveIntensity = 0.25;
    return;
  }
  if (
    hotThresholdC !== undefined &&
    typeof telemetry.temperatureC === "number" &&
    Number.isFinite(telemetry.temperatureC) &&
    telemetry.temperatureC >= hotThresholdC
  ) {
    material.color.setHex(0xf59e0b);
    material.emissive.setHex(0xf97316);
    material.emissiveIntensity = 1.6;
    return;
  }
  if (telemetry.running) {
    material.color.setHex(0x38bdf8);
    material.emissive.setHex(0x0ea5e9);
    material.emissiveIntensity = 1.85;
    return;
  }
  material.color.setHex(0x34d399);
  material.emissive.setHex(0x10b981);
  material.emissiveIntensity = 1.25;
}

export class ModelResourceTracker {
  private readonly geometries = new Set<BufferGeometry>();
  private readonly materials = new Set<Material>();
  private readonly textures = new Set<Texture>();
  private readonly instancedMeshes = new Set<InstancedMesh>();
  private readonly sharedGeometries = new Map<string, BufferGeometry>();
  private readonly sharedMaterials = new Map<string, Material>();
  private disposed = false;

  get materialCount(): number {
    return this.materials.size;
  }

  trackGeometry<TGeometry extends BufferGeometry>(
    geometry: TGeometry,
  ): TGeometry {
    this.geometries.add(geometry);
    return geometry;
  }

  getSharedGeometry<TGeometry extends BufferGeometry>(
    key: string,
    factory: () => TGeometry,
  ): TGeometry {
    const existing = this.sharedGeometries.get(key);
    if (existing) {
      return existing as TGeometry;
    }
    const created = this.trackGeometry(factory());
    this.sharedGeometries.set(key, created);
    return created;
  }

  trackMaterial<TMaterial extends Material>(material: TMaterial): TMaterial {
    this.materials.add(material);
    return material;
  }

  getSharedMaterial<TMaterial extends Material>(
    key: string,
    factory: () => TMaterial,
  ): TMaterial {
    const existing = this.sharedMaterials.get(key);
    if (existing) {
      return existing as TMaterial;
    }
    const created = this.trackMaterial(factory());
    this.sharedMaterials.set(key, created);
    return created;
  }

  trackTexture<TTexture extends Texture | null>(texture: TTexture): TTexture {
    if (texture) {
      this.textures.add(texture);
    }
    return texture;
  }

  trackInstancedMesh<TInstanced extends InstancedMesh>(
    mesh: TInstanced,
  ): TInstanced {
    this.instancedMeshes.add(mesh);
    return mesh;
  }

  private applyMeshOptions(
    mesh: Mesh,
    material: Material,
    options: MeshBuildOptions,
  ): void {
    if (options.name) mesh.name = options.name;
    if (options.position) {
      mesh.position.set(
        options.position[0],
        options.position[1],
        options.position[2],
      );
    }
    if (options.rotation) {
      mesh.rotation.set(
        options.rotation[0],
        options.rotation[1],
        options.rotation[2],
      );
    }
    if (options.scale) {
      mesh.scale.set(options.scale[0], options.scale[1], options.scale[2]);
    }
    mesh.castShadow = options.castShadow ?? !isMaterialTranslucent(material);
    mesh.receiveShadow = options.receiveShadow ?? true;
  }

  createMesh(
    geometry: BufferGeometry,
    material: Material,
    options: MeshBuildOptions = {},
  ): Mesh {
    const mesh = new Mesh(geometry, material);
    this.applyMeshOptions(mesh, material, options);
    return mesh;
  }

  createInstancedMesh(
    geometry: BufferGeometry,
    material: Material,
    count: number,
    options: MeshBuildOptions = {},
  ): InstancedMesh {
    const mesh = this.trackInstancedMesh(
      new InstancedMesh(geometry, material, count),
    );
    this.applyMeshOptions(mesh, material, options);
    return mesh;
  }

  createPalette(): HardwareMaterialPalette {
    const cache: Partial<HardwareMaterialPalette> = {};
    const finishTextureCache = new Map<
      IndustrialFinish,
      IndustrialTexturePair
    >();
    const palette = {} as HardwareMaterialPalette;
    const getFinishTextures: FinishTextureResolver = (finish) => {
      const existing = finishTextureCache.get(finish);
      if (existing) {
        return existing;
      }
      const pair = createIndustrialTexturePair(finish);
      this.trackTexture(pair.roughness);
      this.trackTexture(pair.bump);
      finishTextureCache.set(finish, pair);
      return pair;
    };
    for (const key of PALETTE_KEYS) {
      Object.defineProperty(palette, key, {
        enumerable: true,
        get: () => {
          let material = cache[key];
          if (!material) {
            material = this.trackMaterial(
              PALETTE_FACTORIES[key](getFinishTextures),
            );
            (cache as Record<PaletteKey, Material>)[key] = material;
          }
          return material;
        },
      });
    }
    return palette;
  }

  dispose(root?: Object3D): void {
    if (this.disposed) return;
    this.disposed = true;
    root?.traverse((node) => {
      if (node instanceof InstancedMesh) {
        this.instancedMeshes.add(node);
      }
    });
    for (const instancedMesh of this.instancedMeshes) {
      instancedMesh.dispose();
    }
    this.instancedMeshes.clear();
    for (const texture of this.textures) {
      texture.dispose();
    }
    this.textures.clear();
    for (const material of this.materials) {
      material.dispose();
    }
    this.materials.clear();
    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    this.geometries.clear();
    this.sharedGeometries.clear();
    this.sharedMaterials.clear();
    root?.removeFromParent();
  }
}

export function addRubberFeet(
  parent: Object3D,
  tracker: ModelResourceTracker,
  material: Material,
  options: RubberFeetOptions,
): void {
  const footGeometry = tracker.trackGeometry(
    new CylinderGeometry(
      options.radiusTop,
      options.radiusBottom,
      options.height,
      options.radialSegments ?? 16,
    ),
  );
  const centerY = options.height / 2;
  const corners: readonly [number, number][] = [
    [-options.offsetX, -options.offsetZ],
    [options.offsetX, -options.offsetZ],
    [-options.offsetX, options.offsetZ],
    [options.offsetX, options.offsetZ],
  ];
  const feetMesh = tracker.createInstancedMesh(
    footGeometry,
    material,
    corners.length,
  );
  const matrixHost = new Object3D();
  for (let footIndex = 0; footIndex < corners.length; footIndex += 1) {
    const [footX, footZ] = corners[footIndex];
    matrixHost.position.set(footX, centerY, footZ);
    matrixHost.rotation.set(0, 0, 0);
    matrixHost.scale.set(1, 1, 1);
    matrixHost.updateMatrix();
    feetMesh.setMatrixAt(footIndex, matrixHost.matrix);
  }
  feetMesh.instanceMatrix.needsUpdate = true;
  feetMesh.computeBoundingBox();
  feetMesh.computeBoundingSphere();
  parent.add(feetMesh);
}

export function createRoundedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  radius?: number,
  segments?: number,
): RoundedBoxGeometry {
  const safeWidth = Math.max(1e-4, sanitizeFinite(width, 0.1));
  const safeHeight = Math.max(1e-4, sanitizeFinite(height, 0.1));
  const safeDepth = Math.max(1e-4, sanitizeFinite(depth, 0.1));
  const minExtent = Math.min(safeWidth, safeHeight, safeDepth);
  const requestedRadius =
    radius !== undefined && Number.isFinite(radius)
      ? Math.max(0, radius)
      : minExtent * 0.08;
  const clampedRadius = Math.min(requestedRadius, minExtent * 0.44);
  const resolvedSegments =
    segments !== undefined && Number.isFinite(segments)
      ? Math.max(1, Math.round(segments))
      : 3;
  return new RoundedBoxGeometry(
    safeWidth,
    safeHeight,
    safeDepth,
    resolvedSegments,
    clampedRadius,
  );
}
