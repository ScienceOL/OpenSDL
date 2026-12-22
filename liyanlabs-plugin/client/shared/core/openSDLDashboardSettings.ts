import type { ClientModulePreferences } from "@liyanlabs/plugin-sdk";
import {
  isOpenSDLCameraViewPreference,
  isOpenSDLCameraViewPreferences,
  isOpenSDLDashboardLayouts,
  isOpenSDLDashboardPanelList,
  type OpenSDLCameraViewPreference,
  type OpenSDLCameraViewPreferences,
  type OpenSDLCameraViewSettings,
  type OpenSDLDashboardLayouts,
  type OpenSDLDashboardPanel,
  type OpenSDLDashboardSettings,
} from "./openSDLDashboardLayout";

export const OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY = "dashboardLayouts";
export const OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY = "cameraViews";

export type ResolvedOpenSDLDashboardSettings = OpenSDLDashboardSettings &
  Required<Pick<OpenSDLDashboardSettings, "writeMany" | "subscribe">>;
export type ResolvedOpenSDLCameraViewSettings = OpenSDLCameraViewSettings &
  Required<Pick<OpenSDLCameraViewSettings, "subscribe">>;

export interface PreferencesOpenSDLSettings {
  readonly dashboardSettings: ResolvedOpenSDLDashboardSettings;
  readonly cameraViewSettings: ResolvedOpenSDLCameraViewSettings;
}

function readStoredDashboardLayouts(
  preferences: ClientModulePreferences,
): OpenSDLDashboardLayouts {
  const stored = preferences.get<unknown>(
    OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY,
  );
  return isOpenSDLDashboardLayouts(stored) ? stored : {};
}

function readStoredCameraViews(
  preferences: ClientModulePreferences,
): OpenSDLCameraViewPreferences {
  const stored = preferences.get<unknown>(OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY);
  return isOpenSDLCameraViewPreferences(stored) ? stored : {};
}

function createScopedSubscribe(
  baseSubscribe: ((listener: () => void) => () => void) | undefined,
  signal: AbortSignal,
): (listener: () => void) => () => void {
  const unsubscribers = new Set<() => void>();
  let abortBound = false;

  const cleanupAll = () => {
    abortBound = false;
    const pending = [...unsubscribers];
    unsubscribers.clear();
    for (const unsubscribe of pending) {
      unsubscribe();
    }
  };

  return (listener) => {
    if (signal.aborted || !baseSubscribe) {
      return () => {};
    }
    if (!abortBound) {
      abortBound = true;
      signal.addEventListener("abort", cleanupAll, { once: true });
    }
    let active = true;
    const rawUnsubscribe = baseSubscribe(() => {
      if (!signal.aborted) listener();
    });
    const dispose = () => {
      if (!active) return;
      active = false;
      unsubscribers.delete(dispose);
      if (unsubscribers.size === 0 && abortBound) {
        abortBound = false;
        signal.removeEventListener("abort", cleanupAll);
      }
      rawUnsubscribe();
    };
    unsubscribers.add(dispose);
    if (signal.aborted) {
      cleanupAll();
      return () => {};
    }
    return dispose;
  };
}

export function scopeOpenSDLDashboardSettings(
  base: OpenSDLDashboardSettings &
    Required<Pick<OpenSDLDashboardSettings, "writeMany">>,
  signal: AbortSignal,
): ResolvedOpenSDLDashboardSettings;
export function scopeOpenSDLDashboardSettings(
  base: OpenSDLDashboardSettings,
  signal: AbortSignal,
): OpenSDLDashboardSettings &
  Required<Pick<OpenSDLDashboardSettings, "subscribe">>;
export function scopeOpenSDLDashboardSettings(
  base: OpenSDLDashboardSettings,
  signal: AbortSignal,
): OpenSDLDashboardSettings &
  Required<Pick<OpenSDLDashboardSettings, "subscribe">> {
  const subscribe = createScopedSubscribe(base.subscribe?.bind(base), signal);
  const baseWriteMany = base.writeMany?.bind(base);
  return {
    read(layoutId) {
      return base.read(layoutId);
    },
    write(layoutId, panels) {
      if (signal.aborted) return;
      base.write(layoutId, panels);
    },
    ...(baseWriteMany
      ? {
          writeMany(entries) {
            if (signal.aborted) return;
            baseWriteMany(entries);
          },
        }
      : {}),
    subscribe,
  };
}

export function scopeOpenSDLCameraViewSettings(
  base: OpenSDLCameraViewSettings,
  signal: AbortSignal,
): ResolvedOpenSDLCameraViewSettings {
  const subscribe = createScopedSubscribe(base.subscribe?.bind(base), signal);
  return {
    read(scopeId, sourceId) {
      return base.read(scopeId, sourceId);
    },
    write(scopeId, sourceId, preference) {
      if (signal.aborted) return;
      base.write(scopeId, sourceId, preference);
    },
    subscribe,
  };
}

interface CachedPreferencesSettings {
  readonly signal: AbortSignal | undefined;
  readonly value: PreferencesOpenSDLSettings;
}

const preferencesSettingsCache = new WeakMap<
  ClientModulePreferences,
  CachedPreferencesSettings
>();

export function createPreferencesOpenSDLSettings(
  preferences: ClientModulePreferences,
  signal?: AbortSignal,
): PreferencesOpenSDLSettings {
  const cached = preferencesSettingsCache.get(preferences);
  if (cached && cached.signal === signal) {
    return cached.value;
  }
  const baseDashboardSettings: ResolvedOpenSDLDashboardSettings = {
    read(layoutId) {
      if (typeof layoutId !== "string" || layoutId.length === 0) {
        return undefined;
      }
      const layouts = readStoredDashboardLayouts(preferences);
      return Object.hasOwn(layouts, layoutId) ? layouts[layoutId] : undefined;
    },
    write(layoutId, panels) {
      if (
        typeof layoutId !== "string" ||
        layoutId.length === 0 ||
        !isOpenSDLDashboardPanelList(panels)
      ) {
        return;
      }
      const current = readStoredDashboardLayouts(preferences);
      preferences.set(
        OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY,
        Object.fromEntries([...Object.entries(current), [layoutId, panels]]),
      );
    },
    writeMany(entries) {
      if (!isOpenSDLDashboardLayouts(entries)) return;
      const pairs = Object.entries(entries);
      if (pairs.length === 0) return;
      const current = readStoredDashboardLayouts(preferences);
      preferences.set(
        OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY,
        Object.fromEntries([...Object.entries(current), ...pairs]),
      );
    },
    subscribe(listener) {
      return preferences.subscribe(
        OPENSDL_DASHBOARD_LAYOUTS_PREFERENCE_KEY,
        listener,
      );
    },
  };

  const baseCameraViewSettings: ResolvedOpenSDLCameraViewSettings = {
    read(scopeId, sourceId) {
      if (
        typeof scopeId !== "string" ||
        scopeId.length === 0 ||
        typeof sourceId !== "string" ||
        sourceId.length === 0
      ) {
        return undefined;
      }
      const views = readStoredCameraViews(preferences);
      const scope = Object.hasOwn(views, scopeId) ? views[scopeId] : undefined;
      return scope && Object.hasOwn(scope, sourceId)
        ? scope[sourceId]
        : undefined;
    },
    write(scopeId, sourceId, preference) {
      if (
        typeof scopeId !== "string" ||
        scopeId.length === 0 ||
        typeof sourceId !== "string" ||
        sourceId.length === 0
      ) {
        return;
      }
      if (
        preference !== undefined &&
        !isOpenSDLCameraViewPreference(preference)
      ) {
        return;
      }
      const current = readStoredCameraViews(preferences);
      if (
        preference === undefined &&
        (!Object.hasOwn(current, scopeId) ||
          !Object.hasOwn(current[scopeId], sourceId))
      ) {
        return;
      }
      const currentScope = Object.hasOwn(current, scopeId)
        ? current[scopeId]
        : {};
      if (preference === undefined) {
        const nextScopeEntries = Object.entries(currentScope).filter(
          ([entryKey]) => entryKey !== sourceId,
        );
        const nextViews =
          nextScopeEntries.length > 0
            ? Object.fromEntries([
                ...Object.entries(current),
                [scopeId, Object.fromEntries(nextScopeEntries)],
              ])
            : Object.fromEntries(
                Object.entries(current).filter(
                  ([entryKey]) => entryKey !== scopeId,
                ),
              );
        preferences.set(
          OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY,
          Object.keys(nextViews).length > 0 ? nextViews : undefined,
        );
        return;
      }
      const nextScope = Object.fromEntries([
        ...Object.entries(currentScope),
        [sourceId, preference],
      ]);
      preferences.set(
        OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY,
        Object.fromEntries([...Object.entries(current), [scopeId, nextScope]]),
      );
    },
    subscribe(listener) {
      return preferences.subscribe(
        OPENSDL_CAMERA_VIEWS_PREFERENCE_KEY,
        listener,
      );
    },
  };

  const value: PreferencesOpenSDLSettings = {
    dashboardSettings: signal
      ? scopeOpenSDLDashboardSettings(baseDashboardSettings, signal)
      : baseDashboardSettings,
    cameraViewSettings: signal
      ? scopeOpenSDLCameraViewSettings(baseCameraViewSettings, signal)
      : baseCameraViewSettings,
  };
  preferencesSettingsCache.set(preferences, { signal, value });
  return value;
}

export interface MemoryOpenSDLSettingsOptions {
  signal?: AbortSignal;
  layouts?: OpenSDLDashboardLayouts;
  cameraViews?: OpenSDLCameraViewPreferences;
}

export interface MemoryOpenSDLSettings {
  dashboardSettings: ResolvedOpenSDLDashboardSettings;
  cameraViewSettings: ResolvedOpenSDLCameraViewSettings;
  clear(): void;
}

export function createMemoryOpenSDLSettings(
  options?: MemoryOpenSDLSettingsOptions,
): MemoryOpenSDLSettings {
  const layouts = new Map<string, OpenSDLDashboardPanel[]>();
  const cameraViews = new Map<
    string,
    Map<string, OpenSDLCameraViewPreference>
  >();
  const dashboardListeners = new Set<() => void>();
  const cameraViewListeners = new Set<() => void>();

  if (
    options?.layouts !== undefined &&
    isOpenSDLDashboardLayouts(options.layouts)
  ) {
    for (const [layoutId, panels] of Object.entries(options.layouts)) {
      layouts.set(layoutId, panels);
    }
  }
  if (
    options?.cameraViews !== undefined &&
    isOpenSDLCameraViewPreferences(options.cameraViews)
  ) {
    for (const [scopeId, scope] of Object.entries(options.cameraViews)) {
      const scopeEntries = Object.entries(scope);
      if (scopeEntries.length === 0) continue;
      cameraViews.set(scopeId, new Map(scopeEntries));
    }
  }

  const notifyDashboard = () => {
    for (const listener of [...dashboardListeners]) {
      listener();
    }
  };
  const notifyCameraViews = () => {
    for (const listener of [...cameraViewListeners]) {
      listener();
    }
  };

  const baseDashboardSettings: ResolvedOpenSDLDashboardSettings = {
    read(layoutId) {
      if (typeof layoutId !== "string" || layoutId.length === 0) {
        return undefined;
      }
      return layouts.get(layoutId);
    },
    write(layoutId, panels) {
      if (
        typeof layoutId !== "string" ||
        layoutId.length === 0 ||
        !isOpenSDLDashboardPanelList(panels)
      ) {
        return;
      }
      layouts.set(layoutId, panels);
      notifyDashboard();
    },
    writeMany(entries) {
      if (!isOpenSDLDashboardLayouts(entries)) return;
      const pairs = Object.entries(entries);
      if (pairs.length === 0) return;
      for (const [layoutId, panels] of pairs) {
        layouts.set(layoutId, panels);
      }
      notifyDashboard();
    },
    subscribe(listener) {
      dashboardListeners.add(listener);
      return () => {
        dashboardListeners.delete(listener);
      };
    },
  };

  const baseCameraViewSettings: ResolvedOpenSDLCameraViewSettings = {
    read(scopeId, sourceId) {
      if (
        typeof scopeId !== "string" ||
        scopeId.length === 0 ||
        typeof sourceId !== "string" ||
        sourceId.length === 0
      ) {
        return undefined;
      }
      return cameraViews.get(scopeId)?.get(sourceId);
    },
    write(scopeId, sourceId, preference) {
      if (
        typeof scopeId !== "string" ||
        scopeId.length === 0 ||
        typeof sourceId !== "string" ||
        sourceId.length === 0
      ) {
        return;
      }
      if (
        preference !== undefined &&
        !isOpenSDLCameraViewPreference(preference)
      ) {
        return;
      }
      const scope = cameraViews.get(scopeId);
      if (preference === undefined) {
        if (!scope || !scope.delete(sourceId)) return;
        if (scope.size === 0) cameraViews.delete(scopeId);
      } else {
        const nextScope =
          scope ?? new Map<string, OpenSDLCameraViewPreference>();
        nextScope.set(sourceId, preference);
        cameraViews.set(scopeId, nextScope);
      }
      notifyCameraViews();
    },
    subscribe(listener) {
      cameraViewListeners.add(listener);
      return () => {
        cameraViewListeners.delete(listener);
      };
    },
  };

  const signal = options?.signal;
  return {
    dashboardSettings: signal
      ? scopeOpenSDLDashboardSettings(baseDashboardSettings, signal)
      : baseDashboardSettings,
    cameraViewSettings: signal
      ? scopeOpenSDLCameraViewSettings(baseCameraViewSettings, signal)
      : baseCameraViewSettings,
    clear() {
      if (layouts.size > 0) {
        layouts.clear();
        notifyDashboard();
      }
      if (cameraViews.size > 0) {
        cameraViews.clear();
        notifyCameraViews();
      }
    },
  };
}
