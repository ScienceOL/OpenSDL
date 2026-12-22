import { useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import {
  BasicDepthPacking,
  Color,
  DoubleSide,
  LinearFilter,
  Mesh,
  MeshDepthMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Object3D,
  type WebGLRenderer,
} from "three";
import {
  studio516Room,
  type RoomLayout,
} from "../../../shared/core/environmentAsset";
import { resolveQualityBudget, type RenderQuality } from "./studioConfig";

export const CONTACT_SHADOW_EXCLUDED_USER_DATA = Object.freeze({
  excludeFromContactShadows: true,
});

export function withContactShadowOverlaysHidden<T>(
  scene: Scene,
  run: () => T,
  extraHidden: readonly Object3D[] = [],
): T {
  const hiddenNodes: Object3D[] = [];
  const hideIfVisible = (node: Object3D) => {
    if (node.visible) {
      node.visible = false;
      hiddenNodes.push(node);
    }
  };

  for (const extraNode of extraHidden) {
    hideIfVisible(extraNode);
  }

  const stack: Object3D[] = [scene];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!node.visible) {
      continue;
    }
    if (node.userData.excludeFromContactShadows === true) {
      hideIfVisible(node);
      continue;
    }
    for (const child of node.children) {
      stack.push(child);
    }
  }

  try {
    return run();
  } finally {
    for (const node of hiddenNodes) {
      node.visible = true;
    }
  }
}

export interface ContactShadowPlaneSpec {
  id: string;
  center: [number, number];
  size: [number, number];
  planeY: number;
  captureHeight: number;
  opacity: number;
  darkness: number;
}

export interface BenchContactShadowsProps {
  bakeKey: string | number;
  planes?: readonly ContactShadowPlaneSpec[];
  quality?: RenderQuality;
  dark?: boolean;
}

export interface ContactShadowBakerHandle {
  mesh: Mesh;
  camera: OrthographicCamera;
  renderTarget: WebGLRenderTarget;
  blurTarget: WebGLRenderTarget;
  bake: (
    gl: WebGLRenderer,
    scene: Scene,
    extraHidden?: readonly Object3D[],
  ) => boolean;
  updateAppearance: (options: {
    color: string;
    opacity: number;
    darkness: number;
  }) => void;
  dispose: () => void;
}

interface MountedContactShadowBaker {
  baker: ContactShadowBakerHandle;
  spec: ContactShadowPlaneSpec;
}

const BLUR_VERTEX_SHADER = `
varying vec2 vSampleUv;
void main() {
  vSampleUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BLUR_FRAGMENT_SHADER = `
uniform sampler2D uSource;
uniform vec2 uStep;
varying vec2 vSampleUv;
void main() {
  vec4 sum = texture2D(uSource, vSampleUv) * 0.227027;
  sum += texture2D(uSource, vSampleUv + uStep * 1.0) * 0.1945946;
  sum += texture2D(uSource, vSampleUv - uStep * 1.0) * 0.1945946;
  sum += texture2D(uSource, vSampleUv + uStep * 2.0) * 0.1216216;
  sum += texture2D(uSource, vSampleUv - uStep * 2.0) * 0.1216216;
  sum += texture2D(uSource, vSampleUv + uStep * 3.0) * 0.054054;
  sum += texture2D(uSource, vSampleUv - uStep * 3.0) * 0.054054;
  sum += texture2D(uSource, vSampleUv + uStep * 4.0) * 0.016216;
  sum += texture2D(uSource, vSampleUv - uStep * 4.0) * 0.016216;
  gl_FragColor = sum;
}
`;

const DISPLAY_VERTEX_SHADER = `
varying vec2 vPlaneUv;
void main() {
  vPlaneUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DISPLAY_FRAGMENT_SHADER = `
uniform sampler2D uOcclusionMap;
uniform vec3 uShadowColor;
uniform float uOpacity;
uniform float uDarkness;
varying vec2 vPlaneUv;
void main() {
  vec2 flippedUv = vec2(vPlaneUv.x, 1.0 - vPlaneUv.y);
  float rawOcclusion = texture2D(uOcclusionMap, flippedUv).r;
  float edgeX = smoothstep(0.0, 0.008, vPlaneUv.x) * smoothstep(0.0, 0.008, 1.0 - vPlaneUv.x);
  float edgeY = smoothstep(0.0, 0.014, vPlaneUv.y) * smoothstep(0.0, 0.014, 1.0 - vPlaneUv.y);
  float shaped = pow(clamp(rawOcclusion * uDarkness, 0.0, 1.0), 1.35);
  float alpha = shaped * uOpacity * edgeX * edgeY;
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(uShadowColor, alpha);
}
`;

export function createContactShadowBaker(options: {
  spec: ContactShadowPlaneSpec;
  resolution: number;
  blurScale: number;
  shadowColor: string;
}): ContactShadowBakerHandle {
  const { spec, resolution, blurScale, shadowColor } = options;
  const targetSize = Math.max(64, Math.round(resolution));
  const [width, depth] = spec.size;
  const [centerX, centerZ] = spec.center;
  const safeWidth = Math.max(0.05, width);
  const safeDepth = Math.max(0.05, depth);
  const targetWidth =
    safeWidth >= safeDepth
      ? targetSize
      : Math.max(64, Math.round(targetSize * (safeWidth / safeDepth)));
  const targetHeight =
    safeDepth >= safeWidth
      ? targetSize
      : Math.max(64, Math.round(targetSize * (safeDepth / safeWidth)));

  const renderTarget = new WebGLRenderTarget(targetWidth, targetHeight, {
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });
  renderTarget.texture.generateMipmaps = false;

  const blurTarget = new WebGLRenderTarget(targetWidth, targetHeight, {
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  blurTarget.texture.generateMipmaps = false;

  const camera = new OrthographicCamera(
    -safeWidth * 0.5,
    safeWidth * 0.5,
    safeDepth * 0.5,
    -safeDepth * 0.5,
    0.001,
    Math.max(0.05, spec.captureHeight),
  );
  camera.position.set(centerX, spec.planeY, centerZ);
  camera.rotation.set(Math.PI / 2, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const depthMaterial = new MeshDepthMaterial({
    depthPacking: BasicDepthPacking,
    side: DoubleSide,
  });
  depthMaterial.depthTest = true;
  depthMaterial.depthWrite = true;

  const blurCamera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 2);
  blurCamera.position.set(0, 0, 1);
  blurCamera.updateMatrixWorld(true);
  const blurQuadGeometry = new PlaneGeometry(1, 1);
  const blurMaterial = new ShaderMaterial({
    vertexShader: BLUR_VERTEX_SHADER,
    fragmentShader: BLUR_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSource: { value: renderTarget.texture },
      uStep: { value: new Vector2(0, 0) },
    },
  });
  const blurScene = new Scene();
  const blurQuad = new Mesh(blurQuadGeometry, blurMaterial);
  blurScene.add(blurQuad);

  const displayGeometry = new PlaneGeometry(safeWidth, safeDepth);
  const displayMaterial = new ShaderMaterial({
    vertexShader: DISPLAY_VERTEX_SHADER,
    fragmentShader: DISPLAY_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: {
      uOcclusionMap: { value: renderTarget.texture },
      uShadowColor: { value: new Color(shadowColor) },
      uOpacity: { value: spec.opacity },
      uDarkness: { value: spec.darkness },
    },
  });

  const displayMesh = new Mesh(displayGeometry, displayMaterial);
  displayMesh.name = `contact_shadow_${spec.id}`;
  displayMesh.position.set(centerX, spec.planeY, centerZ);
  displayMesh.rotation.set(-Math.PI / 2, 0, 0);
  displayMesh.renderOrder = 1;
  displayMesh.userData.excludeFromContactShadows = true;

  const savedClearColor = new Color();
  let disposed = false;

  const runBlurIteration = (gl: WebGLRenderer, radiusScale: number) => {
    const worldStepMeters =
      radiusScale * (Math.max(safeWidth, safeDepth) / targetSize);
    const stepU = worldStepMeters / safeWidth;
    const stepV = worldStepMeters / safeDepth;

    blurMaterial.uniforms.uSource.value = renderTarget.texture;
    blurMaterial.uniforms.uStep.value.set(stepU, 0);
    gl.setRenderTarget(blurTarget);
    gl.render(blurScene, blurCamera);

    blurMaterial.uniforms.uSource.value = blurTarget.texture;
    blurMaterial.uniforms.uStep.value.set(0, stepV);
    gl.setRenderTarget(renderTarget);
    gl.render(blurScene, blurCamera);
  };

  return {
    mesh: displayMesh,
    camera,
    renderTarget,
    blurTarget,
    bake(
      gl: WebGLRenderer,
      scene: Scene,
      extraHidden: readonly Object3D[] = [],
    ): boolean {
      if (disposed || !gl || typeof gl.getContext !== "function") {
        return false;
      }
      const context = gl.getContext();
      if (!context || context.isContextLost?.()) {
        return false;
      }

      return withContactShadowOverlaysHidden(scene, () => {
        const previousTarget = gl.getRenderTarget();
        const previousBackground = scene.background;
        const previousOverride = scene.overrideMaterial;
        const previousShadowAutoUpdate = gl.shadowMap.autoUpdate;
        const previousClearAlpha = gl.getClearAlpha();
        gl.getClearColor(savedClearColor);

        try {
          scene.updateMatrixWorld(true);
          gl.shadowMap.autoUpdate = false;
          scene.background = null;
          scene.overrideMaterial = depthMaterial;

          gl.setRenderTarget(renderTarget);
          gl.setClearColor(0x000000, 0);
          gl.clear(true, true, false);
          gl.render(scene, camera);

          scene.overrideMaterial = null;
          runBlurIteration(gl, blurScale * 0.45);
          runBlurIteration(gl, blurScale);
          return true;
        } finally {
          scene.overrideMaterial = previousOverride;
          scene.background = previousBackground;
          gl.shadowMap.autoUpdate = previousShadowAutoUpdate;
          gl.setClearColor(savedClearColor, previousClearAlpha);
          gl.setRenderTarget(previousTarget);
        }
      }, [displayMesh, ...extraHidden]);
    },
    updateAppearance(appearance) {
      if (disposed) {
        return;
      }
      displayMaterial.uniforms.uShadowColor.value.set(appearance.color);
      displayMaterial.uniforms.uOpacity.value = appearance.opacity;
      displayMaterial.uniforms.uDarkness.value = appearance.darkness;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      renderTarget.dispose();
      blurTarget.dispose();
      depthMaterial.dispose();
      blurQuadGeometry.dispose();
      blurMaterial.dispose();
      displayGeometry.dispose();
      displayMaterial.dispose();
    },
  };
}

const CONTACT_SURFACE_OFFSET = 0.0008;

export function resolveContactShadowAppearance(
  spec: Pick<ContactShadowPlaneSpec, "opacity" | "darkness">,
  dark: boolean,
): {
  readonly color: string;
  readonly opacity: number;
  readonly darkness: number;
} {
  const opacityMultiplier = dark ? 1.3 : 1.0;
  return {
    color: dark ? "#05070a" : "#0f141c",
    opacity: Math.min(0.85, spec.opacity * opacityMultiplier),
    darkness: spec.darkness,
  };
}

export function buildRoomContactShadowPlanes(
  layout: RoomLayout,
): ContactShadowPlaneSpec[] {
  const { bounds, floorY, benches, topology } = layout;
  const floorCenter: [number, number] = [
    (bounds.min[0] + bounds.max[0]) * 0.5,
    (bounds.min[2] + bounds.max[2]) * 0.5,
  ];
  const floorMarginX = topology === "enclosed" ? 0 : 1.2;
  const floorMarginZ = topology === "enclosed" ? 0 : 0.9;
  const floorSize: [number, number] = [
    Math.max(1.0, Math.abs(bounds.max[0] - bounds.min[0]) + floorMarginX),
    Math.max(1.0, Math.abs(bounds.max[2] - bounds.min[2]) + floorMarginZ),
  ];
  const floorPlane: ContactShadowPlaneSpec = {
    id: "studio_floor",
    center: floorCenter,
    size: floorSize,
    planeY: floorY + CONTACT_SURFACE_OFFSET,
    captureHeight: 0.42,
    opacity: 0.42,
    darkness: 1.35,
  };
  if (benches.length === 0) {
    return [floorPlane];
  }
  const usedIds = new Set<string>();
  const benchPlanes: ContactShadowPlaneSpec[] = benches.map((bench, index) => {
    const rawId = bench.id.trim() || String(index);
    const uniqueId = usedIds.has(rawId) ? `${rawId}_${index}` : rawId;
    usedIds.add(uniqueId);
    return {
      id: `benchtop_${uniqueId}`,
      center: [bench.center[0], bench.center[2]],
      size: [
        Math.max(0.4, bench.size[0] + 0.12),
        Math.max(0.4, bench.size[1] + 0.12),
      ],
      planeY: bench.surfaceY + CONTACT_SURFACE_OFFSET,
      captureHeight: 0.28,
      opacity: 0.48,
      darkness: 1.55,
    };
  });
  return [...benchPlanes, floorPlane];
}

const DEFAULT_STUDIO_516_PLANES: readonly ContactShadowPlaneSpec[] =
  buildRoomContactShadowPlanes(studio516Room.layout);

export function bakeRoomContactShadows({
  renderer,
  scene,
  layout,
  dark,
  quality = "high",
}: {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly layout: RoomLayout;
  readonly dark: boolean;
  readonly quality?: RenderQuality;
}): () => void {
  const budget = resolveQualityBudget(quality);
  const specs = buildRoomContactShadowPlanes(layout);
  const bakers: ContactShadowBakerHandle[] = [];
  const disposeAll = () => {
    for (const baker of bakers) {
      baker.mesh.removeFromParent();
      baker.dispose();
    }
  };
  try {
    for (const spec of specs) {
      const appearance = resolveContactShadowAppearance(spec, dark);
      const baker = createContactShadowBaker({
        spec: { ...spec, opacity: appearance.opacity },
        resolution: budget.contactShadowResolution,
        blurScale: budget.contactShadowBlurScale,
        shadowColor: appearance.color,
      });
      bakers.push(baker);
      scene.add(baker.mesh);
    }
    for (const baker of bakers) {
      baker.bake(renderer, scene);
    }
    return disposeAll;
  } catch (error) {
    disposeAll();
    throw error;
  }
}

export function BenchContactShadows({
  bakeKey,
  planes,
  quality = "high",
  dark = false,
}: BenchContactShadowsProps) {
  const { gl, scene, invalidate } = useThree();
  const budget = useMemo(() => resolveQualityBudget(quality), [quality]);
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const [bakers, setBakers] = useState<readonly MountedContactShadowBaker[]>(
    [],
  );

  const resolvedPlanes =
    planes && planes.length > 0 ? planes : DEFAULT_STUDIO_516_PLANES;

  useEffect(() => {
    const created: MountedContactShadowBaker[] = resolvedPlanes.map((spec) => {
      const appearance = resolveContactShadowAppearance(spec, darkRef.current);
      return {
        baker: createContactShadowBaker({
          spec: { ...spec, opacity: appearance.opacity },
          resolution: budget.contactShadowResolution,
          blurScale: budget.contactShadowBlurScale,
          shadowColor: appearance.color,
        }),
        spec,
      };
    });
    setBakers(created);
    return () => {
      for (const entry of created) {
        entry.baker.dispose();
      }
      setBakers((current) => (current === created ? [] : current));
    };
  }, [
    resolvedPlanes,
    budget.contactShadowResolution,
    budget.contactShadowBlurScale,
  ]);

  useEffect(() => {
    if (bakers.length === 0) {
      return;
    }
    for (const entry of bakers) {
      entry.baker.updateAppearance(
        resolveContactShadowAppearance(entry.spec, dark),
      );
    }
    invalidate();
  }, [bakers, dark, invalidate]);

  useEffect(() => {
    if (bakers.length === 0) {
      return;
    }
    for (const entry of bakers) {
      entry.baker.bake(gl, scene);
    }
    invalidate();
  }, [bakers, bakeKey, gl, scene, invalidate]);

  if (bakers.length === 0) {
    return null;
  }

  return (
    <group name="studio_contact_shadows">
      {bakers.map((entry) => (
        <primitive
          key={entry.baker.mesh.uuid}
          object={entry.baker.mesh}
          dispose={null}
        />
      ))}
    </group>
  );
}
