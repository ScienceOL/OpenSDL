import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  TopologyRadarRings,
  TopologyViewPreset,
} from "../laboratoryTopologyLayout";

const CAMERA_FOV_DEGREES = 42;
const MIN_POLAR_ANGLE = 0.08;
const MAX_POLAR_ANGLE = Math.PI * 0.485;
const MIN_CAMERA_DISTANCE = 85;
const BASE_MAX_CAMERA_DISTANCE = 640;
const VIEW_TRANSITION_MS = 520;
const ZOOM_TRANSITION_MS = 240;

interface CameraTransition {
  readonly startSpherical: THREE.Spherical;
  readonly endSpherical: THREE.Spherical;
  readonly deltaTheta: number;
  readonly endPosition: THREE.Vector3;
  readonly startTarget: THREE.Vector3;
  readonly endTarget: THREE.Vector3;
  readonly startTimeMs: number;
  readonly durationMs: number;
}

export interface TopologyCameraRigCallbacks {
  readonly onInteractionStart: () => void;
  readonly onInteractionEnd: () => void;
  readonly onUserControlChange: () => void;
}

export interface TopologyCameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly hasActiveTransition: boolean;
  snapPose(position: THREE.Vector3, target: THREE.Vector3): void;
  moveTo(
    position: THREE.Vector3,
    target: THREE.Vector3,
    durationMs: number,
    allowAnimation: boolean,
  ): boolean;
  applyPreset(
    rings: TopologyRadarRings,
    preset: TopologyViewPreset,
    width: number,
    height: number,
    animate: boolean,
    allowAnimation: boolean,
  ): boolean;
  zoomBy(
    factor: number,
    rings: TopologyRadarRings,
    animate: boolean,
    allowAnimation: boolean,
  ): boolean;
  stepTransition(timestampMs: number): void;
  setAnimationMode(shouldAnimate: boolean): void;
  syncBounds(rings: TopologyRadarRings): void;
  resize(width: number, height: number): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

export function computeMaxCameraDistance(rings: TopologyRadarRings): number {
  return Math.max(BASE_MAX_CAMERA_DISTANCE, Math.ceil(rings.outerRadius * 4.8));
}

export function computePresetCameraPose(
  rings: TopologyRadarRings,
  preset: TopologyViewPreset,
  width: number,
  height: number,
): {
  readonly position: THREE.Vector3;
  readonly target: THREE.Vector3;
} {
  const aspect = width > 0 && height > 0 ? width / height : 16 / 9;
  const narrowFactor =
    aspect < 1.25 ? Math.min(1.42, 1.25 / Math.max(0.55, aspect)) : 1;
  const scale = Math.max(0.88, rings.outerRadius / 162) * narrowFactor;
  if (preset === "top") {
    const topY = Math.round(360 * scale);
    const targetY = 2;
    const minSafeZ =
      Math.ceil((topY - targetY) * Math.tan(MIN_POLAR_ANGLE)) + 4;
    return {
      position: new THREE.Vector3(0, topY, minSafeZ),
      target: new THREE.Vector3(0, targetY, 0),
    };
  }
  return {
    position: new THREE.Vector3(
      0,
      Math.round(182 * scale),
      Math.round(272 * scale),
    ),
    target: new THREE.Vector3(0, 2, 12),
  };
}

function easeOutCubic(progress: number): number {
  const inverted = 1 - progress;
  return 1 - inverted * inverted * inverted;
}

function shortestAngleDelta(startAngle: number, endAngle: number): number {
  const fullCircle = Math.PI * 2;
  let delta = (endAngle - startAngle) % fullCircle;
  if (delta > Math.PI) delta -= fullCircle;
  if (delta < -Math.PI) delta += fullCircle;
  return delta;
}

export function createTopologyCameraRig(options: {
  readonly canvas: HTMLCanvasElement;
  readonly initialRings: TopologyRadarRings;
  readonly initialShouldAnimate: boolean;
  readonly callbacks: TopologyCameraRigCallbacks;
}): TopologyCameraRig {
  const { canvas, initialRings, initialShouldAnimate, callbacks } = options;
  const initialMaxDistance = computeMaxCameraDistance(initialRings);
  const camera = new THREE.PerspectiveCamera(
    CAMERA_FOV_DEGREES,
    16 / 9,
    1,
    Math.max(2400, initialMaxDistance * 2.5),
  );
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = initialShouldAnimate;
  controls.dampingFactor = 0.08;
  controls.enablePan = true;
  controls.rotateSpeed = 0.7;
  controls.zoomSpeed = 0.9;
  controls.maxPolarAngle = MAX_POLAR_ANGLE;
  controls.minPolarAngle = MIN_POLAR_ANGLE;
  controls.minDistance = MIN_CAMERA_DISTANCE;
  controls.maxDistance = initialMaxDistance;

  const scratchSpherical = new THREE.Spherical();
  const scratchOffset = new THREE.Vector3();
  let activeTransition: CameraTransition | null = null;
  let suppressControlChange = false;

  const updateControlsSilently = () => {
    suppressControlChange = true;
    try {
      controls.update();
    } finally {
      suppressControlChange = false;
    }
  };

  const withDampingDisabled = (action: () => void) => {
    const previousDamping = controls.enableDamping;
    controls.enableDamping = false;
    try {
      action();
    } finally {
      controls.enableDamping = previousDamping;
    }
  };

  const snapPose = (position: THREE.Vector3, target: THREE.Vector3) => {
    const nextPosition = position.clone();
    const nextTarget = target.clone();
    withDampingDisabled(() => {
      updateControlsSilently();
      camera.position.copy(nextPosition);
      controls.target.copy(nextTarget);
      updateControlsSilently();
    });
  };

  const moveTo = (
    position: THREE.Vector3,
    target: THREE.Vector3,
    durationMs: number,
    allowAnimation: boolean,
  ): boolean => {
    if (durationMs <= 0 || !allowAnimation) {
      activeTransition = null;
      snapPose(position, target);
      return true;
    }
    snapPose(camera.position.clone(), controls.target.clone());
    const startTarget = controls.target.clone();
    const endTarget = target.clone();
    const startOffset = camera.position.clone().sub(startTarget);
    const endOffset = position.clone().sub(endTarget);
    const startSpherical = new THREE.Spherical().setFromVector3(startOffset);
    const endSpherical = new THREE.Spherical().setFromVector3(endOffset);
    activeTransition = {
      startSpherical,
      endSpherical,
      deltaTheta: shortestAngleDelta(startSpherical.theta, endSpherical.theta),
      endPosition: position.clone(),
      startTarget,
      endTarget,
      startTimeMs: performance.now(),
      durationMs,
    };
    return false;
  };

  const handleControlsStart = () => {
    activeTransition = null;
    callbacks.onInteractionStart();
  };

  const handleControlsEnd = () => {
    callbacks.onInteractionEnd();
  };

  const handleControlsChange = () => {
    if (suppressControlChange) return;
    callbacks.onUserControlChange();
  };

  controls.addEventListener("start", handleControlsStart);
  controls.addEventListener("end", handleControlsEnd);
  controls.addEventListener("change", handleControlsChange);

  return {
    camera,
    controls,
    get hasActiveTransition() {
      return activeTransition !== null;
    },
    snapPose,
    moveTo,
    applyPreset(rings, preset, width, height, animate, allowAnimation) {
      const pose = computePresetCameraPose(rings, preset, width, height);
      return moveTo(
        pose.position,
        pose.target,
        animate ? VIEW_TRANSITION_MS : 0,
        allowAnimation,
      );
    },
    zoomBy(factor, rings, animate, allowAnimation) {
      if (factor <= 0) return false;
      const baseTarget = activeTransition
        ? activeTransition.endTarget
        : controls.target;
      const basePosition = activeTransition
        ? activeTransition.endPosition
        : camera.position;
      const target = baseTarget.clone();
      const offset = basePosition.clone().sub(target);
      const currentDistance = offset.length();
      if (currentDistance <= 0.001) return false;
      const nextDistance = Math.min(
        computeMaxCameraDistance(rings),
        Math.max(MIN_CAMERA_DISTANCE, currentDistance * factor),
      );
      offset.multiplyScalar(nextDistance / currentDistance);
      const nextPosition = target.clone().add(offset);
      return moveTo(
        nextPosition,
        target,
        animate ? ZOOM_TRANSITION_MS : 0,
        allowAnimation,
      );
    },
    stepTransition(timestampMs) {
      if (activeTransition) {
        const elapsed = Math.max(0, timestampMs - activeTransition.startTimeMs);
        const ratio = Math.min(1, elapsed / activeTransition.durationMs);
        const eased = easeOutCubic(ratio);
        const radius =
          activeTransition.startSpherical.radius +
          (activeTransition.endSpherical.radius -
            activeTransition.startSpherical.radius) *
            eased;
        const rawPhi =
          activeTransition.startSpherical.phi +
          (activeTransition.endSpherical.phi -
            activeTransition.startSpherical.phi) *
            eased;
        const clampedPhi = Math.min(
          controls.maxPolarAngle,
          Math.max(MIN_POLAR_ANGLE, rawPhi),
        );
        const theta =
          activeTransition.startSpherical.theta +
          activeTransition.deltaTheta * eased;
        scratchSpherical.set(radius, clampedPhi, theta);
        controls.target.lerpVectors(
          activeTransition.startTarget,
          activeTransition.endTarget,
          eased,
        );
        scratchOffset.setFromSpherical(scratchSpherical);
        camera.position.copy(controls.target).add(scratchOffset);
        if (ratio >= 1) {
          activeTransition = null;
        }
        withDampingDisabled(updateControlsSilently);
      } else {
        controls.update();
      }
    },
    setAnimationMode(shouldAnimate) {
      if (!shouldAnimate) {
        if (activeTransition) {
          const destinationPosition = activeTransition.endPosition;
          const destinationTarget = activeTransition.endTarget;
          activeTransition = null;
          snapPose(destinationPosition, destinationTarget);
        } else {
          snapPose(camera.position.clone(), controls.target.clone());
        }
      }
      controls.enableDamping = shouldAnimate;
    },
    syncBounds(rings) {
      const nextMaxDistance = computeMaxCameraDistance(rings);
      controls.maxDistance = nextMaxDistance;
      const nextFar = Math.max(2400, nextMaxDistance * 2.5);
      if (camera.far !== nextFar) {
        camera.far = nextFar;
        camera.updateProjectionMatrix();
      }
    },
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    setEnabled(enabled) {
      if (!enabled) {
        activeTransition = null;
      }
      controls.enabled = enabled;
    },
    dispose() {
      activeTransition = null;
      controls.removeEventListener("start", handleControlsStart);
      controls.removeEventListener("end", handleControlsEnd);
      controls.removeEventListener("change", handleControlsChange);
      controls.dispose();
    },
  };
}
