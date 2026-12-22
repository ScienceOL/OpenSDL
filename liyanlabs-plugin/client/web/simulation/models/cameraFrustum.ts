import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  MeshBasicMaterial,
} from "three";
import type { ModelResourceTracker } from "./types";

export function buildCameraFrustum(
  tracker: ModelResourceTracker,
  accentHex: number,
  length: number,
  farWidth: number,
  farHeight: number,
  originZ: number,
): Group {
  const frustumGroup = new Group();
  frustumGroup.name = "camera-fov-frustum";
  frustumGroup.userData.excludeFromContactShadows = true;

  const halfWidth = farWidth / 2;
  const halfHeight = farHeight / 2;
  const tipZ = originZ;
  const farZ = originZ + length;

  const facePositions = new Float32Array([
    0,
    0,
    tipZ,
    -halfWidth,
    halfHeight,
    farZ,
    halfWidth,
    halfHeight,
    farZ,
    0,
    0,
    tipZ,
    halfWidth,
    halfHeight,
    farZ,
    halfWidth,
    -halfHeight,
    farZ,
    0,
    0,
    tipZ,
    halfWidth,
    -halfHeight,
    farZ,
    -halfWidth,
    -halfHeight,
    farZ,
    0,
    0,
    tipZ,
    -halfWidth,
    -halfHeight,
    farZ,
    -halfWidth,
    halfHeight,
    farZ,
  ]);
  const faceGeometry = tracker.trackGeometry(new BufferGeometry());
  faceGeometry.setAttribute("position", new BufferAttribute(facePositions, 3));
  faceGeometry.computeVertexNormals();

  const faceMaterial = tracker.trackMaterial(
    new MeshBasicMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: DoubleSide,
    }),
  );
  const faceMesh = tracker.createMesh(faceGeometry, faceMaterial, {
    name: "camera-fov-volume",
    castShadow: false,
    receiveShadow: false,
  });
  frustumGroup.add(faceMesh);

  const edgePositions = new Float32Array([
    0,
    0,
    tipZ,
    -halfWidth,
    halfHeight,
    farZ,
    0,
    0,
    tipZ,
    halfWidth,
    halfHeight,
    farZ,
    0,
    0,
    tipZ,
    halfWidth,
    -halfHeight,
    farZ,
    0,
    0,
    tipZ,
    -halfWidth,
    -halfHeight,
    farZ,
    -halfWidth,
    halfHeight,
    farZ,
    halfWidth,
    halfHeight,
    farZ,
    halfWidth,
    halfHeight,
    farZ,
    halfWidth,
    -halfHeight,
    farZ,
    halfWidth,
    -halfHeight,
    farZ,
    -halfWidth,
    -halfHeight,
    farZ,
    -halfWidth,
    -halfHeight,
    farZ,
    -halfWidth,
    halfHeight,
    farZ,
  ]);
  const edgeGeometry = tracker.trackGeometry(new BufferGeometry());
  edgeGeometry.setAttribute("position", new BufferAttribute(edgePositions, 3));
  const edgeMaterial = tracker.trackMaterial(
    new LineBasicMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    }),
  );
  const edgeLines = new LineSegments(edgeGeometry, edgeMaterial);
  edgeLines.name = "camera-fov-wireframe";
  frustumGroup.add(edgeLines);

  return frustumGroup;
}
