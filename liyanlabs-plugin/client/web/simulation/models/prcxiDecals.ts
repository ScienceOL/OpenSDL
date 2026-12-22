import type { CanvasTexture } from "three";
import {
  createCanvasSurface,
  drawWarningTriangle,
  finalizeTexture,
} from "./decals";

function drawPrcxiRippleEmblem(
  context: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  radius: number,
  primaryStyle: string | CanvasGradient,
): void {
  context.save();
  context.fillStyle = primaryStyle;
  context.strokeStyle = primaryStyle;
  context.lineCap = "round";

  context.beginPath();
  context.arc(centerX, centerY, radius, 0.06 * Math.PI, 0.94 * Math.PI, false);
  context.quadraticCurveTo(
    centerX,
    centerY + radius * 0.44,
    centerX + Math.cos(0.06 * Math.PI) * radius,
    centerY + Math.sin(0.06 * Math.PI) * radius,
  );
  context.closePath();
  context.fill();

  context.lineWidth = radius * 0.16;
  context.beginPath();
  context.moveTo(centerX - radius * 0.84, centerY - radius * 0.08);
  context.quadraticCurveTo(
    centerX,
    centerY + radius * 0.24,
    centerX + radius * 0.84,
    centerY - radius * 0.08,
  );
  context.stroke();

  context.lineWidth = radius * 0.135;
  context.beginPath();
  context.moveTo(centerX - radius * 0.6, centerY - radius * 0.38);
  context.quadraticCurveTo(
    centerX,
    centerY - radius * 0.1,
    centerX + radius * 0.6,
    centerY - radius * 0.38,
  );
  context.stroke();

  context.lineWidth = radius * 0.115;
  context.beginPath();
  context.moveTo(centerX - radius * 0.32, centerY - radius * 0.66);
  context.quadraticCurveTo(
    centerX,
    centerY - radius * 0.46,
    centerX + radius * 0.32,
    centerY - radius * 0.66,
  );
  context.stroke();

  context.beginPath();
  context.arc(centerX, centerY - radius * 0.84, radius * 0.085, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

export function createPrcxiRearLogoTexture(): CanvasTexture | null {
  const surface = createCanvasSurface(512, 192);
  if (!surface) return null;
  const { canvas, context } = surface;

  context.clearRect(0, 0, 512, 192);

  const metallicGradient = context.createLinearGradient(0, 24, 512, 168);
  metallicGradient.addColorStop(0, "#cfd6df");
  metallicGradient.addColorStop(0.5, "#a6b0bc");
  metallicGradient.addColorStop(1, "#85909e");

  drawPrcxiRippleEmblem(context, 92, 98, 56, metallicGradient);

  context.fillStyle = metallicGradient;
  context.font = "700 88px sans-serif";
  context.fillText("中析", 174, 130);

  return finalizeTexture(canvas);
}

export function createPrcxiWarningLabelsTexture(): CanvasTexture | null {
  const surface = createCanvasSurface(384, 512);
  if (!surface) return null;
  const { canvas, context } = surface;

  context.clearRect(0, 0, 384, 512);

  context.fillStyle = "#f8fafc";
  context.fillRect(10, 10, 364, 224);
  context.strokeStyle = "#cbd5e1";
  context.lineWidth = 4;
  context.strokeRect(10, 10, 364, 224);

  context.fillStyle = "#111827";
  context.beginPath();
  context.arc(84, 72, 20, 0, Math.PI * 2);
  context.fill();
  context.beginPath();
  context.moveTo(46, 174);
  context.lineTo(54, 104);
  context.lineTo(112, 104);
  context.lineTo(122, 174);
  context.closePath();
  context.fill();

  context.fillStyle = "#f8fafc";
  context.beginPath();
  context.moveTo(92, 120);
  context.lineTo(148, 108);
  context.lineTo(148, 168);
  context.lineTo(92, 176);
  context.closePath();
  context.fill();
  context.strokeStyle = "#111827";
  context.lineWidth = 5;
  context.stroke();

  context.fillStyle = "#facc15";
  context.fillRect(184, 22, 178, 52);
  drawWarningTriangle(context, 210, 31, 32, "#facc15", "#111827", "#111827");
  context.fillStyle = "#111827";
  context.font = "700 22px sans-serif";
  context.fillText("CAUTION", 238, 56);

  context.fillStyle = "#1e2430";
  context.fillRect(184, 76, 178, 146);
  context.fillStyle = "#e2e8f0";
  context.font = "600 15px sans-serif";
  context.fillText("操作前请阅读手册", 198, 114);
  context.font = "600 13px monospace";
  context.fillStyle = "#cbd5e1";
  context.fillText("READ OPERATOR", 198, 148);
  context.fillText("MANUAL BEFORE", 198, 170);
  context.fillText("SERVICE / RUN", 198, 192);

  context.fillStyle = "#f8fafc";
  context.fillRect(10, 272, 364, 228);
  context.strokeStyle = "#cbd5e1";
  context.lineWidth = 4;
  context.strokeRect(10, 272, 364, 228);

  context.strokeStyle = "#111827";
  context.lineWidth = 7;
  context.beginPath();
  context.arc(72, 412, 30, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.arc(72, 412, 11, 0, Math.PI * 2);
  context.fillStyle = "#111827";
  context.fill();
  context.beginPath();
  context.arc(130, 358, 22, 0, Math.PI * 2);
  context.stroke();
  context.fillRect(102, 396, 62, 14);
  context.fillRect(114, 378, 46, 10);

  context.fillStyle = "#ea580c";
  context.fillRect(184, 284, 178, 52);
  drawWarningTriangle(context, 210, 293, 32, "#ffffff", "#7c2d12", "#7c2d12");
  context.fillStyle = "#ffffff";
  context.font = "700 22px sans-serif";
  context.fillText("警 告", 250, 318);

  context.fillStyle = "#f8fafc";
  context.fillRect(184, 338, 178, 148);
  context.strokeStyle = "#cbd5e1";
  context.lineWidth = 2;
  context.strokeRect(184, 338, 178, 148);

  context.fillStyle = "#111827";
  context.font = "700 22px sans-serif";
  context.fillText("卷入注意", 224, 378);
  context.font = "600 18px sans-serif";
  context.fillText("请勿将手伸入", 214, 412);
  context.font = "700 16px monospace";
  context.fillStyle = "#334155";
  context.fillText("MOVING PARTS", 206, 448);
  context.font = "600 13px monospace";
  context.fillText("KEEP HANDS CLEAR", 200, 470);

  return finalizeTexture(canvas);
}

export function createPrcxiPillarBadgeTexture(): CanvasTexture | null {
  const surface = createCanvasSurface(256, 1024);
  if (!surface) return null;
  const { canvas, context } = surface;

  context.clearRect(0, 0, 256, 1024);

  const plateGradient = context.createLinearGradient(0, 0, 256, 1024);
  plateGradient.addColorStop(0, "#eef2f6");
  plateGradient.addColorStop(0.5, "#dbe2eb");
  plateGradient.addColorStop(1, "#c7d0dc");

  context.fillStyle = plateGradient;
  context.beginPath();
  context.moveTo(22, 16);
  context.lineTo(234, 16);
  context.lineTo(234, 886);
  context.lineTo(154, 1006);
  context.lineTo(102, 1006);
  context.lineTo(22, 886);
  context.closePath();
  context.fill();

  context.strokeStyle = "#94a3b8";
  context.lineWidth = 4;
  context.stroke();

  const blueHeaderGradient = context.createLinearGradient(0, 24, 0, 246);
  blueHeaderGradient.addColorStop(0, "#2179ec");
  blueHeaderGradient.addColorStop(1, "#1357b8");
  context.fillStyle = blueHeaderGradient;
  context.fillRect(30, 24, 196, 220);

  drawPrcxiRippleEmblem(context, 128, 138, 62, "#f8fafc");

  context.fillStyle = "#f8fafc";
  context.fillRect(34, 258, 188, 514);
  context.fillStyle = "#cbd5e1";
  context.fillRect(198, 258, 24, 514);

  context.save();
  context.translate(116, 515);
  context.rotate(Math.PI / 2);
  context.fillStyle = "#1864cc";
  context.font = "700 66px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("SC9300-V04", 0, 0);
  context.restore();

  for (let stripeIndex = 0; stripeIndex < 5; stripeIndex += 1) {
    const stripeY = 796 + stripeIndex * 24;
    context.fillStyle = stripeIndex % 2 === 0 ? "#64748b" : "#94a3b8";
    context.beginPath();
    context.moveTo(64, stripeY + 12);
    context.lineTo(188, stripeY - 8);
    context.lineTo(188, stripeY + 4);
    context.lineTo(64, stripeY + 24);
    context.closePath();
    context.fill();
  }

  context.fillStyle = "#475569";
  context.fillRect(108, 930, 40, 44);

  return finalizeTexture(canvas);
}

export function createPrcxiHeadLogoTexture(): CanvasTexture | null {
  const surface = createCanvasSurface(384, 1024);
  if (!surface) return null;
  const { canvas, context } = surface;

  context.clearRect(0, 0, 384, 1024);

  const emblemGradient = context.createLinearGradient(110, 420, 274, 650);
  emblemGradient.addColorStop(0, "#7f8a98");
  emblemGradient.addColorStop(1, "#5c6674");

  drawPrcxiRippleEmblem(context, 192, 488, 54, emblemGradient);

  context.save();
  context.fillStyle = emblemGradient;
  context.font = "700 68px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("中析", 192, 594);
  context.restore();

  drawWarningTriangle(context, 152, 926, 62, "#facc15", "#111827", "#111827");
  drawWarningTriangle(context, 232, 926, 62, "#facc15", "#111827", "#111827");

  return finalizeTexture(canvas);
}
