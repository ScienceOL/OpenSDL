import {
  CylinderGeometry,
  Group,
  Object3D,
  type BufferGeometry,
  type InstancedMesh,
  type Material,
} from "three";
import {
  createRoundedBoxGeometry,
  type HardwareMaterialPalette,
  type MeshBuildOptions,
  type ModelResourceTracker,
} from "./types";

export interface InstanceTransform {
  readonly position: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly scale?: readonly [number, number, number];
}

export interface InstancedBoxSpec {
  readonly size: readonly [number, number, number];
  readonly bevel?: readonly [number, number];
  readonly geometryKey?: string;
  readonly name?: string;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export interface InstancedCylinderSpec {
  readonly radiusTop: number;
  readonly radiusBottom: number;
  readonly height: number;
  readonly radialSegments?: number;
  readonly geometryKey?: string;
  readonly name?: string;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export interface LouverSlatSpec {
  readonly size: readonly [number, number, number];
  readonly bevel?: readonly [number, number];
  readonly geometryKey?: string;
  readonly name?: string;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export interface RoundedPartSpec {
  readonly material: Material;
  readonly size: readonly [number, number, number];
  readonly bevel?: readonly [number, number];
  readonly position: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly name?: string;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export interface ExtrudedProfileOptions {
  readonly name?: string;
  readonly cornerRadius?: number;
  readonly slotWidth?: number;
  readonly slotDepth?: number;
  readonly insetMargin?: number;
}

export function addInstancedGeometry(
  parent: Object3D,
  tracker: ModelResourceTracker,
  geometry: BufferGeometry,
  material: Material,
  transforms: readonly InstanceTransform[],
  options: MeshBuildOptions = {},
): InstancedMesh | null {
  if (transforms.length === 0) {
    return null;
  }
  const instancedMesh = tracker.createInstancedMesh(
    geometry,
    material,
    transforms.length,
    options,
  );
  const matrixHost = new Object3D();
  for (let itemIndex = 0; itemIndex < transforms.length; itemIndex += 1) {
    const transform = transforms[itemIndex];
    matrixHost.position.set(
      transform.position[0],
      transform.position[1],
      transform.position[2],
    );
    if (transform.rotation) {
      matrixHost.rotation.set(
        transform.rotation[0],
        transform.rotation[1],
        transform.rotation[2],
      );
    } else {
      matrixHost.rotation.set(0, 0, 0);
    }
    if (transform.scale) {
      matrixHost.scale.set(
        transform.scale[0],
        transform.scale[1],
        transform.scale[2],
      );
    } else {
      matrixHost.scale.set(1, 1, 1);
    }
    matrixHost.updateMatrix();
    instancedMesh.setMatrixAt(itemIndex, matrixHost.matrix);
  }
  instancedMesh.instanceMatrix.needsUpdate = true;
  instancedMesh.computeBoundingBox();
  instancedMesh.computeBoundingSphere();
  parent.add(instancedMesh);
  return instancedMesh;
}

export function addRoundedParts(
  parent: Object3D,
  tracker: ModelResourceTracker,
  parts: readonly RoundedPartSpec[],
): void {
  for (const part of parts) {
    const geometry = tracker.trackGeometry(
      createRoundedBoxGeometry(
        part.size[0],
        part.size[1],
        part.size[2],
        part.bevel?.[0],
        part.bevel?.[1],
      ),
    );
    parent.add(
      tracker.createMesh(geometry, part.material, {
        name: part.name,
        position: part.position,
        rotation: part.rotation,
        castShadow: part.castShadow,
        receiveShadow: part.receiveShadow,
      }),
    );
  }
}

export function addInstancedBoxes(
  parent: Object3D,
  tracker: ModelResourceTracker,
  material: Material,
  spec: InstancedBoxSpec,
  transforms: readonly InstanceTransform[],
): InstancedMesh | null {
  if (transforms.length === 0) {
    return null;
  }
  const createGeometry = () =>
    createRoundedBoxGeometry(
      spec.size[0],
      spec.size[1],
      spec.size[2],
      spec.bevel?.[0],
      spec.bevel?.[1],
    );
  const geometry = spec.geometryKey
    ? tracker.getSharedGeometry(spec.geometryKey, createGeometry)
    : tracker.trackGeometry(createGeometry());
  return addInstancedGeometry(parent, tracker, geometry, material, transforms, {
    name: spec.name,
    castShadow: spec.castShadow,
    receiveShadow: spec.receiveShadow,
  });
}

export function addInstancedCylinders(
  parent: Object3D,
  tracker: ModelResourceTracker,
  material: Material,
  spec: InstancedCylinderSpec,
  transforms: readonly InstanceTransform[],
): InstancedMesh | null {
  if (transforms.length === 0) {
    return null;
  }
  const createGeometry = () =>
    new CylinderGeometry(
      spec.radiusTop,
      spec.radiusBottom,
      spec.height,
      spec.radialSegments ?? 10,
    );
  const geometry = spec.geometryKey
    ? tracker.getSharedGeometry(spec.geometryKey, createGeometry)
    : tracker.trackGeometry(createGeometry());
  return addInstancedGeometry(parent, tracker, geometry, material, transforms, {
    name: spec.name,
    castShadow: spec.castShadow,
    receiveShadow: spec.receiveShadow,
  });
}

export function addInstancedLouverSlats(
  parent: Object3D,
  tracker: ModelResourceTracker,
  material: Material,
  spec: LouverSlatSpec,
  transforms: readonly InstanceTransform[],
): InstancedMesh | null {
  return addInstancedBoxes(
    parent,
    tracker,
    material,
    {
      size: spec.size,
      bevel: spec.bevel,
      geometryKey: spec.geometryKey,
      name: spec.name,
      castShadow: spec.castShadow ?? false,
      receiveShadow: spec.receiveShadow,
    },
    transforms,
  );
}

export function buildExtrudedProfile(
  tracker: ModelResourceTracker,
  palette: HardwareMaterialPalette,
  keyPrefix: string,
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  primaryAxis: "x" | "y" | "z",
  options: ExtrudedProfileOptions = {},
): Group {
  const profileGroup = new Group();
  if (options.name) {
    profileGroup.name = options.name;
  }

  const cornerRadius = options.cornerRadius ?? 0.0022;
  const slotWidth = options.slotWidth ?? 0.0052;
  const slotDepth = options.slotDepth ?? 0.002;
  const insetMargin = options.insetMargin ?? 0.004;
  const halfFaceInset = 0.0004;

  const railGeometry = tracker.getSharedGeometry(`${keyPrefix}:body`, () =>
    createRoundedBoxGeometry(sizeX, sizeY, sizeZ, cornerRadius, 2),
  );
  profileGroup.add(tracker.createMesh(railGeometry, palette.brushedAluminum));

  let slotSpec: InstancedBoxSpec;
  let slotTransforms: InstanceTransform[];

  if (primaryAxis === "z") {
    slotSpec = {
      size: [slotWidth, slotDepth, sizeZ - insetMargin],
      bevel: [0.0006, 2],
      geometryKey: `${keyPrefix}:slot`,
      castShadow: false,
    };
    slotTransforms = [
      { position: [0, -(sizeY / 2 - halfFaceInset), 0] },
      { position: [0, sizeY / 2 - halfFaceInset, 0] },
      {
        position: [-(sizeX / 2 - halfFaceInset), 0, 0],
        rotation: [0, 0, Math.PI / 2],
      },
      {
        position: [sizeX / 2 - halfFaceInset, 0, 0],
        rotation: [0, 0, Math.PI / 2],
      },
    ];
  } else if (primaryAxis === "y") {
    slotSpec = {
      size: [slotWidth, sizeY - insetMargin, slotDepth],
      bevel: [0.0006, 2],
      geometryKey: `${keyPrefix}:slot`,
      castShadow: false,
    };
    slotTransforms = [
      { position: [0, 0, -(sizeZ / 2 - halfFaceInset)] },
      { position: [0, 0, sizeZ / 2 - halfFaceInset] },
      {
        position: [-(sizeX / 2 - halfFaceInset), 0, 0],
        rotation: [0, Math.PI / 2, 0],
      },
      {
        position: [sizeX / 2 - halfFaceInset, 0, 0],
        rotation: [0, Math.PI / 2, 0],
      },
    ];
  } else {
    slotSpec = {
      size: [sizeX - insetMargin, slotDepth, slotWidth],
      bevel: [0.0006, 2],
      geometryKey: `${keyPrefix}:slot`,
      castShadow: false,
    };
    slotTransforms = [
      { position: [0, -(sizeY / 2 - halfFaceInset), 0] },
      { position: [0, sizeY / 2 - halfFaceInset, 0] },
      {
        position: [0, 0, -(sizeZ / 2 - halfFaceInset)],
        rotation: [Math.PI / 2, 0, 0],
      },
      {
        position: [0, 0, sizeZ / 2 - halfFaceInset],
        rotation: [Math.PI / 2, 0, 0],
      },
    ];
  }

  addInstancedBoxes(
    profileGroup,
    tracker,
    palette.recessShadow,
    slotSpec,
    slotTransforms,
  );

  return profileGroup;
}
