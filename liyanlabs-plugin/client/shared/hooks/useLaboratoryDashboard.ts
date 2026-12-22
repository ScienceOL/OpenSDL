import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  OpenSDLDashboardPanel,
  OpenSDLDashboardSettings,
} from "../core/openSDLDashboardLayout";
import {
  DASHBOARD_WIDGET_IDS,
  GRID_COLUMNS,
  compactGrid,
  createDefaultDashboardPanels,
  dashboardStorageKey,
  findNextFreeRect,
  isDashboardWidgetId,
  normalizeDashboardPanels,
  panelConstraints,
  placedToPanels,
  swapGridItems,
  togglePanelWidth,
  type GridColumns,
  type PlacedGridPanel,
} from "../core/dashboardGrid";
import type { LaboratoryEntry } from "../core/laboratoryDevices";
import type { RuntimeConfig, SavedConnection } from "./useRuntimeSettings";

export const NOOP_DASHBOARD_SETTINGS: OpenSDLDashboardSettings = Object.freeze({
  read: () => undefined,
  write: () => {},
});

const EMPTY_DRAFTS: ReadonlyMap<string, readonly OpenSDLDashboardPanel[]> =
  new Map();
const EMPTY_PLAYBACK_OVERRIDES: ReadonlySet<string> = new Set();

function withDraft(
  drafts: ReadonlyMap<string, readonly OpenSDLDashboardPanel[]>,
  key: string,
  panels: readonly OpenSDLDashboardPanel[],
): ReadonlyMap<string, readonly OpenSDLDashboardPanel[]> {
  const next = new Map(drafts);
  next.set(key, panels);
  return next;
}

interface DashboardState {
  readonly layoutId: string;
  readonly storageKey: string;
  readonly settings: OpenSDLDashboardSettings;
  readonly saved: readonly OpenSDLDashboardPanel[] | undefined;
  readonly editing: boolean;
  readonly draftsByKey: ReadonlyMap<string, readonly OpenSDLDashboardPanel[]>;
  readonly defaultPlaying: boolean;
  readonly playbackOverrides: ReadonlySet<string>;
}

function dashboardPanelsEqual(
  first: readonly OpenSDLDashboardPanel[] | undefined,
  second: readonly OpenSDLDashboardPanel[] | undefined,
): boolean {
  if (first === second) return true;
  if (!first || !second || first.length !== second.length) return false;
  return first.every((panel, index) => {
    const other = second[index];
    return (
      other !== undefined &&
      panel.sourceId === other.sourceId &&
      panel.grid.x === other.grid.x &&
      panel.grid.y === other.grid.y &&
      panel.grid.w === other.grid.w &&
      panel.grid.h === other.grid.h
    );
  });
}

function retainPlaybackOverrides(
  overrides: ReadonlySet<string>,
  allowedIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (overrides.size === 0) return overrides;
  let removed = false;
  const retained = new Set<string>();
  for (const sourceId of overrides) {
    if (allowedIds.has(sourceId)) {
      retained.add(sourceId);
    } else {
      removed = true;
    }
  }
  if (!removed) return overrides;
  return retained.size === 0 ? EMPTY_PLAYBACK_OVERRIDES : retained;
}

function prunePlaybackOverrides(
  overrides: ReadonlySet<string>,
  saved: readonly OpenSDLDashboardPanel[] | undefined,
  entries: readonly LaboratoryEntry[],
  columns: GridColumns,
  includeWidgets: boolean,
): ReadonlySet<string> {
  if (overrides.size === 0) return overrides;
  const targetPanels =
    saved ?? createDefaultDashboardPanels(entries, columns, includeWidgets);
  const allowedIds = new Set(targetPanels.map((panel) => panel.sourceId));
  return retainPlaybackOverrides(overrides, allowedIds);
}

export function laboratoryDashboardId(
  scopeId: string,
  config: RuntimeConfig | null,
  labId?: string,
  profile?: SavedConnection,
  selectedProfileId?: string | null,
) {
  if (profile && !profile.adopted)
    return JSON.stringify([scopeId, "profile", profile.id]);
  const connection = config?.connection;
  return JSON.stringify([
    scopeId,
    labId ??
      (connection?.mode === "remote"
        ? connection.endpoint
        : config?.instance) ??
      selectedProfileId ??
      undefined,
  ]);
}

export function useLaboratoryDashboard(
  layoutId: string,
  settings: OpenSDLDashboardSettings,
  entries: readonly LaboratoryEntry[],
  options?: {
    columns?: GridColumns;
    includeWidgets?: boolean;
    scope?: "native";
  },
) {
  const columns: GridColumns = options?.columns ?? GRID_COLUMNS;
  const includeWidgets = options?.includeWidgets ?? true;
  const storageKey = dashboardStorageKey(layoutId, columns, options?.scope);
  const panelContextRef = useRef({ entries, columns, includeWidgets });
  panelContextRef.current = { entries, columns, includeWidgets };
  const [state, setState] = useState<DashboardState>(() => ({
    layoutId,
    storageKey,
    settings,
    saved: settings.read(storageKey),
    editing: false,
    draftsByKey: EMPTY_DRAFTS,
    defaultPlaying: true,
    playbackOverrides: EMPTY_PLAYBACK_OVERRIDES,
  }));

  let current = state;
  if (
    state.layoutId !== layoutId ||
    state.storageKey !== storageKey ||
    state.settings !== settings
  ) {
    const resetSession =
      state.layoutId !== layoutId || state.settings !== settings;
    const nextSaved = settings.read(storageKey);
    const nextDraft = resetSession
      ? undefined
      : state.editing
        ? state.draftsByKey.get(storageKey)
        : undefined;
    current = {
      layoutId,
      storageKey,
      settings,
      saved: nextSaved,
      editing: resetSession ? false : state.editing,
      draftsByKey: resetSession ? EMPTY_DRAFTS : state.draftsByKey,
      defaultPlaying: resetSession ? true : state.defaultPlaying,
      playbackOverrides: resetSession
        ? EMPTY_PLAYBACK_OVERRIDES
        : prunePlaybackOverrides(
            state.playbackOverrides,
            nextDraft ?? nextSaved,
            entries,
            columns,
            includeWidgets,
          ),
    };
    setState(current);
  }

  useEffect(() => {
    if (current.editing || !settings.subscribe) return;
    return settings.subscribe(() => {
      const nextSaved = settings.read(storageKey);
      const {
        entries: currentEntries,
        columns: currentColumns,
        includeWidgets: currentIncludeWidgets,
      } = panelContextRef.current;
      setState((previous) => {
        if (
          previous.editing ||
          previous.storageKey !== storageKey ||
          previous.settings !== settings ||
          dashboardPanelsEqual(previous.saved, nextSaved)
        ) {
          return previous;
        }
        return {
          ...previous,
          saved: nextSaved,
          playbackOverrides: prunePlaybackOverrides(
            previous.playbackOverrides,
            nextSaved,
            currentEntries,
            currentColumns,
            currentIncludeWidgets,
          ),
        };
      });
    });
  }, [current.editing, settings, storageKey]);

  const activeDraft = current.editing
    ? current.draftsByKey.get(storageKey)
    : undefined;

  const placed = useMemo(
    () =>
      normalizeDashboardPanels(
        activeDraft ?? current.saved,
        entries,
        columns,
        includeWidgets,
      ),
    [activeDraft, current.saved, entries, columns, includeWidgets],
  );
  const panels = useMemo(() => placedToPanels(placed), [placed]);
  const byId = useMemo(
    () => new Map(entries.map((entry) => [entry.id, entry])),
    [entries],
  );
  const pinnedIds = useMemo(
    () => new Set(panels.map(({ sourceId }) => sourceId)),
    [panels],
  );
  const availableWidgets = useMemo(
    () =>
      includeWidgets
        ? DASHBOARD_WIDGET_IDS.filter((widgetId) => !pinnedIds.has(widgetId))
        : [],
    [includeWidgets, pinnedIds],
  );
  const availableEntries = useMemo(
    () => entries.filter(({ id }) => !pinnedIds.has(id)),
    [entries, pinnedIds],
  );

  const isPlaying = useCallback(
    (sourceId: string) =>
      current.defaultPlaying !== current.playbackOverrides.has(sourceId),
    [current.defaultPlaying, current.playbackOverrides],
  );

  const setPlaying = useCallback((sourceId: string, watch: boolean) => {
    setState((previous) => {
      const shouldOverride = watch !== previous.defaultPlaying;
      if (shouldOverride === previous.playbackOverrides.has(sourceId)) {
        return previous;
      }
      const next = new Set(previous.playbackOverrides);
      if (shouldOverride) {
        next.add(sourceId);
      } else {
        next.delete(sourceId);
      }
      return {
        ...previous,
        playbackOverrides: next.size === 0 ? EMPTY_PLAYBACK_OVERRIDES : next,
      };
    });
  }, []);

  const stopAllPlaying = useCallback(() => {
    setState((previous) =>
      !previous.defaultPlaying && previous.playbackOverrides.size === 0
        ? previous
        : {
            ...previous,
            defaultPlaying: false,
            playbackOverrides: EMPTY_PLAYBACK_OVERRIDES,
          },
    );
  }, []);

  const commitPanels = useCallback(
    (
      nextPanels: OpenSDLDashboardPanel[],
      resolvePlaybackOverrides?: (
        overrides: ReadonlySet<string>,
      ) => ReadonlySet<string>,
    ) => {
      if (current.editing) {
        setState((previous) => ({
          ...previous,
          draftsByKey: withDraft(previous.draftsByKey, storageKey, nextPanels),
          ...(resolvePlaybackOverrides
            ? {
                playbackOverrides: resolvePlaybackOverrides(
                  previous.playbackOverrides,
                ),
              }
            : {}),
        }));
        return;
      }
      settings.write(storageKey, nextPanels);
      setState((previous) => ({
        ...previous,
        saved: nextPanels,
        ...(resolvePlaybackOverrides
          ? {
              playbackOverrides: resolvePlaybackOverrides(
                previous.playbackOverrides,
              ),
            }
          : {}),
      }));
    },
    [current.editing, settings, storageKey],
  );

  const commitPlaced = useCallback(
    (nextPlaced: readonly PlacedGridPanel[]) => {
      commitPanels(placedToPanels(nextPlaced));
    },
    [commitPanels],
  );

  const add = useCallback(
    (sourceId: string) => {
      if (pinnedIds.has(sourceId)) return;
      const allowedWidget = includeWidgets && isDashboardWidgetId(sourceId);
      if (!allowedWidget && !byId.has(sourceId)) return;
      const entry = byId.get(sourceId);
      const constraints = panelConstraints(sourceId, entry, columns);
      const rect = findNextFreeRect(
        placed.map((item) => item.rect),
        constraints.defaultW,
        constraints.defaultH,
        columns,
      );
      commitPlaced(
        compactGrid([...placed, { sourceId, rect, constraints }], columns),
      );
    },
    [byId, columns, commitPlaced, includeWidgets, pinnedIds, placed],
  );

  const remove = useCallback(
    (sourceId: string) => {
      const remaining = placed.filter((item) => item.sourceId !== sourceId);
      commitPanels(
        placedToPanels(compactGrid(remaining, columns)),
        (overrides) => {
          if (!overrides.has(sourceId)) return overrides;
          const next = new Set(overrides);
          next.delete(sourceId);
          return next.size === 0 ? EMPTY_PLAYBACK_OVERRIDES : next;
        },
      );
    },
    [columns, commitPanels, placed],
  );

  const resize = useCallback(
    (sourceId: string) => {
      commitPlaced(togglePanelWidth(placed, sourceId, columns));
    },
    [columns, commitPlaced, placed],
  );

  const move = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) return;
      const fromIndex = placed.findIndex((item) => item.sourceId === fromId);
      const toIndex = placed.findIndex((item) => item.sourceId === toId);
      if (fromIndex < 0 || toIndex < 0) return;
      commitPlaced(swapGridItems(placed, fromId, toIndex - fromIndex, columns));
    },
    [columns, commitPlaced, placed],
  );

  const edit = useCallback(() => {
    setState((previous) =>
      previous.editing ? previous : { ...previous, editing: true },
    );
  }, []);

  const cancel = useCallback(() => {
    const nextSaved = settings.read(storageKey);
    const {
      entries: currentEntries,
      columns: currentColumns,
      includeWidgets: currentIncludeWidgets,
    } = panelContextRef.current;
    setState((previous) => ({
      ...previous,
      saved: nextSaved,
      editing: false,
      draftsByKey: EMPTY_DRAFTS,
      playbackOverrides: prunePlaybackOverrides(
        previous.playbackOverrides,
        nextSaved,
        currentEntries,
        currentColumns,
        currentIncludeWidgets,
      ),
    }));
  }, [settings, storageKey]);

  const save = useCallback(() => {
    if (!current.editing) return;
    if (current.draftsByKey.size > 0) {
      if (settings.writeMany) {
        const dirty: Record<string, OpenSDLDashboardPanel[]> =
          Object.fromEntries(
            [...current.draftsByKey].map(([key, draftPanels]) => [
              key,
              [...draftPanels],
            ]),
          );
        settings.writeMany(dirty);
      } else {
        for (const [key, draftPanels] of current.draftsByKey) {
          settings.write(key, [...draftPanels]);
        }
      }
    }
    const currentDraft = current.draftsByKey.get(storageKey);
    const nextSaved = current.draftsByKey.has(storageKey)
      ? [...(currentDraft ?? [])]
      : settings.read(storageKey);
    const {
      entries: currentEntries,
      columns: currentColumns,
      includeWidgets: currentIncludeWidgets,
    } = panelContextRef.current;
    setState((previous) => ({
      ...previous,
      saved: nextSaved,
      draftsByKey: EMPTY_DRAFTS,
      editing: false,
      playbackOverrides: prunePlaybackOverrides(
        previous.playbackOverrides,
        nextSaved,
        currentEntries,
        currentColumns,
        currentIncludeWidgets,
      ),
    }));
  }, [current.draftsByKey, current.editing, settings, storageKey]);

  const reset = useCallback(() => {
    const defaults = createDefaultDashboardPanels(
      entries,
      columns,
      includeWidgets,
    );
    const defaultIds = new Set(defaults.map((panel) => panel.sourceId));
    commitPanels(defaults, (overrides) =>
      retainPlaybackOverrides(overrides, defaultIds),
    );
  }, [columns, commitPanels, entries, includeWidgets]);

  return {
    panels,
    placed,
    columns,
    isPlaying,
    setPlaying,
    stopAllPlaying,
    byId,
    availableWidgets,
    availableEntries,
    editing: current.editing,
    commit: commitPlaced,
    move,
    edit,
    cancel,
    save,
    add,
    remove,
    resize,
    reset,
  };
}
