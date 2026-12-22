import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  HalfFloatType,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type Scene,
  type WebGLRenderer,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import {
  resolveQualityBudget,
  withContactShadowOverlaysHidden,
  type CreviceGtaoBudget,
  type RenderQuality,
} from "./studio";

class OverlayAwareGTAOPass extends GTAOPass {
  override render(
    renderer: WebGLRenderer,
    writeBuffer: WebGLRenderTarget,
    readBuffer: WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    withContactShadowOverlaysHidden(this.scene, () => {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    });
  }
}

export function createLaboratoryContactShadows(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  budget: CreviceGtaoBudget,
) {
  const logicalSize = gl.getSize(new Vector2());
  const rawDpr = gl.getPixelRatio();
  const initialDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  let hasValidSize =
    Number.isFinite(logicalSize.width) &&
    Number.isFinite(logicalSize.height) &&
    logicalSize.width > 0 &&
    logicalSize.height > 0;
  const initialWidth = hasValidSize
    ? Math.max(1, logicalSize.width * initialDpr)
    : 1;
  const initialHeight = hasValidSize
    ? Math.max(1, logicalSize.height * initialDpr)
    : 1;

  const composer = hasValidSize
    ? new EffectComposer(gl)
    : new EffectComposer(
        gl,
        new WebGLRenderTarget(1, 1, { type: HalfFloatType }),
      );
  if (rawDpr !== initialDpr) {
    composer.setPixelRatio(initialDpr);
  }
  composer.renderTarget1.samples = budget.msaaSamples;
  composer.renderTarget2.samples = budget.msaaSamples;
  const aoPass = new OverlayAwareGTAOPass(
    scene,
    camera,
    initialWidth,
    initialHeight,
  );
  aoPass.updateGtaoMaterial({
    radius: budget.radius,
    thickness: budget.thickness,
    samples: budget.samples,
    screenSpaceRadius: false,
  });
  aoPass.updatePdMaterial({
    samples: budget.pdSamples,
  });
  aoPass.blendIntensity = budget.blendIntensity;
  const renderPass = new RenderPass(scene, camera);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(aoPass);
  composer.addPass(outputPass);

  let lastWidth = hasValidSize ? logicalSize.width : -1;
  let lastHeight = hasValidSize ? logicalSize.height : -1;
  let lastDpr = initialDpr;
  let disposed = false;

  return {
    composer,
    resize(width: number, height: number, dpr: number): boolean {
      if (disposed) {
        return false;
      }
      if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        !Number.isFinite(dpr) ||
        width <= 0 ||
        height <= 0 ||
        dpr <= 0
      ) {
        const wasValid = hasValidSize;
        hasValidSize = false;
        return wasValid;
      }
      const sizeUnchanged =
        width === lastWidth && height === lastHeight && dpr === lastDpr;
      const wasValid = hasValidSize;
      hasValidSize = true;
      if (sizeUnchanged) {
        return !wasValid;
      }
      if (dpr !== lastDpr && width === lastWidth && height === lastHeight) {
        composer.setPixelRatio(dpr);
      } else if (dpr === lastDpr) {
        composer.setSize(width, height);
      } else {
        composer.setPixelRatio(dpr);
        composer.setSize(width, height);
      }
      lastWidth = width;
      lastHeight = height;
      lastDpr = dpr;
      return true;
    },
    render(delta: number) {
      if (disposed || !hasValidSize || gl.getContext().isContextLost()) {
        return;
      }
      composer.render(delta);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      composer.dispose();
      renderPass.dispose();
      aoPass.dispose();
      aoPass.gtaoMaterial.dispose();
      aoPass.blendMaterial.dispose();
      outputPass.dispose();
    },
  };
}

function LaboratoryContactShadowsComposer({
  budget,
}: {
  budget: CreviceGtaoBudget;
}) {
  const { gl, scene, camera, size, viewport, invalidate } = useThree();
  const owner = useRef<ReturnType<
    typeof createLaboratoryContactShadows
  > | null>(null);
  useEffect(() => {
    const current = createLaboratoryContactShadows(gl, scene, camera, budget);
    owner.current = current;
    invalidate();
    return () => {
      owner.current = null;
      current.dispose();
    };
  }, [gl, scene, camera, budget, invalidate]);
  useEffect(() => {
    if (owner.current?.resize(size.width, size.height, viewport.dpr)) {
      invalidate();
    }
  }, [
    gl,
    scene,
    camera,
    budget,
    size.width,
    size.height,
    viewport.dpr,
    invalidate,
  ]);
  useFrame((_state, delta) => owner.current?.render(delta), 1);
  return null;
}

export interface LaboratoryContactShadowsProps {
  quality?: RenderQuality;
}

export function LaboratoryContactShadows({
  quality = "high",
}: LaboratoryContactShadowsProps) {
  const invalidate = useThree((state) => state.invalidate);
  const gtaoBudget = resolveQualityBudget(quality).creviceGtao;
  useEffect(() => {
    invalidate();
  }, [quality, invalidate]);
  if (!gtaoBudget) {
    return null;
  }
  return <LaboratoryContactShadowsComposer budget={gtaoBudget} />;
}
