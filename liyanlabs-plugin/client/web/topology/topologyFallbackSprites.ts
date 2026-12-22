import type { OsdlWorkerOs } from "../../shared/contract";
import { laboratoryDeviceIdentity } from "../../shared/core/laboratoryDeviceIdentity";
import type {
  EntryTopologyNode,
  HubTopologyNode,
} from "../laboratoryTopologyLayout";
import {
  createSpriteTextureAsset,
  drawRoundedRect,
  FONT_MONO,
  type SpriteTextureAsset,
} from "./topologyCanvasPrimitives";
import {
  resolveEntryAccent,
  resolveWorkerHostAccent,
} from "./topologyNodeStyles";
import type { TopologyThemePalette } from "./topologyTheme";

export interface WorkerHostVisualInput {
  readonly workerOs?: OsdlWorkerOs;
  readonly online: boolean;
}

function drawVirtualHubIcon(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);

  const center = 128;
  const glow = context.createRadialGradient(
    center,
    center,
    16,
    center,
    center,
    114,
  );
  glow.addColorStop(0, palette.hubHaloInner);
  glow.addColorStop(0.65, palette.hubHaloMid);
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, 256, 256);

  context.strokeStyle = palette.hubAccent;
  context.lineWidth = 10;
  context.lineCap = "round";
  context.lineJoin = "round";

  context.beginPath();
  context.moveTo(96, 56);
  context.lineTo(160, 56);
  context.moveTo(108, 56);
  context.lineTo(108, 108);
  context.lineTo(66, 182);
  context.quadraticCurveTo(58, 198, 76, 198);
  context.lineTo(180, 198);
  context.quadraticCurveTo(198, 198, 190, 182);
  context.lineTo(148, 108);
  context.lineTo(148, 56);
  context.stroke();

  context.fillStyle = palette.virtualHubLiquidColor;
  context.beginPath();
  context.moveTo(86, 152);
  context.lineTo(170, 152);
  context.lineTo(184, 184);
  context.quadraticCurveTo(186, 190, 178, 190);
  context.lineTo(78, 190);
  context.quadraticCurveTo(70, 190, 72, 184);
  context.closePath();
  context.fill();
}

export function createVirtualHubIconTexture(
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<[TopologyThemePalette]> | null {
  return createSpriteTextureAsset(
    256,
    256,
    maxAnisotropy,
    drawVirtualHubIcon,
    palette,
  );
}

function drawFallbackDeviceIcon(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  node: EntryTopologyNode,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);
  const center = 128;
  const accent = resolveEntryAccent(node, palette);
  const identity = laboratoryDeviceIdentity(node.entry);

  context.fillStyle = palette.badgeBackground;
  context.strokeStyle = accent;
  context.lineWidth = 7;
  context.beginPath();
  context.arc(center, center, 86, 0, Math.PI * 2);
  context.fill();
  context.stroke();

  context.strokeStyle = accent;
  context.fillStyle = accent;
  context.lineWidth = 8;
  context.lineCap = "round";
  context.lineJoin = "round";

  if (identity.kind === "axis") {
    context.font = `800 84px ${FONT_MONO}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(identity.axis, center, center + 3);
  } else if (identity.kind === "manufacturer") {
    const tag =
      identity.manufacturer.shortName ??
      identity.manufacturer.name.trim().toUpperCase().slice(0, 6);
    context.font = `800 ${tag.length >= 6 ? 32 : 38}px ${FONT_MONO}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(tag, center, center + 2);
  } else if (node.kind === "camera") {
    drawRoundedRect(context, 70, 94, 82, 68, 14);
    context.stroke();
    context.beginPath();
    context.moveTo(154, 114);
    context.lineTo(188, 96);
    context.lineTo(188, 160);
    context.lineTo(154, 142);
    context.closePath();
    context.stroke();
    context.beginPath();
    context.arc(110, 128, 14, 0, Math.PI * 2);
    context.fill();
  } else {
    drawRoundedRect(context, 84, 84, 88, 88, 16);
    context.stroke();
    context.beginPath();
    context.arc(center, center, 20, 0, Math.PI * 2);
    context.stroke();
    for (const offset of [-24, 0, 24]) {
      context.beginPath();
      context.moveTo(center + offset, 64);
      context.lineTo(center + offset, 84);
      context.moveTo(center + offset, 172);
      context.lineTo(center + offset, 192);
      context.stroke();
    }
  }
}

export function createFallbackDeviceIconTexture(
  node: EntryTopologyNode,
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<[EntryTopologyNode, TopologyThemePalette]> | null {
  return createSpriteTextureAsset(
    256,
    256,
    maxAnisotropy,
    drawFallbackDeviceIcon,
    node,
    palette,
  );
}

function drawFallbackWorkerHost(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  host: WorkerHostVisualInput,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);
  const accent = resolveWorkerHostAccent(host, palette);
  const frontFill = palette.dark ? "#162033" : "#e2e8f0";
  const sideFill = palette.dark ? "#0f172a" : "#cbd5e1";
  const topFill = palette.dark ? "#22304a" : "#f1f5f9";
  const strokeColor = palette.dark
    ? "rgba(148, 163, 184, 0.52)"
    : "rgba(51, 65, 85, 0.42)";
  const louverColor = palette.dark
    ? "rgba(148, 163, 184, 0.34)"
    : "rgba(51, 65, 85, 0.30)";

  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";
  context.fillStyle = palette.dark
    ? "rgba(2, 6, 23, 0.42)"
    : "rgba(15, 23, 42, 0.14)";
  context.beginPath();
  context.ellipse(128, 220, 68, 14, 0, 0, Math.PI * 2);
  context.fill();

  if (host.workerOs === "macos") {
    context.fillStyle = topFill;
    context.strokeStyle = strokeColor;
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(72, 120);
    context.lineTo(86, 98);
    context.lineTo(170, 98);
    context.lineTo(184, 120);
    context.closePath();
    context.fill();
    context.stroke();

    context.fillStyle = frontFill;
    drawRoundedRect(context, 62, 118, 132, 82, 18);
    context.fill();
    context.stroke();

    context.fillStyle = sideFill;
    drawRoundedRect(context, 80, 198, 96, 12, 6);
    context.fill();

    context.fillStyle = louverColor;
    drawRoundedRect(context, 90, 166, 28, 8, 4);
    context.fill();
    drawRoundedRect(context, 126, 166, 12, 8, 4);
    context.fill();

    context.fillStyle = accent;
    context.beginPath();
    context.arc(166, 170, 5.5, 0, Math.PI * 2);
    context.fill();
    context.restore();
    return;
  }

  context.fillStyle = sideFill;
  context.strokeStyle = strokeColor;
  context.lineWidth = 4;
  context.beginPath();
  context.moveTo(154, 48);
  context.lineTo(194, 32);
  context.lineTo(194, 198);
  context.lineTo(154, 214);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = topFill;
  context.beginPath();
  context.moveTo(72, 48);
  context.lineTo(112, 32);
  context.lineTo(194, 32);
  context.lineTo(154, 48);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = frontFill;
  drawRoundedRect(context, 64, 48, 92, 166, 12);
  context.fill();
  context.stroke();

  context.fillStyle = accent;
  drawRoundedRect(context, 76, 62, 7, 138, 3.5);
  context.fill();

  context.fillStyle = louverColor;
  for (let slotIndex = 0; slotIndex < 5; slotIndex += 1) {
    drawRoundedRect(context, 94, 68 + slotIndex * 18, 48, 8, 3);
    context.fill();
  }

  context.strokeStyle = accent;
  context.lineWidth = 4.5;
  context.beginPath();
  context.arc(134, 184, 10, 0, Math.PI * 2);
  context.stroke();

  context.fillStyle = accent;
  context.beginPath();
  context.arc(134, 184, 3.5, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

export function createFallbackWorkerHostTexture(
  host: WorkerHostVisualInput,
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<[WorkerHostVisualInput, TopologyThemePalette]> | null {
  return createSpriteTextureAsset(
    256,
    256,
    maxAnisotropy,
    drawFallbackWorkerHost,
    host,
    palette,
  );
}

function drawFallbackControlPlane(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);
  const accent = palette.hubAccent;
  const frontFill = palette.dark ? "#131e32" : "#e2e8f0";
  const sideFill = palette.dark ? "#0c1425" : "#cbd5e1";
  const topFill = palette.dark ? "#1e2e4a" : "#f1f5f9";
  const strokeColor = palette.dark
    ? "rgba(148, 163, 184, 0.56)"
    : "rgba(51, 65, 85, 0.44)";
  const bayFill = palette.dark
    ? "rgba(15, 23, 42, 0.72)"
    : "rgba(51, 65, 85, 0.16)";
  const bayAccent = palette.dark
    ? "rgba(148, 163, 184, 0.36)"
    : "rgba(51, 65, 85, 0.32)";

  context.save();
  context.lineJoin = "round";
  context.lineCap = "round";
  context.fillStyle = palette.dark
    ? "rgba(2, 6, 23, 0.46)"
    : "rgba(15, 23, 42, 0.14)";
  context.beginPath();
  context.ellipse(128, 218, 78, 15, 0, 0, Math.PI * 2);
  context.fill();

  context.fillStyle = sideFill;
  context.strokeStyle = strokeColor;
  context.lineWidth = 4;
  context.beginPath();
  context.moveTo(174, 74);
  context.lineTo(210, 56);
  context.lineTo(210, 188);
  context.lineTo(174, 206);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = topFill;
  context.beginPath();
  context.moveTo(56, 74);
  context.lineTo(92, 56);
  context.lineTo(210, 56);
  context.lineTo(174, 74);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = frontFill;
  drawRoundedRect(context, 48, 74, 126, 132, 12);
  context.fill();
  context.stroke();

  context.fillStyle = accent;
  drawRoundedRect(context, 60, 88, 6, 104, 3);
  context.fill();

  for (let bayIndex = 0; bayIndex < 4; bayIndex += 1) {
    const bayY = 90 + bayIndex * 26;
    context.fillStyle = bayFill;
    context.strokeStyle = bayAccent;
    context.lineWidth = 2;
    drawRoundedRect(context, 74, bayY, 86, 18, 4);
    context.fill();
    context.stroke();

    context.fillStyle = bayAccent;
    drawRoundedRect(context, 82, bayY + 6, 52, 6, 3);
    context.fill();

    context.fillStyle = accent;
    context.beginPath();
    context.arc(148, bayY + 9, 3.2, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

export function createFallbackControlPlaneTexture(
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<[TopologyThemePalette]> | null {
  return createSpriteTextureAsset(
    256,
    256,
    maxAnisotropy,
    drawFallbackControlPlane,
    palette,
  );
}

function drawFallbackHubIcon(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  node: HubTopologyNode,
  palette: TopologyThemePalette,
) {
  if (node.laboratoryKind === "virtual") {
    drawVirtualHubIcon(context, width, height, palette);
    return;
  }
  if (node.controlPlaneHost) {
    drawFallbackWorkerHost(
      context,
      width,
      height,
      node.controlPlaneHost,
      palette,
    );
    return;
  }
  drawFallbackControlPlane(context, width, height, palette);
}

export function createFallbackHubIconTexture(
  node: HubTopologyNode,
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<[HubTopologyNode, TopologyThemePalette]> | null {
  return createSpriteTextureAsset(
    256,
    256,
    maxAnisotropy,
    drawFallbackHubIcon,
    node,
    palette,
  );
}
