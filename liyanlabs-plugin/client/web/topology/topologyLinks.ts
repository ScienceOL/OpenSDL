import * as THREE from "three";
import type { OsdlWorkerOs } from "../../shared/contract";
import type {
  TopologyGraphLink,
  TopologyGraphNode,
  TopologyLineage,
} from "../laboratoryTopologyLayout";
import { createDisposableRegistry } from "./topologyResources";
import {
  resolveWorkerOsAccent,
  type TopologyThemePalette,
} from "./topologyTheme";

const TUBE_SEGMENTS = 36;
const TUBE_RADIAL_SEGMENTS = 8;
const ACTIVE_LINK_OPACITY = 0.72;
const HIGHLIGHTED_LINK_OPACITY = 0.96;
const OFFLINE_LINK_OPACITY = 0.48;
const HIGHLIGHTED_OFFLINE_LINK_OPACITY = 0.68;
const DIMMED_LINK_OPACITY = 0.16;
const WORKER_LINK_RADIUS = 0.78;
const ENTRY_LINK_RADIUS = 0.54;
const WORKER_PULSE_COUNT = 2.0;
const ENTRY_PULSE_COUNT = 1.0;
const WORKER_PULSE_SPEED = 0.38;
const ENTRY_PULSE_SPEED = 0.28;
const HIGHLIGHTED_PULSE_SPEED_SCALE = 1.32;
const ACTIVE_PULSE_INTENSITY = 0.78;
const HIGHLIGHTED_PULSE_INTENSITY = 1.0;
const DARK_ACTIVE_CORE_HEX = "#ffffff";
const LIGHT_ACTIVE_CORE_HEX = "#f8fafc";
const DARK_MUTED_CORE_HEX = "#cbd5e1";
const LIGHT_MUTED_CORE_HEX = "#e2e8f0";
const GOLDEN_RATIO_CONJUGATE = 0.61803398875;

const OPTICAL_LINK_VERTEX_SHADER = `
varying vec2 vUv;
varying vec3 vViewNormal;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const OPTICAL_LINK_FRAGMENT_SHADER = `
uniform vec3 uStartColor;
uniform vec3 uEndColor;
uniform vec3 uCoreColor;
uniform float uOpacity;
uniform float uPulseIntensity;
uniform float uPulseCount;
uniform float uPulsePhase;
uniform float uOnline;
uniform float uHighlighted;
uniform float uDark;

varying vec2 vUv;
varying vec3 vViewNormal;
varying vec3 vViewDir;

void main() {
  float along = clamp(vUv.x, 0.0, 1.0);
  float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));

  float sheath = smoothstep(0.06, 0.84, ndotv);
  float corePower = mix(3.4, 2.2, uHighlighted);
  float innerCore = pow(clamp(ndotv, 0.0001, 1.0), corePower);

  float endFeather =
    smoothstep(0.0, 0.055, along) * (1.0 - smoothstep(0.945, 1.0, along));

  float dashMask = 1.0;
  if (uOnline < 0.5) {
    float dashCycle = fract(along * 16.0);
    dashMask =
      smoothstep(0.08, 0.18, dashCycle) *
      (1.0 - smoothstep(0.58, 0.68, dashCycle));
  }

  vec3 gradientColor = mix(
    uStartColor,
    uEndColor,
    smoothstep(0.04, 0.96, along)
  );

  float baseCoreMix = mix(0.18, 0.34, uDark);
  float highlightedCoreMix = mix(0.26, 0.54, uDark);
  float targetCoreMix = mix(baseCoreMix, highlightedCoreMix, uHighlighted);
  float coreMix = mix(targetCoreMix * 0.42, targetCoreMix, uOnline);
  vec3 fiberColor = mix(gradientColor, uCoreColor, innerCore * coreMix);

  float pulseHead = 0.0;
  float pulseTail = 0.0;
  if (uPulseIntensity > 0.001) {
    float distBehindHead = fract(uPulsePhase - along * uPulseCount);
    float headDist = min(distBehindHead, 1.0 - distBehindHead);
    pulseHead = exp(-headDist * headDist * 260.0);
    pulseTail =
      exp(-distBehindHead * 8.5) * smoothstep(0.0, 0.025, distBehindHead);
  }

  float pulseEnergy = (pulseHead * 1.25 + pulseTail * 0.68) * uPulseIntensity;
  float pulseTintMix = mix(0.30, 0.78, uDark);
  vec3 pulseColor = mix(gradientColor, uCoreColor, pulseTintMix);
  float pulseBlend = clamp(pulseEnergy * mix(0.66, 0.92, uDark), 0.0, 1.0);
  vec3 finalColor = mix(fiberColor, pulseColor, pulseBlend);
  finalColor +=
    uCoreColor *
    pulseHead *
    uPulseIntensity *
    mix(0.22, 0.62, uDark) *
    (0.45 + 0.55 * innerCore);

  float sheathProfile = mix(0.18, 1.0, sheath);
  float highlightAlphaBoost = mix(1.0, 1.14, uHighlighted);
  float pulseAlphaBoost = pulseEnergy * (0.34 + 0.54 * sheath);
  float alpha =
    (sheathProfile * uOpacity * highlightAlphaBoost + pulseAlphaBoost) *
    endFeather *
    dashMask;

  if (alpha < 0.01) {
    discard;
  }

  gl_FragColor = vec4(clamp(finalColor, 0.0, 1.0), clamp(alpha, 0.0, 1.0));
  #include <colorspace_fragment>
}
`;

export type OpticalLinkUniforms = {
  readonly uStartColor: THREE.IUniform<THREE.Color>;
  readonly uEndColor: THREE.IUniform<THREE.Color>;
  readonly uCoreColor: THREE.IUniform<THREE.Color>;
  readonly uOpacity: THREE.IUniform<number>;
  readonly uPulseIntensity: THREE.IUniform<number>;
  readonly uPulseCount: THREE.IUniform<number>;
  readonly uPulsePhase: THREE.IUniform<number>;
  readonly uOnline: THREE.IUniform<number>;
  readonly uHighlighted: THREE.IUniform<number>;
  readonly uDark: THREE.IUniform<number>;
};

interface LinkVisualHandle {
  readonly linkId: string;
  readonly connectionKind: TopologyGraphLink["connectionKind"];
  readonly pulseCount: number;
  readonly basePulseSpeed: number;
  readonly uniforms: OpticalLinkUniforms;
  activePulseSpeed: number;
  activePulseIntensity: number;
  targetKind: TopologyGraphLink["targetKind"];
  sourceWorkerOs: OsdlWorkerOs | undefined;
  targetWorkerOs: OsdlWorkerOs | undefined;
  online: boolean;
}

export interface TopologyLinksStore {
  readonly group: THREE.Group;
  rebuild(
    nodesById: ReadonlyMap<string, TopologyGraphNode>,
    links: readonly TopologyGraphLink[],
    palette: TopologyThemePalette,
    lineage: TopologyLineage | null,
    particlesEnabled: boolean,
  ): void;
  sync(
    nodesById: ReadonlyMap<string, TopologyGraphNode>,
    links: readonly TopologyGraphLink[],
    palette: TopologyThemePalette,
    lineage: TopologyLineage | null,
    particlesEnabled: boolean,
  ): boolean;
  tick(deltaSeconds: number, particlesEnabled: boolean): void;
  dispose(): void;
}

function resolveNodeWorkerOs(
  node: TopologyGraphNode | undefined,
): OsdlWorkerOs | undefined {
  if (node?.kind === "worker") return node.workerOs;
  if (node?.kind === "hub") return node.controlPlaneHost?.workerOs;
  return undefined;
}

function computeLinkPulsePhase(linkId: string, linkIndex: number): number {
  let hash = 2166136261;
  for (let charIndex = 0; charIndex < linkId.length; charIndex += 1) {
    hash ^= linkId.charCodeAt(charIndex);
    hash = Math.imul(hash, 16777619);
  }
  const hashFraction = ((hash >>> 0) % 1000) / 1000;
  return (hashFraction * 0.35 + linkIndex * GOLDEN_RATIO_CONJUGATE) % 1;
}

function buildCurvedPath(
  sourceNode: TopologyGraphNode,
  targetNode: TopologyGraphNode,
  connectionKind: TopologyGraphLink["connectionKind"],
): THREE.QuadraticBezierCurve3 {
  const startPoint = new THREE.Vector3(
    sourceNode.x,
    sourceNode.y,
    sourceNode.z,
  );
  const endPoint = new THREE.Vector3(targetNode.x, targetNode.y, targetNode.z);
  const midpoint = startPoint.clone().add(endPoint).multiplyScalar(0.5);
  const span = startPoint.distanceTo(endPoint);
  const arcLift =
    connectionKind === "hub-to-worker"
      ? Math.max(11, span * 0.19)
      : Math.max(7, span * 0.13);
  midpoint.y += arcLift;
  return new THREE.QuadraticBezierCurve3(startPoint, midpoint, endPoint);
}

function resolveOpticalLinkColors(
  handle: LinkVisualHandle,
  dimmed: boolean,
  palette: TopologyThemePalette,
): {
  readonly startHex: string;
  readonly endHex: string;
  readonly coreHex: string;
} {
  const mutedCoreHex = palette.dark
    ? DARK_MUTED_CORE_HEX
    : LIGHT_MUTED_CORE_HEX;
  if (dimmed) {
    return {
      startHex: palette.dimmedLinkColor,
      endHex: palette.dimmedLinkColor,
      coreHex: mutedCoreHex,
    };
  }
  if (!handle.online) {
    return {
      startHex: palette.offlineLinkColor,
      endHex: palette.offlineLinkColor,
      coreHex: mutedCoreHex,
    };
  }
  const activeCoreHex = palette.dark
    ? DARK_ACTIVE_CORE_HEX
    : LIGHT_ACTIVE_CORE_HEX;
  if (handle.connectionKind === "hub-to-worker") {
    return {
      startHex: palette.hubAccent,
      endHex: resolveWorkerOsAccent(handle.targetWorkerOs, palette),
      coreHex: activeCoreHex,
    };
  }
  const entryTargetHex =
    handle.targetKind === "camera"
      ? palette.cameraLinkColor
      : palette.deviceLinkColor;
  if (handle.connectionKind === "worker-to-entry") {
    return {
      startHex: resolveWorkerOsAccent(handle.sourceWorkerOs, palette),
      endHex: entryTargetHex,
      coreHex: activeCoreHex,
    };
  }
  return {
    startHex: handle.sourceWorkerOs
      ? resolveWorkerOsAccent(handle.sourceWorkerOs, palette)
      : palette.hubAccent,
    endHex: entryTargetHex,
    coreHex: activeCoreHex,
  };
}

function resolveLinkOpacity(
  online: boolean,
  hasLineage: boolean,
  inLineage: boolean,
): number {
  if (hasLineage && !inLineage) {
    return DIMMED_LINK_OPACITY;
  }
  const highlighted = hasLineage && inLineage;
  if (!online) {
    return highlighted
      ? HIGHLIGHTED_OFFLINE_LINK_OPACITY
      : OFFLINE_LINK_OPACITY;
  }
  return highlighted ? HIGHLIGHTED_LINK_OPACITY : ACTIVE_LINK_OPACITY;
}

function lineageEquals(
  left: TopologyLineage | null,
  right: TopologyLineage | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.edgeIds.size !== right.edgeIds.size) return false;
  for (const edgeId of left.edgeIds) {
    if (!right.edgeIds.has(edgeId)) return false;
  }
  return true;
}

export function createTopologyLinksStore(): TopologyLinksStore {
  const group = new THREE.Group();
  group.name = "opensdl-topology-links";

  const dynamicRegistry = createDisposableRegistry();

  let linkHandles: LinkVisualHandle[] = [];
  let handlesById = new Map<string, LinkVisualHandle>();
  let activePulseHandles: LinkVisualHandle[] = [];
  let lastPalette: TopologyThemePalette | null = null;
  let lastLineage: TopologyLineage | null = null;
  let lastParticlesEnabled = false;

  const clearDynamic = () => {
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    dynamicRegistry.disposeAll();
    linkHandles = [];
    handlesById = new Map();
    activePulseHandles = [];
    lastPalette = null;
    lastLineage = null;
    lastParticlesEnabled = false;
  };

  const applyVisualStyles = (
    lineage: TopologyLineage | null,
    palette: TopologyThemePalette,
    particlesEnabled: boolean,
  ) => {
    lastPalette = palette;
    lastLineage = lineage;
    lastParticlesEnabled = particlesEnabled;
    activePulseHandles = [];
    const hasLineage = lineage !== null;
    for (const handle of linkHandles) {
      const inLineage = hasLineage && lineage.edgeIds.has(handle.linkId);
      const dimmed = hasLineage && !inLineage;
      const colors = resolveOpticalLinkColors(handle, dimmed, palette);
      handle.uniforms.uStartColor.value.set(colors.startHex);
      handle.uniforms.uEndColor.value.set(colors.endHex);
      handle.uniforms.uCoreColor.value.set(colors.coreHex);
      handle.uniforms.uOpacity.value = resolveLinkOpacity(
        handle.online,
        hasLineage,
        inLineage,
      );
      handle.uniforms.uOnline.value = handle.online ? 1 : 0;
      handle.uniforms.uHighlighted.value = inLineage ? 1 : 0;
      handle.uniforms.uDark.value = palette.dark ? 1 : 0;
      handle.activePulseSpeed = inLineage
        ? handle.basePulseSpeed * HIGHLIGHTED_PULSE_SPEED_SCALE
        : handle.basePulseSpeed;
      handle.activePulseIntensity = inLineage
        ? HIGHLIGHTED_PULSE_INTENSITY
        : ACTIVE_PULSE_INTENSITY;
      const pulseEligible = handle.online && !dimmed;
      handle.uniforms.uPulseIntensity.value =
        particlesEnabled && pulseEligible ? handle.activePulseIntensity : 0;
      if (pulseEligible) {
        activePulseHandles.push(handle);
      }
    }
  };

  return {
    group,
    rebuild(nodesById, links, palette, lineage, particlesEnabled) {
      clearDynamic();

      for (let linkIndex = 0; linkIndex < links.length; linkIndex += 1) {
        const link = links[linkIndex];
        const sourceNode = nodesById.get(link.source);
        const targetNode = nodesById.get(link.target);
        if (!sourceNode || !targetNode) continue;

        const curve = buildCurvedPath(
          sourceNode,
          targetNode,
          link.connectionKind,
        );
        const isWorkerLink = link.connectionKind === "hub-to-worker";
        const radius = isWorkerLink ? WORKER_LINK_RADIUS : ENTRY_LINK_RADIUS;
        const pulseCount = isWorkerLink
          ? WORKER_PULSE_COUNT
          : ENTRY_PULSE_COUNT;
        const basePulseSpeed = isWorkerLink
          ? WORKER_PULSE_SPEED
          : ENTRY_PULSE_SPEED;
        const pulsePhase = computeLinkPulsePhase(link.id, linkIndex);

        const geometry = dynamicRegistry.trackGeometry(
          new THREE.TubeGeometry(
            curve,
            TUBE_SEGMENTS,
            radius,
            TUBE_RADIAL_SEGMENTS,
            false,
          ),
        );
        const uniforms: OpticalLinkUniforms = {
          uStartColor: { value: new THREE.Color() },
          uEndColor: { value: new THREE.Color() },
          uCoreColor: { value: new THREE.Color() },
          uOpacity: { value: ACTIVE_LINK_OPACITY },
          uPulseIntensity: { value: 0 },
          uPulseCount: { value: pulseCount },
          uPulsePhase: { value: pulsePhase },
          uOnline: { value: link.online ? 1 : 0 },
          uHighlighted: { value: 0 },
          uDark: { value: palette.dark ? 1 : 0 },
        };
        const material = dynamicRegistry.trackMaterial(
          new THREE.ShaderMaterial({
            vertexShader: OPTICAL_LINK_VERTEX_SHADER,
            fragmentShader: OPTICAL_LINK_FRAGMENT_SHADER,
            uniforms,
            transparent: true,
            depthWrite: false,
            side: THREE.FrontSide,
            blending: THREE.NormalBlending,
          }),
        );
        const mesh = new THREE.Mesh(geometry, material);
        mesh.renderOrder = 3;
        group.add(mesh);

        const handle: LinkVisualHandle = {
          linkId: link.id,
          connectionKind: link.connectionKind,
          pulseCount,
          basePulseSpeed,
          uniforms,
          activePulseSpeed: basePulseSpeed,
          activePulseIntensity: ACTIVE_PULSE_INTENSITY,
          targetKind: link.targetKind,
          sourceWorkerOs: resolveNodeWorkerOs(sourceNode),
          targetWorkerOs: resolveNodeWorkerOs(targetNode),
          online: link.online,
        };
        linkHandles.push(handle);
        handlesById.set(link.id, handle);
      }

      applyVisualStyles(lineage, palette, particlesEnabled);
    },

    sync(nodesById, links, palette, lineage, particlesEnabled) {
      let linkFieldsChanged = false;
      for (const link of links) {
        const handle = handlesById.get(link.id);
        if (!handle) continue;
        const nextSourceWorkerOs = resolveNodeWorkerOs(
          nodesById.get(link.source),
        );
        const nextTargetWorkerOs = resolveNodeWorkerOs(
          nodesById.get(link.target),
        );
        if (handle.online !== link.online) {
          handle.online = link.online;
          linkFieldsChanged = true;
        }
        if (handle.targetKind !== link.targetKind) {
          handle.targetKind = link.targetKind;
          linkFieldsChanged = true;
        }
        if (handle.sourceWorkerOs !== nextSourceWorkerOs) {
          handle.sourceWorkerOs = nextSourceWorkerOs;
          linkFieldsChanged = true;
        }
        if (handle.targetWorkerOs !== nextTargetWorkerOs) {
          handle.targetWorkerOs = nextTargetWorkerOs;
          linkFieldsChanged = true;
        }
      }
      const styleInputsChanged =
        lastPalette !== palette ||
        !lineageEquals(lastLineage, lineage) ||
        lastParticlesEnabled !== particlesEnabled;
      if (!linkFieldsChanged && !styleInputsChanged) {
        return false;
      }
      applyVisualStyles(lineage, palette, particlesEnabled);
      return true;
    },

    tick(deltaSeconds, particlesEnabled) {
      if (!particlesEnabled) {
        if (lastParticlesEnabled) {
          for (const handle of activePulseHandles) {
            handle.uniforms.uPulseIntensity.value = 0;
          }
          lastParticlesEnabled = false;
        }
        return;
      }
      if (activePulseHandles.length === 0) {
        lastParticlesEnabled = true;
        return;
      }
      if (!lastParticlesEnabled) {
        for (const handle of activePulseHandles) {
          handle.uniforms.uPulseIntensity.value = handle.activePulseIntensity;
        }
        lastParticlesEnabled = true;
      }
      const clamped = Math.min(0.05, Math.max(0, deltaSeconds));
      if (!(clamped > 0)) return;
      for (const handle of activePulseHandles) {
        handle.uniforms.uPulsePhase.value =
          (handle.uniforms.uPulsePhase.value +
            clamped * handle.activePulseSpeed * handle.pulseCount) %
          1;
      }
    },

    dispose() {
      clearDynamic();
    },
  };
}
