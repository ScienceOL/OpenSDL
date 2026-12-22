import {
  createContext,
  useContext,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { replaceEqualDeep } from "@tanstack/react-query";
import type {
  ClientModuleContext,
  ResourceSource,
} from "@liyanlabs/plugin-sdk";
import {
  applyInstrumentObservation,
  reconcileInstrumentSnapshot,
} from "./core/instrumentState";
import type {
  OsdlDeviceStatus,
  OsdlDevicesResponse,
  OsdlSendCommandResult,
} from "./contract";
import { callOpenSDLTool } from "./core/opensdlClient";
import {
  laboratoryAccessDenied,
  laboratoryAuthority,
} from "./core/laboratoryAuthority";
import {
  isDocumentVisible,
  subscribeDocumentVisibility,
} from "./core/documentVisibility";

export type OpenSDLContext = ClientModuleContext<unknown>;
const Context = createContext<OpenSDLContext | null>(null);
export function OpenSDLProvider({
  context,
  children,
}: {
  context: OpenSDLContext;
  children: ReactNode;
}) {
  return (
    <Context.Provider value={laboratoryAuthority(context).context}>
      {children}
    </Context.Provider>
  );
}
export function useOpenSDL(): OpenSDLContext {
  const value = useContext(Context);
  if (!value) throw new Error("OpenSDL view has no installation owner");
  return value;
}
export function useResource<T>(source: ResourceSource<T>) {
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}
export function useLaboratoryAuthorityDenied() {
  const authority = laboratoryAuthority(useOpenSDL());
  return useSyncExternalStore(
    authority.subscribe,
    authority.getSnapshot,
    authority.getSnapshot,
  );
}
export const DEVICE_REFRESH_INTERVAL_MS = 5000;
export const deviceAddress = "liyanlabs-resource://opensdl/devices";
export const simulationAddress =
  "liyanlabs-resource://opensdl/simulation-devices";
interface Feed {
  activeRun?: symbol;
  snapshot?: OsdlDevicesResponse;
  wake?: (reason: "poll" | "observation") => void;
  pendingRefresh: boolean;
}
const feeds = new WeakMap<OpenSDLContext, Map<string, Feed>>();
function getOrCreateFeed(sources: Map<string, Feed>, address: string): Feed {
  let feed = sources.get(address);
  if (!feed) {
    feed = { pendingRefresh: false };
    sources.set(address, feed);
  }
  return feed;
}
export function refreshDevices(
  context: OpenSDLContext,
  address = deviceAddress,
) {
  const feed = feeds.get(laboratoryAuthority(context).context)?.get(address);
  if (!feed || !feed.activeRun) return;
  if (!isDocumentVisible()) {
    feed.pendingRefresh = true;
    return;
  }
  if (feed.wake) {
    feed.pendingRefresh = false;
    feed.wake("poll");
  } else {
    feed.pendingRefresh = true;
  }
}
export function observeCommand(
  context: OpenSDLContext,
  result: OsdlSendCommandResult,
  address = deviceAddress,
) {
  if (address === simulationAddress) return;
  const feed = feeds.get(laboratoryAuthority(context).context)?.get(address),
    status = result.final_status;
  if (
    feed?.activeRun &&
    feed.snapshot &&
    result.status === "succeeded" &&
    status?.device_id &&
    typeof status.timestamp === "number"
  ) {
    const nextSnapshot = applyInstrumentObservation(feed.snapshot, {
      device_id: status.device_id,
      timestamp: status.timestamp,
      properties: status.properties,
    });
    if (nextSnapshot !== feed.snapshot) {
      feed.snapshot = nextSnapshot;
      feed.wake?.("observation");
    }
  } else refreshDevices(context, address);
}

function waitForFeedTurn(
  feed: Feed,
  run: symbol,
  signal: AbortSignal,
  delayMs = 0,
): Promise<"poll" | "observation"> {
  return new Promise<"poll" | "observation">((resolve) => {
    if (signal.aborted || feed.activeRun !== run) {
      resolve("poll");
      return;
    }
    if (isDocumentVisible() && (delayMs <= 0 || feed.pendingRefresh)) {
      feed.pendingRefresh = false;
      resolve("poll");
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pausedWhileWaiting = !isDocumentVisible();
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const finish = (nextReason: "poll" | "observation" = "poll") => {
      if (settled) return;
      settled = true;
      clearTimer();
      signal.removeEventListener("abort", onAbort);
      unsubscribeVisibility();
      if (feed.wake === onWake) feed.wake = undefined;
      if (nextReason === "poll" && !signal.aborted && feed.activeRun === run) {
        feed.pendingRefresh = false;
      }
      resolve(nextReason);
    };
    const onAbort = () => finish("poll");
    const onWake = (nextReason: "poll" | "observation") => {
      if (nextReason === "observation") {
        finish("observation");
        return;
      }
      if (!isDocumentVisible()) {
        if (feed.activeRun === run) feed.pendingRefresh = true;
        return;
      }
      finish("poll");
    };
    const syncVisibility = () => {
      if (isDocumentVisible()) {
        if (pausedWhileWaiting || delayMs <= 0 || feed.pendingRefresh) {
          finish("poll");
        }
      } else {
        pausedWhileWaiting = true;
        clearTimer();
      }
    };
    feed.wake = onWake;
    const unsubscribeVisibility = subscribeDocumentVisibility(syncVisibility);
    signal.addEventListener("abort", onAbort, { once: true });
    if (!pausedWhileWaiting) {
      timer = setTimeout(() => finish("poll"), delayMs);
    }
  });
}

interface SimulationObserveResponse {
  cursor: { source: string; revision: number };
  snapshot?: OsdlDevicesResponse;
  changes?: OsdlDeviceStatus[];
}

async function observeSimulationStep(
  context: OpenSDLContext,
  signal: AbortSignal,
  cursor: { source: string; revision: number } | undefined,
): Promise<
  | { readonly paused: true }
  | { readonly paused: false; readonly update: SimulationObserveResponse }
> {
  if (signal.aborted || !isDocumentVisible()) {
    return { paused: true };
  }
  const attemptController = new AbortController();
  let pausedByVisibility = false;
  const onOuterAbort = () => attemptController.abort();
  const syncVisibility = () => {
    if (!isDocumentVisible()) {
      pausedByVisibility = true;
      attemptController.abort();
    }
  };
  const unsubscribeVisibility = subscribeDocumentVisibility(syncVisibility);
  signal.addEventListener("abort", onOuterAbort, { once: true });
  try {
    const update = await callOpenSDLTool<SimulationObserveResponse>(
      context,
      "simulation.observe",
      { after: cursor ?? null },
      { signal: attemptController.signal },
    );
    return { paused: false, update };
  } catch (error) {
    if (!signal.aborted && pausedByVisibility) {
      return { paused: true };
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", onOuterAbort);
    unsubscribeVisibility();
  }
}

function resetFeedForRun(feed: Feed, run: symbol): void {
  feed.activeRun = run;
  feed.snapshot = undefined;
  feed.wake = undefined;
  feed.pendingRefresh = false;
}

function applySimulationChanges(
  currentSnapshot: OsdlDevicesResponse,
  incomingChanges: readonly OsdlDeviceStatus[],
): OsdlDevicesResponse | undefined {
  const changes = new Map(
    incomingChanges.map((status) => [status.device_id, status]),
  );
  let changed = false;
  const nextDevices = currentSnapshot.devices.map((device) => {
    const status = changes.get(device.device_id);
    if (
      !status ||
      (device.last_status && status.timestamp < device.last_status.timestamp)
    ) {
      return device;
    }
    const nextStatus = device.last_status
      ? replaceEqualDeep(device.last_status, status)
      : status;
    if (nextStatus === device.last_status) {
      return device;
    }
    changed = true;
    return { ...device, last_status: nextStatus };
  });
  return changed ? { ...currentSnapshot, devices: nextDevices } : undefined;
}

async function* openSimulationFeed(
  context: OpenSDLContext,
  feed: Feed,
  run: symbol,
  signal: AbortSignal,
) {
  let cursor: { source: string; revision: number } | undefined;
  while (!signal.aborted && feed.activeRun === run) {
    if (!isDocumentVisible()) {
      await waitForFeedTurn(feed, run, signal);
      if (signal.aborted || feed.activeRun !== run) break;
    }
    feed.pendingRefresh = false;
    try {
      const step = await observeSimulationStep(context, signal, cursor);
      if (signal.aborted || feed.activeRun !== run) break;
      if (step.paused) continue;
      const { update } = step;
      cursor = update.cursor;
      let nextSnapshot: OsdlDevicesResponse | undefined;
      if (update.snapshot) {
        const merged = feed.snapshot
          ? replaceEqualDeep(feed.snapshot, update.snapshot)
          : update.snapshot;
        if (merged !== feed.snapshot) {
          nextSnapshot = merged;
        }
      } else if (feed.snapshot && update.changes?.length) {
        nextSnapshot = applySimulationChanges(feed.snapshot, update.changes);
      }
      if (!nextSnapshot) continue;
      feed.snapshot = nextSnapshot;
      yield { ok: true as const, value: nextSnapshot };
    } catch (error) {
      if (signal.aborted || feed.activeRun !== run) return;
      cursor = undefined;
      feed.snapshot = undefined;
      yield { ok: false as const, error };
      await waitForFeedTurn(feed, run, signal, 1000);
    }
  }
}

async function* openDeviceFeed(
  authority: ReturnType<typeof laboratoryAuthority>,
  feed: Feed,
  run: symbol,
  signal: AbortSignal,
) {
  let reason: "poll" | "observation" = "poll";
  let denial: unknown;
  let publishedSnapshot: OsdlDevicesResponse | undefined;
  while (!signal.aborted && feed.activeRun === run) {
    if (reason === "poll" && !isDocumentVisible()) {
      reason = await waitForFeedTurn(feed, run, signal);
      if (signal.aborted || feed.activeRun !== run) break;
    }
    try {
      let recover: ((profileId?: string) => void) | undefined;
      if (reason === "poll") {
        feed.pendingRefresh = false;
        recover = authority.beginInventoryRecovery();
        const incoming = await callOpenSDLTool<OsdlDevicesResponse>(
          authority.context,
          "devices.list",
          {},
          { signal },
        );
        if (signal.aborted || feed.activeRun !== run) break;
        const previous = authority.getSnapshot() ? undefined : feed.snapshot;
        feed.snapshot = reconcileInstrumentSnapshot(previous, incoming);
        denial = undefined;
      }
      if (feed.snapshot && feed.snapshot !== publishedSnapshot) {
        const snapshotToPublish = feed.snapshot;
        yield { ok: true as const, value: snapshotToPublish };
        publishedSnapshot = snapshotToPublish;
      }
      if (
        recover &&
        !signal.aborted &&
        feed.activeRun === run &&
        Array.isArray(feed.snapshot?.devices)
      ) {
        recover(feed.snapshot.profile_id);
      }
      if (feed.snapshot && feed.snapshot !== publishedSnapshot) {
        reason = "observation";
        continue;
      }
    } catch (error) {
      if (signal.aborted || feed.activeRun !== run) return;
      publishedSnapshot = undefined;
      if (laboratoryAccessDenied(error)) {
        denial = error;
        feed.snapshot = undefined;
      }
      yield { ok: false as const, error: denial ?? error };
    }
    reason = await waitForFeedTurn(
      feed,
      run,
      signal,
      DEVICE_REFRESH_INTERVAL_MS,
    );
  }
}

/** Poll only while either installed view demands this resource. Never overlap calls. */
export function registerResources(host: OpenSDLContext) {
  const authority = laboratoryAuthority(host);
  const { context } = authority;
  const sources = new Map<string, Feed>();
  feeds.set(context, sources);
  context.resources.register({
    protocol: "opensdl",
    async *open(address, { signal }) {
      if (address !== deviceAddress && address !== simulationAddress)
        throw new Error("Unknown OpenSDL resource");
      const feed = getOrCreateFeed(sources, address);
      const run = Symbol("opensdl-feed-run");
      resetFeedForRun(feed, run);
      try {
        if (address === simulationAddress) {
          yield* openSimulationFeed(context, feed, run, signal);
          return;
        }
        yield* openDeviceFeed(authority, feed, run, signal);
      } finally {
        if (feed.activeRun === run) {
          feed.activeRun = undefined;
          feed.snapshot = undefined;
          feed.wake = undefined;
          feed.pendingRefresh = false;
        }
      }
    },
  });
}
