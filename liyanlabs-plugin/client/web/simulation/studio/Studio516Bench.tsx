import { useEffect, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Group, type BufferGeometry } from "three";
import {
  createStudioMaterialSet,
  updateMaterialSetAnisotropy,
  type StudioMaterialSet,
} from "./studio516Materials";
import { appendBenchAccessories } from "./studio516BenchAccessories";
import {
  STUDIO_516_DIMENSIONS,
  STUDIO_516_ROOM_BOUNDS,
} from "./studio516BenchConstants";
import {
  appendBenchStructure,
  type BenchStructureSharedBuckets,
} from "./studio516BenchStructure";
import { GeometryBatchCollector } from "./studio516GeometryBatch";
import type { Vec3Tuple } from "./studioConfig";

export { STUDIO_516_DIMENSIONS, STUDIO_516_ROOM_BOUNDS };

const DEFAULT_POSITION: Vec3Tuple = [0, 0, 0];
const DEFAULT_ROTATION: Vec3Tuple = [0, 0, 0];

export class Studio516BenchGroup extends Group {
  private readonly ownedGeometries: Set<BufferGeometry>;
  private disposed = false;

  constructor(geometries: Set<BufferGeometry>) {
    super();
    this.name = "studio516_bench";
    this.ownedGeometries = geometries;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const geometry of this.ownedGeometries) {
      geometry.dispose();
    }
    this.ownedGeometries.clear();
  }
}

export function buildStudio516BenchGroup(
  materials: StudioMaterialSet,
): Studio516BenchGroup {
  const geometries = new Set<BufferGeometry>();
  const root = new Studio516BenchGroup(geometries);

  const structureGroup = new Group();
  structureGroup.name = "studio516_bench_structure";
  root.add(structureGroup);

  const hardwareGroup = new Group();
  hardwareGroup.name = "studio516_bench_hardware";
  root.add(hardwareGroup);

  const sharedBuckets: BenchStructureSharedBuckets = {
    brushedAluminum: {
      name: "studio516_brushed_aluminum",
      material: materials.brushedAluminum,
      castShadow: true,
      parent: hardwareGroup,
    },
    darkAnodized: {
      name: "studio516_dark_anodized",
      material: materials.darkAnodized,
      castShadow: true,
      parent: hardwareGroup,
    },
  };

  const batch = new GeometryBatchCollector();
  appendBenchStructure(batch, structureGroup, materials, sharedBuckets);
  appendBenchAccessories(
    batch,
    hardwareGroup,
    materials,
    geometries,
    sharedBuckets,
  );
  batch.finalize(geometries);

  root.updateMatrixWorld(true);
  return root;
}

export interface Studio516BenchProps {
  materials?: StudioMaterialSet;
  maxAnisotropy?: number;
  position?: Vec3Tuple;
  rotation?: Vec3Tuple;
}

interface MountedBenchResources {
  ownedMaterials: StudioMaterialSet | null;
  benchGroup: Studio516BenchGroup;
}

export function Studio516Bench({
  materials,
  maxAnisotropy = 4,
  position = DEFAULT_POSITION,
  rotation = DEFAULT_ROTATION,
}: Studio516BenchProps) {
  const { invalidate } = useThree();
  const anisotropyRef = useRef(maxAnisotropy);
  anisotropyRef.current = maxAnisotropy;
  const [resources, setResources] = useState<MountedBenchResources | null>(
    null,
  );

  useEffect(() => {
    const ownedMaterials = materials
      ? null
      : createStudioMaterialSet({ maxAnisotropy: anisotropyRef.current });
    const activeMaterials = materials ?? ownedMaterials;
    if (!activeMaterials) {
      return undefined;
    }
    const benchGroup = buildStudio516BenchGroup(activeMaterials);
    const created: MountedBenchResources = {
      ownedMaterials,
      benchGroup,
    };
    setResources(created);
    invalidate();
    return () => {
      benchGroup.dispose();
      ownedMaterials?.dispose();
      setResources((current) => (current === created ? null : current));
    };
  }, [materials, invalidate]);

  useEffect(() => {
    if (!resources?.ownedMaterials) {
      return;
    }
    if (updateMaterialSetAnisotropy(resources.ownedMaterials, maxAnisotropy)) {
      invalidate();
    }
  }, [resources, maxAnisotropy, invalidate]);

  if (!resources) {
    return null;
  }

  return (
    <primitive
      object={resources.benchGroup}
      position={position}
      rotation={rotation}
      dispose={null}
    />
  );
}
