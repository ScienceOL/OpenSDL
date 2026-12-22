export type OpenSDLCameraRotation = 0 | 90 | 180 | 270;
export type OpenSDLCameraFit = "contain" | "cover";
export type OpenSDLCameraGuide = "none" | "grid" | "crosshair";
export type OpenSDLCameraChannel = "depth" | "ir" | "color";

export const OPENSDL_DASHBOARD_COLUMNS = 12;
export const OPENSDL_DASHBOARD_MAX_HEIGHT = 24;
export const OPENSDL_DASHBOARD_MAX_Y = 500;

export interface OpenSDLCameraViewPreference {
  mirrorX?: boolean;
  flipY?: boolean;
  rotation?: OpenSDLCameraRotation;
  fit?: OpenSDLCameraFit;
  guide?: OpenSDLCameraGuide;
  channel?: OpenSDLCameraChannel;
}

export type OpenSDLCameraViewPreferences = Record<
  string,
  Record<string, OpenSDLCameraViewPreference>
>;

export interface OpenSDLCameraViewSettings {
  read(
    scopeId: string,
    sourceId: string,
  ): OpenSDLCameraViewPreference | undefined;
  write(
    scopeId: string,
    sourceId: string,
    preference: OpenSDLCameraViewPreference | undefined,
  ): void;
  subscribe?(listener: () => void): () => void;
}

export interface OpenSDLDashboardGridRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OpenSDLDashboardPanel {
  sourceId: string;
  grid: OpenSDLDashboardGridRect;
}

export interface OpenSDLDashboardSettings {
  read(id: string): OpenSDLDashboardPanel[] | undefined;
  write(id: string, panels: OpenSDLDashboardPanel[]): void;
  writeMany?(entries: Readonly<Record<string, OpenSDLDashboardPanel[]>>): void;
  subscribe?(listener: () => void): () => void;
}

export type OpenSDLDashboardLayouts = Record<string, OpenSDLDashboardPanel[]>;

const GRID_RECT_KEYS = ["x", "y", "w", "h"] as const;
const DASHBOARD_PANEL_KEYS = ["sourceId", "grid"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function hasExactEnumerableKeys(
  value: Record<string, unknown>,
  expectedKeys: readonly string[],
): boolean {
  return (
    Object.keys(value).length === expectedKeys.length &&
    expectedKeys.every((key) =>
      Object.prototype.propertyIsEnumerable.call(value, key),
    )
  );
}

function isSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

function isOpenSDLCameraRotation(
  value: unknown,
): value is OpenSDLCameraRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

function isOpenSDLCameraFit(value: unknown): value is OpenSDLCameraFit {
  return value === "contain" || value === "cover";
}

function isOpenSDLCameraGuide(value: unknown): value is OpenSDLCameraGuide {
  return value === "none" || value === "grid" || value === "crosshair";
}

function isOpenSDLCameraChannel(
  value: unknown,
): value is OpenSDLCameraChannel {
  return value === "depth" || value === "ir" || value === "color";
}

export function isOpenSDLCameraViewPreference(
  value: unknown,
): value is OpenSDLCameraViewPreference {
  if (!isPlainObject(value)) return false;
  return Object.entries(value).every(([key, entry]) => {
    switch (key) {
      case "mirrorX":
      case "flipY":
        return entry === undefined || typeof entry === "boolean";
      case "rotation":
        return entry === undefined || isOpenSDLCameraRotation(entry);
      case "fit":
        return entry === undefined || isOpenSDLCameraFit(entry);
      case "guide":
        return entry === undefined || isOpenSDLCameraGuide(entry);
      case "channel":
        return entry === undefined || isOpenSDLCameraChannel(entry);
      default:
        return false;
    }
  });
}

export function isOpenSDLCameraViewPreferences(
  value: unknown,
): value is OpenSDLCameraViewPreferences {
  if (!isPlainObject(value)) return false;
  return Object.entries(value).every(
    ([scopeId, scope]) =>
      scopeId.length > 0 &&
      isPlainObject(scope) &&
      Object.entries(scope).every(
        ([sourceId, preference]) =>
          sourceId.length > 0 && isOpenSDLCameraViewPreference(preference),
      ),
  );
}

function isOpenSDLDashboardGridRect(
  value: unknown,
): value is OpenSDLDashboardGridRect {
  if (!isPlainObject(value) || !hasExactEnumerableKeys(value, GRID_RECT_KEYS)) {
    return false;
  }
  const rectX = value.x;
  const rectY = value.y;
  const rectW = value.w;
  const rectH = value.h;
  return (
    isSafeInteger(rectX) &&
    isSafeInteger(rectY) &&
    isSafeInteger(rectW) &&
    isSafeInteger(rectH) &&
    rectX >= 0 &&
    rectY >= 0 &&
    rectY <= OPENSDL_DASHBOARD_MAX_Y &&
    rectW >= 1 &&
    rectX + rectW <= OPENSDL_DASHBOARD_COLUMNS &&
    rectH >= 1 &&
    rectH <= OPENSDL_DASHBOARD_MAX_HEIGHT
  );
}

export function isOpenSDLDashboardPanel(
  panel: unknown,
): panel is OpenSDLDashboardPanel {
  if (
    !isPlainObject(panel) ||
    !hasExactEnumerableKeys(panel, DASHBOARD_PANEL_KEYS)
  ) {
    return false;
  }
  return (
    typeof panel.sourceId === "string" &&
    panel.sourceId.length > 0 &&
    isOpenSDLDashboardGridRect(panel.grid)
  );
}

export function isOpenSDLDashboardPanelList(
  value: unknown,
): value is OpenSDLDashboardPanel[] {
  return (
    Array.isArray(value) &&
    value.every(isOpenSDLDashboardPanel) &&
    new Set(value.map((panel) => panel.sourceId)).size === value.length
  );
}

export function isOpenSDLDashboardLayouts(
  value: unknown,
): value is OpenSDLDashboardLayouts {
  if (!isPlainObject(value)) return false;
  return Object.entries(value).every(
    ([layoutId, panels]) =>
      layoutId.length > 0 && isOpenSDLDashboardPanelList(panels),
  );
}
