import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import type { SimulationEntitySource } from "../../shared/core/simulationSelection";
import { cameraPoseFor, type SimulationCameraView } from "./simulationGeometry";
export type { SimulationCameraView } from "./simulationGeometry";

export function resolveCameraBoxCollision(
  position: Vector3,
  target: Vector3,
  bounds: Iterable<Box3>,
  clearance = 0.06,
): boolean {
  let dirX = position.x - target.x;
  let dirY = position.y - target.y;
  let dirZ = position.z - target.z;
  const length = Math.hypot(dirX, dirY, dirZ);
  if (length < 1e-8) {
    dirX = 0;
    dirY = 0;
    dirZ = 1;
  } else {
    dirX /= length;
    dirY /= length;
    dirZ /= length;
  }

  let moved = false;
  for (let pass = 0; pass < 4; pass += 1) {
    let passMoved = false;
    for (const box of bounds) {
      if (!box.containsPoint(position)) continue;
      let exitDistance = Number.POSITIVE_INFINITY;
      if (dirX > 1e-8) {
        exitDistance = Math.min(exitDistance, (box.max.x - position.x) / dirX);
      } else if (dirX < -1e-8) {
        exitDistance = Math.min(exitDistance, (box.min.x - position.x) / dirX);
      }
      if (dirY > 1e-8) {
        exitDistance = Math.min(exitDistance, (box.max.y - position.y) / dirY);
      } else if (dirY < -1e-8) {
        exitDistance = Math.min(exitDistance, (box.min.y - position.y) / dirY);
      }
      if (dirZ > 1e-8) {
        exitDistance = Math.min(exitDistance, (box.max.z - position.z) / dirZ);
      } else if (dirZ < -1e-8) {
        exitDistance = Math.min(exitDistance, (box.min.z - position.z) / dirZ);
      }
      if (Number.isFinite(exitDistance)) {
        const pushDistance = Math.max(0, exitDistance) + clearance;
        position.x += dirX * pushDistance;
        position.y += dirY * pushDistance;
        position.z += dirZ * pushDistance;
        moved = true;
        passMoved = true;
      }
    }
    if (!passMoved) break;
  }
  return moved;
}

export function SimulationCamera({
  room,
  entities,
  liveTwins = [],
  selectedId,
  selectedSource = null,
  view,
  viewRevision,
  reducedMotion,
}: {
  room: import("../../shared/core/environmentAsset").RoomLayout;
  entities: readonly SimulationDisplayEntity[];
  liveTwins?: readonly SimulationDisplayEntity[];
  selectedId: string | null;
  selectedSource?: SimulationEntitySource | null;
  view: SimulationCameraView;
  viewRevision: number;
  reducedMotion: boolean;
}) {
  const { camera, gl, scene, invalidate, set, get } = useThree();
  const controls = useRef<OrbitControls | null>(null),
    transition = useRef<ReturnType<typeof cameraPoseFor> | null>(null),
    initialized = useRef(false);
  const latestScene = useRef({
    entities,
    liveTwins,
    selectedId,
    selectedSource,
  });
  latestScene.current = { entities, liveTwins, selectedId, selectedSource };
  useEffect(() => {
    const orbit = new OrbitControls(camera, gl.domElement);
    controls.current = orbit;
    set({ controls: orbit });
    orbit.maxPolarAngle = Math.PI / 2 - 0.04;
    orbit.minPolarAngle = 0.001;
    orbit.enablePan = true;
    orbit.dampingFactor = 0.09;
    const cancel = () => {
      transition.current = null;
    };
    orbit.addEventListener("start", cancel);
    const changed = () => invalidate();
    orbit.addEventListener("change", changed);
    return () => {
      orbit.removeEventListener("start", cancel);
      orbit.removeEventListener("change", changed);
      orbit.dispose();
      controls.current = null;
      if (get().controls === orbit) set({ controls: null });
    };
  }, [camera, gl.domElement, invalidate, set, get]);
  useEffect(() => {
    if (controls.current) controls.current.enableDamping = !reducedMotion;
  }, [reducedMotion]);
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera) || !controls.current) return;
    const pose = cameraPoseFor(
      latestScene.current.entities,
      latestScene.current.selectedId,
      view,
      camera.aspect,
      room,
      latestScene.current.liveTwins,
      latestScene.current.selectedSource,
    );
    camera.fov = pose.fov;
    camera.near = pose.near;
    camera.far = pose.far;
    camera.updateProjectionMatrix();
    controls.current.minDistance = 0.15;
    controls.current.maxDistance = Math.max(20, pose.distance * 2.5);
    if (reducedMotion || !initialized.current) {
      camera.position.copy(pose.position);
      controls.current.target.copy(pose.target);
      controls.current.update();
      transition.current = null;
    } else transition.current = pose;
    initialized.current = true;
    invalidate();
  }, [view, viewRevision, camera, reducedMotion, invalidate, room]);
  useFrame((_, delta) => {
    const orbit = controls.current;
    if (!orbit) return;
    const pose = transition.current;
    if (pose) {
      const step = 1 - Math.exp(-Math.min(delta, 0.1) * 7);
      camera.position.lerp(pose.position, step);
      orbit.target.lerp(pose.target, step);
      if (
        camera.position.distanceTo(pose.position) < 0.005 &&
        orbit.target.distanceTo(pose.target) < 0.005
      ) {
        camera.position.copy(pose.position);
        orbit.target.copy(pose.target);
        transition.current = null;
      } else {
        invalidate();
      }
    }
    orbit.update();
    const bounds: Set<Box3> | undefined = scene.userData.instrumentBounds;
    if (!bounds) return;
    if (resolveCameraBoxCollision(camera.position, orbit.target, bounds)) {
      invalidate();
    }
  });
  return null;
}
