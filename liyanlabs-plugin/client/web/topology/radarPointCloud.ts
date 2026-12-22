import * as THREE from "three";
import type { TopologyRadarRings } from "../laboratoryTopologyLayout";
import {
  createCanvas2d,
  type TopologyDisposableRegistry,
} from "./topologyResources";
import type { TopologyThemePalette } from "./topologyTheme";

export const TOPOLOGY_RING_ELEVATIONS = Object.freeze({
  hub: -1.6,
  worker: -3.2,
  entry: -3.8,
  outer: -4.4,
});

function createSoftDotTexture(
  palette: TopologyThemePalette,
): THREE.CanvasTexture | null {
  const size = 64;
  const created = createCanvas2d(size, size);
  if (!created) return null;
  const { canvas, context } = created;

  const half = size / 2;
  const gradient = context.createRadialGradient(
    half,
    half,
    0,
    half,
    half,
    half,
  );
  gradient.addColorStop(0, palette.pointDotInner);
  gradient.addColorStop(0.32, palette.pointDotMid);
  gradient.addColorStop(0.66, palette.pointDotOuter);
  gradient.addColorStop(1, palette.pointDotEdge);
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export interface RadarPointCloudResult {
  readonly group: THREE.Group;
  readonly pointCount: number;
  tick(deltaSeconds: number): void;
}

export function buildRadarPointCloudBaseplate(
  rings: TopologyRadarRings,
  palette: TopologyThemePalette,
  registry: TopologyDisposableRegistry,
): RadarPointCloudResult {
  const group = new THREE.Group();
  group.name = "opensdl-radar-point-cloud";

  const positions: number[] = [];
  const colors: number[] = [];
  const innerColor = new THREE.Color(palette.pointInnerHex);
  const midColor = new THREE.Color(palette.pointMidHex);
  const outerColor = new THREE.Color(palette.pointOuterHex);
  const deepColor = new THREE.Color(palette.pointDeepHex);
  const workingColor = new THREE.Color();

  const innerCoreRadius = Math.max(14, Math.round(rings.workerRadius * 0.27));
  for (let index = 0; index < 440; index += 1) {
    const angle = (index / 440) * Math.PI * 2;
    const radius = innerCoreRadius + (index % 8) * 1.05;
    const elevationY = -1.6 + Math.sin(angle * 6) * 0.55;
    positions.push(
      Math.cos(angle) * radius,
      elevationY,
      Math.sin(angle) * radius,
    );
    workingColor.copy(innerColor).lerp(midColor, (index % 8) / 8);
    colors.push(workingColor.r, workingColor.g, workingColor.b);
  }

  const ringCount = 18;
  const startRadius = innerCoreRadius + 11;
  const spanRadius = Math.max(40, rings.outerRadius - startRadius);
  const workerRingIndex = Math.round(
    ((rings.workerRadius - startRadius) / spanRadius) * (ringCount - 1),
  );
  const deviceRingIndex = Math.round(
    ((rings.deviceRadius - startRadius) / spanRadius) * (ringCount - 1),
  );

  for (let ringIndex = 0; ringIndex < ringCount; ringIndex += 1) {
    const fraction = ringIndex / (ringCount - 1);
    const radius = startRadius + fraction * spanRadius;
    const pointsInRing = Math.round(96 + fraction * 224);
    const isMajorRing =
      ringIndex === workerRingIndex ||
      ringIndex === deviceRingIndex ||
      ringIndex === ringCount - 1;

    for (let pointIndex = 0; pointIndex < pointsInRing; pointIndex += 1) {
      const theta = (pointIndex / pointsInRing) * Math.PI * 2;
      const waveY =
        -4.5 +
        Math.cos(radius * 0.052) * 2.0 +
        Math.sin(theta * 3 + radius * 0.025) * 1.15 * fraction;
      positions.push(Math.cos(theta) * radius, waveY, Math.sin(theta) * radius);

      if (isMajorRing) {
        workingColor.copy(innerColor).lerp(midColor, 0.35);
        const luminance = palette.dark
          ? 0.9 - fraction * 0.16
          : 0.96 - fraction * 0.1;
        colors.push(
          workingColor.r * luminance,
          workingColor.g * luminance,
          workingColor.b * luminance,
        );
      } else {
        workingColor
          .copy(deepColor)
          .lerp(outerColor, 0.42 + (1 - fraction) * 0.34);
        const luminance = palette.dark
          ? 0.58 - fraction * 0.18
          : 0.85 - fraction * 0.12;
        colors.push(
          workingColor.r * luminance,
          workingColor.g * luminance,
          workingColor.b * luminance,
        );
      }
    }
  }

  const spokeCount = 12;
  const spokeSteps = 44;
  const spokeStart = innerCoreRadius + 5;
  const spokeSpan = Math.max(40, rings.outerRadius - spokeStart);
  for (let spokeIndex = 0; spokeIndex < spokeCount; spokeIndex += 1) {
    const theta = (spokeIndex / spokeCount) * Math.PI * 2;
    for (let stepIndex = 0; stepIndex < spokeSteps; stepIndex += 1) {
      const fraction = stepIndex / (spokeSteps - 1);
      const radius = spokeStart + fraction * spokeSpan;
      const waveY = -4.2 + Math.cos(radius * 0.052) * 2.0;
      positions.push(Math.cos(theta) * radius, waveY, Math.sin(theta) * radius);
      workingColor.copy(innerColor).lerp(deepColor, fraction * 0.72);
      const luminance = palette.dark
        ? 0.74 * (1 - fraction * 0.36)
        : 0.88 * (1 - fraction * 0.25);
      colors.push(
        workingColor.r * luminance,
        workingColor.g * luminance,
        workingColor.b * luminance,
      );
    }
  }

  const pointGeometry = registry.trackGeometry(new THREE.BufferGeometry());
  pointGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  pointGeometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(colors, 3),
  );

  const dotTexture = createSoftDotTexture(palette);
  if (dotTexture) registry.trackTexture(dotTexture);

  const baseOpacity = palette.dark ? 0.9 : 0.76;
  const pointMaterial = registry.trackMaterial(
    new THREE.PointsMaterial({
      size: palette.dark ? 2.95 : 2.6,
      map: dotTexture ?? undefined,
      vertexColors: true,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: palette.additiveBlending
        ? THREE.AdditiveBlending
        : THREE.NormalBlending,
      sizeAttenuation: true,
    }),
  );

  const points = new THREE.Points(pointGeometry, pointMaterial);
  points.renderOrder = 1;

  let elapsedSeconds = 0;
  group.add(points);

  const ringRadii: readonly { readonly radius: number; readonly y: number }[] =
    [
      { radius: innerCoreRadius + 4, y: TOPOLOGY_RING_ELEVATIONS.hub },
      { radius: rings.workerRadius, y: TOPOLOGY_RING_ELEVATIONS.worker },
      { radius: rings.deviceRadius, y: TOPOLOGY_RING_ELEVATIONS.entry },
      { radius: rings.outerRadius, y: TOPOLOGY_RING_ELEVATIONS.outer },
    ];
  const segments = 128;
  for (let index = 0; index < ringRadii.length; index += 1) {
    const ringSpec = ringRadii[index];
    const ringPoints: THREE.Vector3[] = [];
    for (let segmentIndex = 0; segmentIndex < segments; segmentIndex += 1) {
      const angle = (segmentIndex / segments) * Math.PI * 2;
      ringPoints.push(
        new THREE.Vector3(
          Math.cos(angle) * ringSpec.radius,
          ringSpec.y,
          Math.sin(angle) * ringSpec.radius,
        ),
      );
    }
    const ringGeometry = registry.trackGeometry(
      new THREE.BufferGeometry().setFromPoints(ringPoints),
    );
    const ringMaterial = registry.trackMaterial(
      new THREE.LineBasicMaterial({
        color: palette.ringColors[index],
        transparent: true,
        opacity: palette.ringOpacities[index],
        depthWrite: false,
      }),
    );
    const loop = new THREE.LineLoop(ringGeometry, ringMaterial);
    loop.renderOrder = 2;
    group.add(loop);
  }

  return {
    group,
    pointCount: positions.length / 3,
    tick(deltaSeconds: number) {
      const clamped = Math.min(0.05, Math.max(0, deltaSeconds));
      if (clamped <= 0) return;
      elapsedSeconds += clamped;
      points.rotation.y += clamped * 0.048;
      pointMaterial.opacity =
        baseOpacity - 0.04 + Math.sin(elapsedSeconds * 0.95) * 0.05;
    },
  };
}
