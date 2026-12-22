import type { OsdlWorkerOs } from "../../shared/contract";

export type TopologyThemeKind = "physical" | "virtual";

export interface TopologyOsAccentPalette {
  readonly windows: string;
  readonly ubuntu: string;
  readonly linux: string;
  readonly macos: string;
  readonly fallback: string;
}

export interface TopologyThemePalette {
  readonly dark: boolean;
  readonly backgroundHex: string;
  readonly pointInnerHex: string;
  readonly pointMidHex: string;
  readonly pointOuterHex: string;
  readonly pointDeepHex: string;
  readonly pointDotInner: string;
  readonly pointDotMid: string;
  readonly pointDotOuter: string;
  readonly pointDotEdge: string;
  readonly additiveBlending: boolean;
  readonly ringColors: readonly [number, number, number, number];
  readonly ringOpacities: readonly [number, number, number, number];
  readonly hubHaloInner: string;
  readonly hubHaloMid: string;
  readonly workerHaloInner: string;
  readonly workerHaloMid: string;
  readonly deviceHaloInner: string;
  readonly deviceHaloMid: string;
  readonly cameraHaloInner: string;
  readonly cameraHaloMid: string;
  readonly offlineHaloInner: string;
  readonly offlineHaloMid: string;
  readonly badgeBackground: string;
  readonly badgeBorder: string;
  readonly badgeWarnBorder: string;
  readonly badgeCriticalBorder: string;
  readonly badgeOfflineBorder: string;
  readonly labelBackground: string;
  readonly labelBorder: string | null;
  readonly labelText: string;
  readonly labelSubtext: string;
  readonly labelMuted: string;
  readonly hubAccent: string;
  readonly virtualHubLiquidColor: string;
  readonly deviceLinkColor: string;
  readonly cameraLinkColor: string;
  readonly offlineLinkColor: string;
  readonly dimmedLinkColor: string;
  readonly deviceDotOnline: string;
  readonly cameraDotOnline: string;
  readonly offlineDot: string;
  readonly cpuHealthy: string;
  readonly cpuWarn: string;
  readonly cpuHot: string;
  readonly memColor: string;
  readonly osAccents: TopologyOsAccentPalette;
}

const DARK_PHYSICAL_PALETTE: TopologyThemePalette =
  Object.freeze<TopologyThemePalette>({
    dark: true,
    backgroundHex: "#070b14",
    pointInnerHex: "#38bdf8",
    pointMidHex: "#2dd4bf",
    pointOuterHex: "#3b82f6",
    pointDeepHex: "#1e3a5f",
    pointDotInner: "rgba(255, 255, 255, 1.0)",
    pointDotMid: "rgba(186, 238, 255, 0.90)",
    pointDotOuter: "rgba(56, 189, 248, 0.28)",
    pointDotEdge: "rgba(7, 11, 20, 0.0)",
    additiveBlending: true,
    ringColors: [0x38bdf8, 0x38bdf8, 0x2dd4bf, 0x6366f1],
    ringOpacities: [0.56, 0.34, 0.28, 0.24],
    hubHaloInner: "rgba(56, 189, 248, 0.48)",
    hubHaloMid: "rgba(99, 102, 241, 0.16)",
    workerHaloInner: "rgba(129, 140, 248, 0.44)",
    workerHaloMid: "rgba(99, 102, 241, 0.14)",
    deviceHaloInner: "rgba(45, 212, 191, 0.34)",
    deviceHaloMid: "rgba(14, 165, 233, 0.08)",
    cameraHaloInner: "rgba(56, 189, 248, 0.42)",
    cameraHaloMid: "rgba(6, 182, 212, 0.10)",
    offlineHaloInner: "rgba(148, 163, 184, 0.22)",
    offlineHaloMid: "rgba(71, 85, 105, 0.06)",
    badgeBackground: "rgba(8, 16, 33, 0.92)",
    badgeBorder: "rgba(129, 140, 248, 0.68)",
    badgeWarnBorder: "rgba(251, 191, 36, 0.78)",
    badgeCriticalBorder: "rgba(248, 113, 113, 0.85)",
    badgeOfflineBorder: "rgba(100, 116, 139, 0.55)",
    labelBackground: "rgba(7, 12, 24, 0.80)",
    labelBorder: null,
    labelText: "#f8fafc",
    labelSubtext: "#94b0d1",
    labelMuted: "#64748b",
    hubAccent: "#38bdf8",
    virtualHubLiquidColor: "#a5b4fc",
    deviceLinkColor: "#2dd4bf",
    cameraLinkColor: "#38bdf8",
    offlineLinkColor: "#64748b",
    dimmedLinkColor: "#334155",
    deviceDotOnline: "#34d399",
    cameraDotOnline: "#38bdf8",
    offlineDot: "#64748b",
    cpuHealthy: "#34d399",
    cpuWarn: "#fbbf24",
    cpuHot: "#f87171",
    memColor: "#7dd3fc",
    osAccents: {
      windows: "#38bdf8",
      ubuntu: "#fb923c",
      linux: "#fbbf24",
      macos: "#e2e8f0",
      fallback: "#818cf8",
    },
  });

const DARK_VIRTUAL_PALETTE: TopologyThemePalette =
  Object.freeze<TopologyThemePalette>({
    ...DARK_PHYSICAL_PALETTE,
    pointInnerHex: "#a78bfa",
    pointMidHex: "#38bdf8",
    pointOuterHex: "#6366f1",
    pointDeepHex: "#2e1f5e",
    pointDotMid: "rgba(221, 214, 254, 0.92)",
    pointDotOuter: "rgba(139, 92, 246, 0.30)",
    ringColors: [0xa78bfa, 0x818cf8, 0x38bdf8, 0x6366f1],
    hubHaloInner: "rgba(167, 139, 250, 0.52)",
    hubHaloMid: "rgba(99, 102, 241, 0.18)",
    workerHaloInner: "rgba(167, 139, 250, 0.46)",
    workerHaloMid: "rgba(139, 92, 246, 0.16)",
    badgeBorder: "rgba(167, 139, 250, 0.68)",
    hubAccent: "#a78bfa",
    virtualHubLiquidColor: "#c4b5fd",
  });

const LIGHT_PHYSICAL_PALETTE: TopologyThemePalette =
  Object.freeze<TopologyThemePalette>({
    dark: false,
    backgroundHex: "#f4f7fb",
    pointInnerHex: "#0284c7",
    pointMidHex: "#0d9488",
    pointOuterHex: "#4f46e5",
    pointDeepHex: "#94a3b8",
    pointDotInner: "rgba(14, 116, 144, 0.92)",
    pointDotMid: "rgba(2, 132, 199, 0.68)",
    pointDotOuter: "rgba(56, 189, 248, 0.22)",
    pointDotEdge: "rgba(244, 247, 251, 0.0)",
    additiveBlending: false,
    ringColors: [0x0284c7, 0x0ea5e9, 0x0d9488, 0x6366f1],
    ringOpacities: [0.42, 0.28, 0.24, 0.2],
    hubHaloInner: "rgba(14, 165, 233, 0.26)",
    hubHaloMid: "rgba(99, 102, 241, 0.08)",
    workerHaloInner: "rgba(99, 102, 241, 0.24)",
    workerHaloMid: "rgba(79, 70, 229, 0.06)",
    deviceHaloInner: "rgba(16, 185, 129, 0.22)",
    deviceHaloMid: "rgba(14, 165, 233, 0.05)",
    cameraHaloInner: "rgba(6, 182, 212, 0.26)",
    cameraHaloMid: "rgba(14, 165, 233, 0.06)",
    offlineHaloInner: "rgba(100, 116, 139, 0.16)",
    offlineHaloMid: "rgba(100, 116, 139, 0.03)",
    badgeBackground: "rgba(255, 255, 255, 0.94)",
    badgeBorder: "rgba(79, 70, 229, 0.45)",
    badgeWarnBorder: "rgba(217, 119, 6, 0.62)",
    badgeCriticalBorder: "rgba(220, 38, 38, 0.74)",
    badgeOfflineBorder: "rgba(148, 163, 184, 0.62)",
    labelBackground: "rgba(255, 255, 255, 0.90)",
    labelBorder: "rgba(148, 163, 184, 0.35)",
    labelText: "#0f172a",
    labelSubtext: "#475569",
    labelMuted: "#64748b",
    hubAccent: "#0284c7",
    virtualHubLiquidColor: "#4338ca",
    deviceLinkColor: "#0d9488",
    cameraLinkColor: "#06b6d4",
    offlineLinkColor: "#94a3b8",
    dimmedLinkColor: "#94a3b8",
    deviceDotOnline: "#10b981",
    cameraDotOnline: "#06b6d4",
    offlineDot: "#94a3b8",
    cpuHealthy: "#059669",
    cpuWarn: "#d97706",
    cpuHot: "#dc2626",
    memColor: "#0284c7",
    osAccents: {
      windows: "#0284c7",
      ubuntu: "#ea580c",
      linux: "#d97706",
      macos: "#334155",
      fallback: "#4f46e5",
    },
  });

const LIGHT_VIRTUAL_PALETTE: TopologyThemePalette =
  Object.freeze<TopologyThemePalette>({
    ...LIGHT_PHYSICAL_PALETTE,
    pointInnerHex: "#7c3aed",
    pointMidHex: "#0284c7",
    pointOuterHex: "#4f46e5",
    pointDotInner: "rgba(109, 40, 217, 0.92)",
    pointDotMid: "rgba(124, 58, 237, 0.65)",
    pointDotOuter: "rgba(139, 92, 246, 0.20)",
    ringColors: [0x7c3aed, 0x6366f1, 0x0284c7, 0x4f46e5],
    hubHaloInner: "rgba(124, 58, 237, 0.26)",
    workerHaloInner: "rgba(124, 58, 237, 0.24)",
    workerHaloMid: "rgba(109, 40, 217, 0.06)",
    badgeBorder: "rgba(124, 58, 237, 0.45)",
    hubAccent: "#7c3aed",
    virtualHubLiquidColor: "#6d28d9",
  });

export function resolveWorkerOsAccent(
  os: OsdlWorkerOs | undefined,
  palette: TopologyThemePalette,
): string {
  return os ? palette.osAccents[os] : palette.osAccents.fallback;
}

export function resolveTopologyThemePalette(
  dark: boolean,
  laboratoryKind: TopologyThemeKind,
): TopologyThemePalette {
  if (dark) {
    return laboratoryKind === "virtual"
      ? DARK_VIRTUAL_PALETTE
      : DARK_PHYSICAL_PALETTE;
  }
  return laboratoryKind === "virtual"
    ? LIGHT_VIRTUAL_PALETTE
    : LIGHT_PHYSICAL_PALETTE;
}
