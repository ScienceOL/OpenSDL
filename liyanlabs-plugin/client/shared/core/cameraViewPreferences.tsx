import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  OpenSDLCameraChannel,
  OpenSDLCameraFit,
  OpenSDLCameraGuide,
  OpenSDLCameraRotation,
  OpenSDLCameraViewPreference,
  OpenSDLCameraViewSettings,
} from "./openSDLDashboardLayout";
import { createPreferencesOpenSDLSettings } from "./openSDLDashboardSettings";
import { useOpenSDL } from "../runtime";
import { preferenceScopeKey, resolveOpenSDLScope } from "./openSDLScope";

export interface ResolvedCameraViewPreference {
  readonly mirrorX: boolean;
  readonly flipY: boolean;
  readonly rotation: OpenSDLCameraRotation;
  readonly fit: OpenSDLCameraFit;
  readonly guide: OpenSDLCameraGuide;
  readonly channel?: OpenSDLCameraChannel;
}

export const DEFAULT_CAMERA_VIEW_PREFERENCE: ResolvedCameraViewPreference =
  Object.freeze({
    mirrorX: false,
    flipY: false,
    rotation: 0,
    fit: "contain",
    guide: "none",
  });

const CameraViewSettingsContext = createContext<
  OpenSDLCameraViewSettings | undefined
>(undefined);

const fallbackStore = new Map<
  string,
  Map<string, OpenSDLCameraViewPreference>
>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitChange() {
  for (const listener of listeners) listener();
}

function cameraPreferencesEqual(
  first: ResolvedCameraViewPreference,
  second: ResolvedCameraViewPreference,
): boolean {
  return (
    first.mirrorX === second.mirrorX &&
    first.flipY === second.flipY &&
    first.rotation === second.rotation &&
    first.fit === second.fit &&
    first.guide === second.guide &&
    first.channel === second.channel
  );
}

export function laboratoryCameraViewKey(installationId?: string): string {
  return JSON.stringify([installationId || "default", "cameraViews"]);
}

export function normalizeCameraViewPreference(
  input?: OpenSDLCameraViewPreference,
): ResolvedCameraViewPreference {
  if (!input) return DEFAULT_CAMERA_VIEW_PREFERENCE;
  const mirrorX = input.mirrorX === true;
  const flipY = input.flipY === true;
  const rotation: OpenSDLCameraRotation =
    input.rotation === 90 || input.rotation === 180 || input.rotation === 270
      ? input.rotation
      : 0;
  const fit: OpenSDLCameraFit = input.fit === "cover" ? "cover" : "contain";
  const guide: OpenSDLCameraGuide =
    input.guide === "grid" || input.guide === "crosshair"
      ? input.guide
      : "none";
  const channel: OpenSDLCameraChannel | undefined =
    input.channel === "depth" ||
    input.channel === "ir" ||
    input.channel === "color"
      ? input.channel
      : undefined;
  if (
    !mirrorX &&
    !flipY &&
    rotation === 0 &&
    fit === "contain" &&
    guide === "none" &&
    channel === undefined
  ) {
    return DEFAULT_CAMERA_VIEW_PREFERENCE;
  }
  return {
    mirrorX,
    flipY,
    rotation,
    fit,
    guide,
    ...(channel ? { channel } : {}),
  };
}

export function isDefaultCameraViewPreference(
  preference: ResolvedCameraViewPreference,
): boolean {
  return cameraPreferencesEqual(preference, DEFAULT_CAMERA_VIEW_PREFERENCE);
}

const DEPTH_CAMERA_CHANNELS: readonly OpenSDLCameraChannel[] = [
  "depth",
  "ir",
  "color",
];

interface DepthCameraDevice {
  device_type?: string;
  last_status?: { properties?: Record<string, unknown> | null } | null;
}

export function resolveDepthCameraChannels(
  device?: DepthCameraDevice,
): readonly OpenSDLCameraChannel[] {
  if (!device) return [];
  const rawProps = device.last_status?.properties;
  const props =
    typeof rawProps === "object" &&
    rawProps !== null &&
    !Array.isArray(rawProps)
      ? rawProps
      : undefined;
  const hasChannelProps =
    props !== undefined &&
    ("depth_available" in props ||
      "ir_available" in props ||
      "color_available" in props);
  if (device.device_type !== "v4l2.depth_camera" && !hasChannelProps) {
    return [];
  }
  if (!hasChannelProps || !props) {
    return DEPTH_CAMERA_CHANNELS;
  }
  const available = DEPTH_CAMERA_CHANNELS.filter(
    (channel) => props[`${channel}_available`] !== false,
  );
  return available.length > 0 ? available : DEPTH_CAMERA_CHANNELS;
}

export function resolveActiveCameraChannel(
  channels: readonly OpenSDLCameraChannel[],
  preferred?: OpenSDLCameraChannel,
): OpenSDLCameraChannel | undefined {
  if (channels.length === 0) return undefined;
  if (preferred && channels.includes(preferred)) return preferred;
  return channels[0];
}

export function resolveCameraChannelSourceId(
  sourceId: string,
  channel?: OpenSDLCameraChannel,
): string {
  return channel ? `${sourceId}:${channel}` : sourceId;
}

export function nextCameraRotation(
  rotation: OpenSDLCameraRotation,
): OpenSDLCameraRotation {
  return ((rotation + 90) % 360) as OpenSDLCameraRotation;
}

export function nextCameraGuide(guide: OpenSDLCameraGuide): OpenSDLCameraGuide {
  if (guide === "none") return "grid";
  if (guide === "grid") return "crosshair";
  return "none";
}

export function cameraTransformCss(
  preference: ResolvedCameraViewPreference,
): string | undefined {
  const parts: string[] = [];
  if (preference.mirrorX || preference.flipY) {
    parts.push(
      `scale(${preference.mirrorX ? -1 : 1}, ${preference.flipY ? -1 : 1})`,
    );
  }
  if (preference.rotation !== 0) {
    parts.push(`rotate(${preference.rotation}deg)`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function readPreference(
  storageKey: string,
  sourceId: string,
  settings?: OpenSDLCameraViewSettings,
): OpenSDLCameraViewPreference | undefined {
  if (settings) return settings.read(storageKey, sourceId);
  return fallbackStore.get(storageKey)?.get(sourceId);
}

function writePreference(
  storageKey: string,
  sourceId: string,
  preference: OpenSDLCameraViewPreference | undefined,
  settings?: OpenSDLCameraViewSettings,
) {
  if (settings) {
    settings.write(storageKey, sourceId, preference);
  } else {
    const scope = fallbackStore.get(storageKey) ?? new Map();
    if (preference) {
      scope.set(sourceId, preference);
      fallbackStore.set(storageKey, scope);
    } else {
      scope.delete(sourceId);
      if (scope.size === 0) fallbackStore.delete(storageKey);
    }
  }
  if (!settings?.subscribe) emitChange();
}

export function resetCameraViewFallbackStore() {
  fallbackStore.clear();
  emitChange();
}

export function CameraViewSettingsProvider({
  settings,
  children,
}: {
  settings?: OpenSDLCameraViewSettings;
  children: ReactNode;
}) {
  return (
    <CameraViewSettingsContext.Provider value={settings}>
      {children}
    </CameraViewSettingsContext.Provider>
  );
}

export function useCameraViewPreference(
  sourceId: string,
  settingsOverride?: OpenSDLCameraViewSettings,
) {
  const context = useOpenSDL();
  const contextSettings = useContext(CameraViewSettingsContext);
  const preferenceSettings = context.preferences
    ? createPreferencesOpenSDLSettings(context.preferences, context.signal)
        .cameraViewSettings
    : undefined;
  const settings =
    settingsOverride ?? contextSettings ?? preferenceSettings;
  const storageKey = laboratoryCameraViewKey(
    preferenceScopeKey(resolveOpenSDLScope(context)),
  );

  const subscribeToStore = useCallback(
    (listener: () => void) => {
      if (settings?.subscribe) {
        return settings.subscribe(listener);
      }
      return subscribe(listener);
    },
    [settings],
  );

  const lastSnapshotRef = useRef<ResolvedCameraViewPreference>(
    DEFAULT_CAMERA_VIEW_PREFERENCE,
  );

  const getSnapshot = useCallback(() => {
    const match = readPreference(storageKey, sourceId, settings);
    const normalized = normalizeCameraViewPreference(match);
    if (isDefaultCameraViewPreference(normalized)) {
      lastSnapshotRef.current = DEFAULT_CAMERA_VIEW_PREFERENCE;
      return DEFAULT_CAMERA_VIEW_PREFERENCE;
    }
    if (cameraPreferencesEqual(lastSnapshotRef.current, normalized)) {
      return lastSnapshotRef.current;
    }
    const frozen = Object.freeze(normalized);
    lastSnapshotRef.current = frozen;
    return frozen;
  }, [storageKey, sourceId, settings]);

  const preference = useSyncExternalStore(
    subscribeToStore,
    getSnapshot,
    getSnapshot,
  );

  const update = useCallback(
    (patch: Partial<OpenSDLCameraViewPreference>) => {
      const existing = readPreference(storageKey, sourceId, settings);
      const current = normalizeCameraViewPreference(existing);
      const merged = normalizeCameraViewPreference({ ...current, ...patch });
      writePreference(
        storageKey,
        sourceId,
        isDefaultCameraViewPreference(merged)
          ? undefined
          : {
              mirrorX: merged.mirrorX,
              flipY: merged.flipY,
              rotation: merged.rotation,
              fit: merged.fit,
              guide: merged.guide,
              ...(merged.channel ? { channel: merged.channel } : {}),
            },
        settings,
      );
    },
    [storageKey, sourceId, settings],
  );

  const reset = useCallback(() => {
    writePreference(storageKey, sourceId, undefined, settings);
  }, [storageKey, sourceId, settings]);

  return {
    preference,
    update,
    reset,
    isDefault: isDefaultCameraViewPreference(preference),
    transform: cameraTransformCss(preference),
  };
}

export function useCameraView(
  sourceId: string,
  device?: DepthCameraDevice,
  settings?: OpenSDLCameraViewSettings,
) {
  const { preference, update, reset, isDefault, transform } =
    useCameraViewPreference(sourceId, settings);
  const channels = resolveDepthCameraChannels(device);
  const activeChannel = resolveActiveCameraChannel(
    channels,
    preference.channel,
  );
  const activeSourceId = resolveCameraChannelSourceId(sourceId, activeChannel);
  return {
    preference,
    channels,
    activeChannel,
    activeSourceId,
    transform,
    update,
    reset,
    isDefault,
  };
}

export type CameraViewState = ReturnType<typeof useCameraView>;
