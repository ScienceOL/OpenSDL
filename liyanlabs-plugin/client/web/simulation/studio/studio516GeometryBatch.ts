import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Group,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Vec3Tuple } from "./studioConfig";

export interface BatchBucketSpec {
  name: string;
  material: Material;
  castShadow: boolean;
  parent: Group;
}

interface BatchBucket extends BatchBucketSpec {
  geometries: BufferGeometry[];
}

const UNIT_SCALE = new Vector3(1, 1, 1);
const ALLOWED_ATTRIBUTES = new Set(["position", "normal", "uv"]);

export function composeTransformMatrix(
  position: Vec3Tuple,
  rotation?: Vec3Tuple,
): Matrix4 {
  const translation = new Vector3(position[0], position[1], position[2]);
  const quaternion = rotation
    ? new Quaternion().setFromEuler(
        new Euler(rotation[0], rotation[1], rotation[2], "XYZ"),
      )
    : new Quaternion();
  return new Matrix4().compose(translation, quaternion, UNIT_SCALE);
}

function normalizeGeometryForMerge(
  source: BufferGeometry,
  matrix: Matrix4,
): BufferGeometry {
  const normalized = source.index ? source.toNonIndexed() : source.clone();
  for (const attributeName of Object.keys(normalized.attributes)) {
    if (!ALLOWED_ATTRIBUTES.has(attributeName)) {
      normalized.deleteAttribute(attributeName);
    }
  }
  if (!normalized.attributes.normal) {
    normalized.computeVertexNormals();
  }
  if (!normalized.attributes.uv) {
    const vertexCount = normalized.attributes.position.count;
    normalized.setAttribute(
      "uv",
      new BufferAttribute(new Float32Array(vertexCount * 2), 2),
    );
  }
  normalized.clearGroups();
  normalized.applyMatrix4(matrix);
  return normalized;
}

export class GeometryBatchCollector {
  private readonly buckets = new Map<string, BatchBucket>();

  private getOrCreateBucket(key: string, spec: BatchBucketSpec): BatchBucket {
    const existing = this.buckets.get(key);
    if (existing) {
      return existing;
    }
    const created: BatchBucket = {
      ...spec,
      geometries: [],
    };
    this.buckets.set(key, created);
    return created;
  }

  addGeometry(
    key: string,
    spec: BatchBucketSpec,
    source: BufferGeometry,
    matrix: Matrix4,
  ): void {
    const bucket = this.getOrCreateBucket(key, spec);
    bucket.geometries.push(normalizeGeometryForMerge(source, matrix));
    source.dispose();
  }

  addBox(
    key: string,
    spec: BatchBucketSpec,
    size: Vec3Tuple,
    position: Vec3Tuple,
    rotation?: Vec3Tuple,
    parentMatrix?: Matrix4,
  ): void {
    const localMatrix = composeTransformMatrix(position, rotation);
    const finalMatrix = parentMatrix
      ? new Matrix4().multiplyMatrices(parentMatrix, localMatrix)
      : localMatrix;
    this.addGeometry(
      key,
      spec,
      new BoxGeometry(size[0], size[1], size[2]),
      finalMatrix,
    );
  }

  addCylinder(
    key: string,
    spec: BatchBucketSpec,
    radiusTop: number,
    radiusBottom: number,
    height: number,
    radialSegments: number,
    position: Vec3Tuple,
    rotation?: Vec3Tuple,
    parentMatrix?: Matrix4,
  ): void {
    const localMatrix = composeTransformMatrix(position, rotation);
    const finalMatrix = parentMatrix
      ? new Matrix4().multiplyMatrices(parentMatrix, localMatrix)
      : localMatrix;
    this.addGeometry(
      key,
      spec,
      new CylinderGeometry(radiusTop, radiusBottom, height, radialSegments),
      finalMatrix,
    );
  }

  finalize(ownedGeometries: Set<BufferGeometry>): void {
    for (const bucket of this.buckets.values()) {
      if (bucket.geometries.length === 0) {
        continue;
      }
      let finalGeometry: BufferGeometry;
      if (bucket.geometries.length === 1) {
        finalGeometry = bucket.geometries[0];
      } else {
        const merged = mergeGeometries(bucket.geometries, false);
        for (const sourceGeometry of bucket.geometries) {
          sourceGeometry.dispose();
        }
        if (!merged) {
          throw new Error(
            `Failed to merge geometries for studio516 bucket ${bucket.name}`,
          );
        }
        finalGeometry = merged;
      }
      finalGeometry.computeBoundingBox();
      finalGeometry.computeBoundingSphere();
      ownedGeometries.add(finalGeometry);

      const mesh = new Mesh(finalGeometry, bucket.material);
      mesh.name = bucket.name;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = true;
      bucket.parent.add(mesh);
    }
    this.buckets.clear();
  }
}

export function createOpticalBreadboardGeometry(
  width: number,
  height: number,
  depth: number,
): BufferGeometry {
  const indexedBox = new BoxGeometry(width, height, depth);
  const source = indexedBox.toNonIndexed();
  indexedBox.dispose();

  const faceOrder = [0, 1, 3, 4, 5, 2];
  const verticesPerFace = 6;
  const totalVertices = faceOrder.length * verticesPerFace;

  const sourcePos = source.attributes.position.array;
  const sourceNorm = source.attributes.normal.array;
  const sourceUv = source.attributes.uv.array;

  const nextPos = new Float32Array(totalVertices * 3);
  const nextNorm = new Float32Array(totalVertices * 3);
  const nextUv = new Float32Array(totalVertices * 2);

  for (let orderIndex = 0; orderIndex < faceOrder.length; orderIndex += 1) {
    const faceIndex = faceOrder[orderIndex];
    const srcVertOffset = faceIndex * verticesPerFace;
    const dstVertOffset = orderIndex * verticesPerFace;
    for (let vertIndex = 0; vertIndex < verticesPerFace; vertIndex += 1) {
      const srcIdx3 = (srcVertOffset + vertIndex) * 3;
      const dstIdx3 = (dstVertOffset + vertIndex) * 3;
      nextPos[dstIdx3] = sourcePos[srcIdx3];
      nextPos[dstIdx3 + 1] = sourcePos[srcIdx3 + 1];
      nextPos[dstIdx3 + 2] = sourcePos[srcIdx3 + 2];
      nextNorm[dstIdx3] = sourceNorm[srcIdx3];
      nextNorm[dstIdx3 + 1] = sourceNorm[srcIdx3 + 1];
      nextNorm[dstIdx3 + 2] = sourceNorm[srcIdx3 + 2];

      const srcIdx2 = (srcVertOffset + vertIndex) * 2;
      const dstIdx2 = (dstVertOffset + vertIndex) * 2;
      nextUv[dstIdx2] = sourceUv[srcIdx2];
      nextUv[dstIdx2 + 1] = sourceUv[srcIdx2 + 1];
    }
  }

  source.dispose();

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(nextPos, 3));
  geometry.setAttribute("normal", new BufferAttribute(nextNorm, 3));
  geometry.setAttribute("uv", new BufferAttribute(nextUv, 2));
  geometry.addGroup(0, 30, 0);
  geometry.addGroup(30, 6, 1);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
