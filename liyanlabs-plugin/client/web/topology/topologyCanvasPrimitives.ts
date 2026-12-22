import * as THREE from "three";
import { configureCrispTexture, createCanvas2d } from "./topologyResources";
import type { TopologyThemePalette } from "./topologyTheme";

export interface SpriteTextureAsset<
  TArgs extends readonly unknown[] = readonly unknown[],
> {
  readonly texture: THREE.CanvasTexture;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly aspect: number;
  repaint(...args: TArgs): void;
}

export const FONT_SANS =
  'Inter, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
export const FONT_MONO = "ui-monospace, SFMono-Regular, Consolas, monospace";

export type SpriteDrawFunction<TArgs extends readonly unknown[]> = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  ...args: TArgs
) => void;

export function createSpriteTextureAsset<TArgs extends readonly unknown[]>(
  width: number,
  height: number,
  maxAnisotropy: number,
  draw: SpriteDrawFunction<TArgs>,
  ...initialArgs: TArgs
): SpriteTextureAsset<TArgs> | null {
  const created = createCanvas2d(width, height);
  if (!created) return null;
  const { canvas, context } = created;
  draw(context, width, height, ...initialArgs);
  const texture = configureCrispTexture(
    new THREE.CanvasTexture(canvas),
    maxAnisotropy,
  );
  const asset: SpriteTextureAsset<TArgs> = {
    canvas,
    context,
    texture,
    aspect: width / height,
    repaint(...nextArgs) {
      draw(asset.context, canvas.width, canvas.height, ...nextArgs);
      texture.needsUpdate = true;
    },
  };
  return asset;
}

export function drawRoundedRect(
  context: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  height: number,
  radius: number,
) {
  const clamped = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  if (typeof context.roundRect === "function") {
    context.roundRect(left, top, width, height, clamped);
    return;
  }
  context.moveTo(left + clamped, top);
  context.lineTo(left + width - clamped, top);
  context.quadraticCurveTo(left + width, top, left + width, top + clamped);
  context.lineTo(left + width, top + height - clamped);
  context.quadraticCurveTo(
    left + width,
    top + height,
    left + width - clamped,
    top + height,
  );
  context.lineTo(left + clamped, top + height);
  context.quadraticCurveTo(left, top + height, left, top + height - clamped);
  context.lineTo(left, top + clamped);
  context.quadraticCurveTo(left, top, left + clamped, top);
  context.closePath();
}

export function truncateToWidth(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (context.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1) {
    trimmed = trimmed.slice(0, -1);
    if (context.measureText(`${trimmed}…`).width <= maxWidth) {
      return `${trimmed}…`;
    }
  }
  return `${trimmed}…`;
}

const CONTROL_PLANE_PILL_PAD_X = 12;

export function measureControlPlanePillWidth(
  context: CanvasRenderingContext2D,
  label: string,
  fontSize: number,
): number {
  context.font = `700 ${fontSize}px ${FONT_SANS}`;
  return context.measureText(label).width + CONTROL_PLANE_PILL_PAD_X * 2;
}

export function resolveControlPlanePillMetrics(
  context: CanvasRenderingContext2D,
  label: string,
  fontSize: number,
  maxWidth?: number,
): { readonly displayLabel: string; readonly pillWidth: number } {
  const padX = CONTROL_PLANE_PILL_PAD_X;
  if (maxWidth !== undefined && maxWidth <= padX * 2) {
    return { displayLabel: "", pillWidth: 0 };
  }
  context.font = `700 ${fontSize}px ${FONT_SANS}`;
  const displayLabel =
    maxWidth !== undefined
      ? truncateToWidth(context, label, Math.max(0, maxWidth - padX * 2))
      : label;
  const rawPillWidth = context.measureText(displayLabel).width + padX * 2;
  const pillWidth =
    maxWidth !== undefined ? Math.min(rawPillWidth, maxWidth) : rawPillWidth;
  return { displayLabel, pillWidth };
}

export function drawControlPlanePill(
  context: CanvasRenderingContext2D,
  label: string,
  leftX: number,
  centerY: number,
  palette: TopologyThemePalette,
  fontSize: number,
  maxWidth?: number,
): number {
  const { displayLabel, pillWidth } = resolveControlPlanePillMetrics(
    context,
    label,
    fontSize,
    maxWidth,
  );
  if (pillWidth <= 0) return 0;
  const pillHeight = fontSize + 10;
  const topY = centerY - pillHeight / 2;

  context.save();
  context.fillStyle = palette.dark
    ? "rgba(56, 189, 248, 0.18)"
    : "rgba(2, 132, 199, 0.12)";
  context.strokeStyle = palette.dark
    ? "rgba(56, 189, 248, 0.62)"
    : "rgba(2, 132, 199, 0.45)";
  context.lineWidth = 2;
  drawRoundedRect(context, leftX, topY, pillWidth, pillHeight, 10);
  context.fill();
  context.stroke();

  context.font = `700 ${fontSize}px ${FONT_SANS}`;
  context.fillStyle = palette.hubAccent;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(displayLabel, leftX + pillWidth / 2, centerY + 0.5);
  context.restore();
  return pillWidth;
}
