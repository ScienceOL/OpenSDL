import * as THREE from "three";
import type { OsdlWorkerOs } from "../../shared/contract";
import {
  laboratoryLoadLevel,
  workerOsLabel,
} from "../../shared/core/laboratoryDevices";
import type {
  EntryTopologyNode,
  HubControlPlaneHost,
  HubTopologyNode,
  WorkerTopologyNode,
} from "../laboratoryTopologyLayout";
import {
  createSpriteTextureAsset,
  drawControlPlanePill,
  drawRoundedRect,
  FONT_MONO,
  FONT_SANS,
  measureControlPlanePillWidth,
  resolveControlPlanePillMetrics,
  truncateToWidth,
  type SpriteTextureAsset,
} from "./topologyCanvasPrimitives";
import {
  resolveWorkerAccent,
  resolveWorkerHostAccent,
} from "./topologyNodeStyles";
import { createCanvas2d } from "./topologyResources";
import {
  resolveWorkerOsAccent,
  type TopologyThemePalette,
} from "./topologyTheme";

export type { SpriteTextureAsset } from "./topologyCanvasPrimitives";
export {
  createFallbackControlPlaneTexture,
  createFallbackDeviceIconTexture,
  createFallbackHubIconTexture,
  createFallbackWorkerHostTexture,
  createVirtualHubIconTexture,
  type WorkerHostVisualInput,
} from "./topologyFallbackSprites";

function osShortTag(os: OsdlWorkerOs | undefined, compact: boolean): string {
  if (!compact) return workerOsLabel(os) ?? "";
  switch (os) {
    case "windows":
      return "WIN";
    case "ubuntu":
      return "UBU";
    case "linux":
      return "LNX";
    case "macos":
      return "MAC";
    default:
      return "";
  }
}

function drawWorkerOsGlyph(
  context: CanvasRenderingContext2D,
  os: OsdlWorkerOs | undefined,
  centerX: number,
  centerY: number,
  color: string,
) {
  context.save();
  context.fillStyle = color;
  context.strokeStyle = color;
  if (os === "windows") {
    const pane = 19;
    const gap = 3;
    context.fillRect(
      centerX - pane - gap / 2,
      centerY - pane - gap / 2,
      pane,
      pane,
    );
    context.fillRect(centerX + gap / 2, centerY - pane - gap / 2, pane, pane);
    context.fillRect(centerX - pane - gap / 2, centerY + gap / 2, pane, pane);
    context.fillRect(centerX + gap / 2, centerY + gap / 2, pane, pane);
  } else if (os === "ubuntu") {
    context.lineWidth = 5.5;
    context.beginPath();
    context.arc(centerX, centerY, 20, 0, Math.PI * 2);
    context.stroke();
    for (const degrees of [-90, 30, 150]) {
      const radians = (degrees * Math.PI) / 180;
      context.beginPath();
      context.arc(
        centerX + Math.cos(radians) * 24,
        centerY + Math.sin(radians) * 24,
        6.5,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  } else if (os === "linux") {
    context.lineWidth = 4.5;
    drawRoundedRect(context, centerX - 22, centerY - 17, 44, 34, 6);
    context.stroke();
    context.beginPath();
    context.moveTo(centerX - 12, centerY - 7);
    context.lineTo(centerX - 2, centerY);
    context.lineTo(centerX - 12, centerY + 7);
    context.stroke();
    context.fillRect(centerX + 2, centerY + 4, 12, 4.5);
  } else if (os === "macos") {
    context.beginPath();
    context.arc(centerX, centerY + 4, 17, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.ellipse(
      centerX + 3,
      centerY - 17,
      4,
      8,
      Math.PI / 5,
      0,
      Math.PI * 2,
    );
    context.fill();
  } else {
    context.lineWidth = 4.5;
    drawRoundedRect(context, centerX - 16, centerY - 16, 32, 32, 5);
    context.stroke();
    context.fillRect(centerX - 6, centerY - 6, 12, 12);
  }
  context.restore();
}

export function createHaloTexture(
  innerColor: string,
  midColor: string,
): THREE.CanvasTexture | null {
  const created = createCanvas2d(128, 128);
  if (!created) return null;
  const { canvas, context } = created;
  const gradient = context.createRadialGradient(64, 64, 2, 64, 64, 62);
  gradient.addColorStop(0, innerColor);
  gradient.addColorStop(0.45, midColor);
  gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function resolveHubCardBorder(palette: TopologyThemePalette): string {
  return palette.dark
    ? "rgba(56, 189, 248, 0.58)"
    : "rgba(2, 132, 199, 0.44)";
}

function drawTopAccentBar(
  context: CanvasRenderingContext2D,
  padX: number,
  padY: number,
  width: number,
  boxWidth: number,
  accentColor: string,
) {
  const barGradient = context.createLinearGradient(
    padX + 24,
    0,
    width - padX - 24,
    0,
  );
  barGradient.addColorStop(0, "rgba(0, 0, 0, 0)");
  barGradient.addColorStop(0.5, accentColor);
  barGradient.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.fillStyle = barGradient;
  context.fillRect(padX + 32, padY + 2, boxWidth - 64, 5);
}

interface HostBadgeHeaderOptions {
  readonly workerId: string;
  readonly workerOs?: OsdlWorkerOs;
  readonly compact: boolean;
  readonly osColor: string;
  readonly pillLabel: string;
  readonly nameStartX: number;
  readonly rightEdge: number;
  readonly nameY: number;
  readonly tagY: number;
  readonly tagFontSize: number;
  readonly tagGap: number;
  readonly baseNameFontSize: number;
  readonly minNameFontSize: number;
  readonly pillFontSize: number;
  readonly pillGap: number;
  readonly palette: TopologyThemePalette;
}

function drawHostBadgeHeader(
  context: CanvasRenderingContext2D,
  options: HostBadgeHeaderOptions,
) {
  const {
    workerId,
    workerOs,
    compact,
    osColor,
    pillLabel,
    nameStartX,
    rightEdge,
    nameY,
    tagY,
    tagFontSize,
    tagGap,
    baseNameFontSize,
    minNameFontSize,
    pillFontSize,
    pillGap,
    palette,
  } = options;

  const tag = osShortTag(workerOs, compact);
  context.textBaseline = "middle";
  let tagReserve = 0;
  if (tag) {
    context.font = `700 ${tagFontSize}px ${FONT_MONO}`;
    context.fillStyle = osColor;
    context.textAlign = "right";
    context.fillText(tag, rightEdge, tagY);
    tagReserve = context.measureText(tag).width + tagGap;
  }

  const headerRightLimit = rightEdge - tagReserve;
  const availableWidth = Math.max(0, headerRightLimit - nameStartX);
  if (availableWidth <= 0) return;

  const trimmedPill = pillLabel.trim();
  const rawPillWidth = trimmedPill
    ? measureControlPlanePillWidth(context, trimmedPill, pillFontSize)
    : 0;
  const minNameReserve = Math.min(availableWidth, 64);
  const pillBudget =
    trimmedPill && rawPillWidth > 0
      ? Math.min(
          rawPillWidth,
          Math.max(0, availableWidth - minNameReserve - pillGap),
        )
      : 0;
  const pillMetrics =
    pillBudget > 0
      ? resolveControlPlanePillMetrics(
          context,
          trimmedPill,
          pillFontSize,
          pillBudget,
        )
      : { displayLabel: "", pillWidth: 0 };
  const hasPill = pillMetrics.pillWidth > 0;
  const maxNameWidth = hasPill
    ? Math.max(0, availableWidth - pillGap - pillMetrics.pillWidth)
    : availableWidth;

  let nameFontSize = baseNameFontSize;
  context.textAlign = "left";
  context.font = `700 ${nameFontSize}px ${FONT_SANS}`;
  while (
    nameFontSize > minNameFontSize &&
    context.measureText(workerId).width > maxNameWidth
  ) {
    nameFontSize -= 2;
    context.font = `700 ${nameFontSize}px ${FONT_SANS}`;
  }

  const displayName = truncateToWidth(context, workerId, maxNameWidth);
  const measuredNameWidth = context.measureText(displayName).width;
  context.fillStyle = palette.labelText;
  if (measuredNameWidth > maxNameWidth && maxNameWidth > 0) {
    context.save();
    context.beginPath();
    context.rect(
      nameStartX,
      nameY - nameFontSize,
      maxNameWidth,
      nameFontSize * 2,
    );
    context.clip();
    context.fillText(displayName, nameStartX, nameY);
    context.restore();
  } else {
    context.fillText(displayName, nameStartX, nameY);
  }

  if (hasPill) {
    const occupiedNameWidth = Math.min(measuredNameWidth, maxNameWidth);
    const pillX = nameStartX + occupiedNameWidth + pillGap;
    const remainingForPill = Math.max(0, headerRightLimit - pillX);
    drawControlPlanePill(
      context,
      trimmedPill,
      pillX,
      nameY,
      palette,
      pillFontSize,
      remainingForPill,
    );
  }
}

function drawLoadMetricSegments(
  context: CanvasRenderingContext2D,
  options: {
    readonly cpuTitle: string;
    readonly cpuLabel: string;
    readonly cpuRatio?: number;
    readonly memoryTitle: string;
    readonly memoryPercentLabel: string;
    readonly memoryRatio?: number;
    readonly startX: number;
    readonly rowY: number;
    readonly maxWidth: number;
    readonly clipTop: number;
    readonly clipHeight: number;
    readonly initialFontSize: number;
    readonly palette: TopologyThemePalette;
  },
) {
  const {
    cpuTitle,
    cpuLabel,
    cpuRatio,
    memoryTitle,
    memoryPercentLabel,
    memoryRatio,
    startX,
    rowY,
    maxWidth,
    clipTop,
    clipHeight,
    initialFontSize,
    palette,
  } = options;
  const cpuLevel = laboratoryLoadLevel(cpuRatio);
  const memoryLevel = laboratoryLoadLevel(memoryRatio);
  const segments: { readonly text: string; readonly color: string }[] = [];
  if (cpuRatio !== undefined) {
    segments.push({ text: `${cpuTitle} `, color: palette.labelSubtext });
    segments.push({
      text: cpuLabel,
      color:
        cpuLevel === "critical"
          ? palette.cpuHot
          : cpuLevel === "warning"
            ? palette.cpuWarn
            : palette.cpuHealthy,
    });
  }
  if (memoryRatio !== undefined) {
    if (cpuRatio !== undefined) {
      segments.push({ text: " · ", color: palette.labelMuted });
    }
    segments.push({ text: `${memoryTitle} `, color: palette.labelSubtext });
    segments.push({
      text: memoryPercentLabel,
      color:
        memoryLevel === "critical"
          ? palette.cpuHot
          : memoryLevel === "warning"
            ? palette.cpuWarn
            : palette.memColor,
    });
  }
  const combinedText = segments.map((segment) => segment.text).join("");
  let metricsFontSize = initialFontSize;
  context.font = `700 ${metricsFontSize}px ${FONT_MONO}`;
  while (
    metricsFontSize > 20 &&
    context.measureText(combinedText).width > maxWidth
  ) {
    metricsFontSize -= 2;
    context.font = `700 ${metricsFontSize}px ${FONT_MONO}`;
  }
  context.save();
  context.beginPath();
  context.rect(startX, clipTop, maxWidth, clipHeight);
  context.clip();
  context.textAlign = "left";
  context.textBaseline = "middle";
  let cursorX = startX;
  for (const segment of segments) {
    context.fillStyle = segment.color;
    context.fillText(segment.text, cursorX, rowY);
    cursorX += context.measureText(segment.text).width;
  }
  context.restore();
}

function drawCoHostedHubLabel(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  node: HubTopologyNode,
  host: HubControlPlaneHost,
  statusSummary: string,
  compact: boolean,
  palette: TopologyThemePalette,
) {
  const cpuLevel = laboratoryLoadLevel(host.cpuRatio);
  const memoryLevel = laboratoryLoadLevel(host.memoryRatio);
  const criticalLoad = cpuLevel === "critical" || memoryLevel === "critical";
  const warnLoad = cpuLevel === "warning" || memoryLevel === "warning";
  const topBarColor = host.online
    ? resolveWorkerOsAccent(host.workerOs, palette)
    : palette.cpuWarn;
  const borderColor = !host.online
    ? palette.badgeWarnBorder
    : criticalLoad
      ? palette.badgeCriticalBorder
      : warnLoad
        ? palette.badgeWarnBorder
        : resolveHubCardBorder(palette);

  const padX = 12;
  const padY = 12;
  const boxWidth = width - padX * 2;
  const boxHeight = height - padY * 2;
  const rightEdge = width - padX - 22;

  context.save();
  context.fillStyle = palette.badgeBackground;
  context.strokeStyle = borderColor;
  context.lineWidth = 4;
  drawRoundedRect(context, padX, padY, boxWidth, boxHeight, 24);
  context.fill();
  context.stroke();
  drawTopAccentBar(context, padX, padY, width, boxWidth, topBarColor);
  context.restore();

  const glyphColor = resolveWorkerHostAccent(host, palette);
  drawWorkerOsGlyph(context, host.workerOs, 58, 64, glyphColor);
  drawHostBadgeHeader(context, {
    workerId: host.workerId,
    workerOs: host.workerOs,
    compact,
    osColor: glyphColor,
    pillLabel: node.controlPlaneShortLabel,
    nameStartX: 98,
    rightEdge,
    nameY: 64,
    tagY: 64,
    tagFontSize: 24,
    tagGap: 16,
    baseNameFontSize: compact ? 38 : 36,
    minNameFontSize: 26,
    pillFontSize: 22,
    pillGap: 12,
    palette,
  });

  const metricsStartX = 38;
  const maxMetricsWidth = rightEdge - metricsStartX;
  const hasLoad =
    host.online &&
    (host.cpuRatio !== undefined || host.memoryRatio !== undefined);
  if (hasLoad) {
    drawLoadMetricSegments(context, {
      cpuTitle: host.cpuTitle,
      cpuLabel: host.cpuLabel,
      cpuRatio: host.cpuRatio,
      memoryTitle: host.memoryTitle,
      memoryPercentLabel: host.memoryPercentLabel,
      memoryRatio: host.memoryRatio,
      startX: metricsStartX,
      rowY: 134,
      maxWidth: maxMetricsWidth,
      clipTop: 102,
      clipHeight: 64,
      initialFontSize: compact ? 30 : 28,
      palette,
    });
  } else if (!host.online) {
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.font = `700 ${compact ? 28 : 26}px ${FONT_SANS}`;
    context.fillStyle = palette.cpuWarn;
    context.fillText(
      truncateToWidth(context, host.offlineLabel, maxMetricsWidth),
      metricsStartX,
      134,
    );
  } else {
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.font = `700 ${compact ? 28 : 26}px ${FONT_MONO}`;
    context.fillStyle = palette.labelSubtext;
    context.fillText(
      truncateToWidth(context, host.subtitle, maxMetricsWidth),
      metricsStartX,
      134,
    );
  }

  context.save();
  context.strokeStyle = palette.dark
    ? "rgba(148, 163, 184, 0.22)"
    : "rgba(100, 116, 139, 0.22)";
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(padX + 24, 178);
  context.lineTo(width - padX - 24, 178);
  context.stroke();
  context.restore();

  const statusColor =
    node.totalCount > 0 && node.onlineCount === 0
      ? palette.offlineDot
      : palette.deviceDotOnline;
  const maxFooterWidth = width - padX * 2 - 48;
  const separatorText = " · ";
  context.textBaseline = "middle";
  context.textAlign = "left";
  context.font = `700 22px ${FONT_MONO}`;
  const formattedStatus = truncateToWidth(
    context,
    `● ${statusSummary}`,
    maxFooterWidth * 0.56,
  );
  const statusWidth = context.measureText(formattedStatus).width;
  context.font = `600 22px ${FONT_SANS}`;
  const separatorWidth = context.measureText(separatorText).width;
  const labMaxWidth = Math.max(
    60,
    maxFooterWidth - statusWidth - separatorWidth,
  );
  const labText = truncateToWidth(context, node.laboratoryName, labMaxWidth);
  const labWidth = context.measureText(labText).width;
  const footerStartX = Math.max(
    padX + 24,
    (width - (labWidth + separatorWidth + statusWidth)) / 2,
  );

  context.fillStyle = palette.labelSubtext;
  context.fillText(labText, footerStartX, 208);
  context.fillStyle = palette.labelMuted;
  context.fillText(separatorText, footerStartX + labWidth, 208);
  context.font = `700 22px ${FONT_MONO}`;
  context.fillStyle = statusColor;
  context.fillText(
    formattedStatus,
    footerStartX + labWidth + separatorWidth,
    208,
  );
}

function drawHubLabel(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  node: HubTopologyNode,
  statusSummary: string,
  compact: boolean,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);

  if (node.controlPlaneHost) {
    drawCoHostedHubLabel(
      context,
      width,
      height,
      node,
      node.controlPlaneHost,
      statusSummary,
      compact,
      palette,
    );
    return;
  }

  const statusColor =
    node.totalCount > 0 && node.onlineCount === 0
      ? palette.offlineDot
      : palette.deviceDotOnline;

  if (node.laboratoryKind === "physical") {
    const padX = 14;
    const padY = 10;
    const boxWidth = width - padX * 2;
    const boxHeight = height - padY * 2;
    context.save();
    context.fillStyle = palette.badgeBackground;
    context.strokeStyle = resolveHubCardBorder(palette);
    context.lineWidth = 3.5;
    drawRoundedRect(context, padX, padY, boxWidth, boxHeight, 20);
    context.fill();
    context.stroke();
    drawTopAccentBar(context, padX, padY, width, boxWidth, palette.hubAccent);
    context.restore();

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `700 ${compact ? 34 : 36}px ${FONT_SANS}`;
    context.fillStyle = palette.labelText;
    context.fillText(
      truncateToWidth(context, node.laboratoryName, width - 64),
      width / 2,
      44,
    );

    const pillLabel = node.controlPlaneLabel.trim();
    if (pillLabel) {
      const maxPillWidth = width - 64;
      const { pillWidth } = resolveControlPlanePillMetrics(
        context,
        pillLabel,
        20,
        maxPillWidth,
      );
      if (pillWidth > 0) {
        drawControlPlanePill(
          context,
          pillLabel,
          (width - pillWidth) / 2,
          88,
          palette,
          20,
          maxPillWidth,
        );
      }
    }

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `700 24px ${FONT_MONO}`;
    context.fillStyle = statusColor;
    context.fillText(
      truncateToWidth(context, `● ${statusSummary}`, width - 64),
      width / 2,
      128,
    );
    return;
  }

  context.fillStyle = palette.badgeBackground;
  context.strokeStyle = palette.badgeBorder;
  context.lineWidth = 3.5;
  drawRoundedRect(context, 14, 10, width - 28, height - 20, 20);
  context.fill();
  context.stroke();

  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `700 ${compact ? 36 : 38}px ${FONT_SANS}`;
  context.fillStyle = palette.labelText;
  const title = truncateToWidth(context, node.laboratoryName, width - 64);
  context.fillText(title, width / 2, 46);

  context.font = `700 26px ${FONT_MONO}`;
  context.fillStyle = statusColor;
  const formattedStatus = truncateToWidth(
    context,
    `● ${statusSummary}`,
    width - 64,
  );
  context.fillText(formattedStatus, width / 2, 90);
}

function resolveHubLabelCanvasHeight(node: HubTopologyNode): number {
  if (node.controlPlaneHost) return 248;
  return node.laboratoryKind === "physical" ? 156 : 128;
}

export function createHubLabelTexture(
  node: HubTopologyNode,
  statusSummary: string,
  compact: boolean,
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<
  [HubTopologyNode, string, boolean, TopologyThemePalette]
> | null {
  return createSpriteTextureAsset(
    512,
    resolveHubLabelCanvasHeight(node),
    maxAnisotropy,
    drawHubLabel,
    node,
    statusSummary,
    compact,
    palette,
  );
}

function drawWorkerBadge(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  node: WorkerTopologyNode,
  compact: boolean,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);

  const osColor = resolveWorkerAccent(node, palette);
  const cpuLevel = laboratoryLoadLevel(node.cpuRatio);
  const memoryLevel = laboratoryLoadLevel(node.memoryRatio);
  const criticalLoad = cpuLevel === "critical" || memoryLevel === "critical";
  const warnLoad = cpuLevel === "warning" || memoryLevel === "warning";
  const borderColor = !node.online
    ? palette.badgeOfflineBorder
    : criticalLoad
      ? palette.badgeCriticalBorder
      : warnLoad
        ? palette.badgeWarnBorder
        : palette.badgeBorder;

  const padX = 12;
  const padY = 20;
  const boxWidth = width - padX * 2;
  const boxHeight = height - padY * 2;

  context.save();
  context.fillStyle = palette.badgeBackground;
  context.strokeStyle = borderColor;
  context.lineWidth = 4.5;
  drawRoundedRect(context, padX, padY, boxWidth, boxHeight, 28);
  context.fill();
  context.stroke();

  if (node.online) {
    drawTopAccentBar(context, padX, padY, width, boxWidth, osColor);
  }
  context.restore();

  drawWorkerOsGlyph(context, node.workerOs, 68, height / 2, osColor);
  drawHostBadgeHeader(context, {
    workerId: node.workerId,
    workerOs: node.workerOs,
    compact,
    osColor,
    pillLabel:
      node.isControlPlane && node.controlPlaneShortLabel
        ? node.controlPlaneShortLabel
        : "",
    nameStartX: 114,
    rightEdge: width - padX - 24,
    nameY: 90,
    tagY: 92,
    tagFontSize: 30,
    tagGap: 20,
    baseNameFontSize: compact ? 52 : 50,
    minNameFontSize: 30,
    pillFontSize: 24,
    pillGap: 12,
    palette,
  });

  const rowY = 172;
  const maxMetricsWidth = width - padX - 24 - 114;
  const hasLoad =
    node.online &&
    (node.cpuRatio !== undefined || node.memoryRatio !== undefined);
  if (hasLoad) {
    drawLoadMetricSegments(context, {
      cpuTitle: node.cpuTitle,
      cpuLabel: node.cpuLabel,
      cpuRatio: node.cpuRatio,
      memoryTitle: node.memoryTitle,
      memoryPercentLabel: node.memoryPercentLabel,
      memoryRatio: node.memoryRatio,
      startX: 114,
      rowY,
      maxWidth: maxMetricsWidth,
      clipTop: padY,
      clipHeight: boxHeight,
      initialFontSize: compact ? 34 : 32,
      palette,
    });
  } else {
    context.font = `700 ${compact ? 34 : 32}px ${FONT_MONO}`;
    context.fillStyle = palette.labelSubtext;
    const fallbackText = truncateToWidth(
      context,
      node.subtitle,
      maxMetricsWidth,
    );
    context.fillText(fallbackText, 114, rowY);
  }
}

export function createWorkerBadgeTexture(
  node: WorkerTopologyNode,
  compact: boolean,
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<
  [WorkerTopologyNode, boolean, TopologyThemePalette]
> | null {
  return createSpriteTextureAsset(
    512,
    256,
    maxAnisotropy,
    drawWorkerBadge,
    node,
    compact,
    palette,
  );
}

function drawDeviceLabel(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  node: EntryTopologyNode,
  compact: boolean,
  palette: TopologyThemePalette,
) {
  context.clearRect(0, 0, width, height);

  const dotColor = !node.online
    ? palette.offlineDot
    : node.kind === "camera"
      ? palette.cameraDotOnline
      : palette.deviceDotOnline;
  context.textBaseline = "middle";

  const fontSize = compact ? 50 : 44;
  context.font = `700 ${fontSize}px ${FONT_SANS}`;
  const dotRadius = compact ? 9.5 : 8.5;
  const dotGap = 14;
  const displayLabel = truncateToWidth(
    context,
    node.label,
    width - 68 - dotRadius * 2 - dotGap,
  );
  const textWidth = context.measureText(displayLabel).width;
  const totalWidth = dotRadius * 2 + dotGap + textWidth;
  const startX = (width - totalWidth) / 2;
  const mainY = compact ? height * 0.5 : height * 0.36;

  let subtitleWidth = 0;
  if (!compact && node.subtitle) {
    context.font = `600 27px ${FONT_MONO}`;
    subtitleWidth = Math.min(
      width - 42,
      context.measureText(node.subtitle).width,
    );
    context.font = `700 ${fontSize}px ${FONT_SANS}`;
  }
  const boxWidth = Math.min(
    width - 12,
    Math.max(totalWidth + 40, subtitleWidth + 36, 210),
  );
  const boxHeight = compact ? 84 : 106;
  const boxX = (width - boxWidth) / 2;
  const boxY = (height - boxHeight) / 2;
  context.fillStyle = palette.labelBackground;
  drawRoundedRect(context, boxX, boxY, boxWidth, boxHeight, 20);
  context.fill();
  if (palette.labelBorder) {
    context.strokeStyle = palette.labelBorder;
    context.lineWidth = 2;
    context.stroke();
  }

  context.save();
  context.shadowColor = dotColor;
  context.shadowBlur = palette.dark ? 12 : 4;
  context.fillStyle = dotColor;
  context.beginPath();
  context.arc(startX + dotRadius, mainY, dotRadius, 0, Math.PI * 2);
  context.fill();
  context.restore();

  context.fillStyle = palette.labelText;
  context.textAlign = "left";
  context.fillText(displayLabel, startX + dotRadius * 2 + dotGap, mainY);

  if (!compact && node.subtitle) {
    context.font = `600 27px ${FONT_MONO}`;
    context.fillStyle = palette.labelSubtext;
    context.textAlign = "center";
    const displaySub = truncateToWidth(context, node.subtitle, boxWidth - 30);
    context.fillText(displaySub, width / 2, height * 0.77);
  }
}

export function createDeviceLabelTexture(
  node: EntryTopologyNode,
  compact: boolean,
  palette: TopologyThemePalette,
  maxAnisotropy: number,
): SpriteTextureAsset<
  [EntryTopologyNode, boolean, TopologyThemePalette]
> | null {
  return createSpriteTextureAsset(
    512,
    128,
    maxAnisotropy,
    drawDeviceLabel,
    node,
    compact,
    palette,
  );
}
