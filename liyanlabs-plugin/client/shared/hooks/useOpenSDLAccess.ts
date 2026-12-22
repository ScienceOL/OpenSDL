import { useCallback, useSyncExternalStore } from "react";
import type { ClientModuleAccessSnapshot } from "@liyanlabs/plugin-sdk";
import { readOpenSDLAccessSnapshot } from "../core/openSDLScope";
import { useOpenSDL } from "../runtime";

export interface OpenSDLAccessState extends ClientModuleAccessSnapshot {
  readonly isShared: boolean;
  readonly canConfigureRuntime: boolean;
}

const NOOP_SUBSCRIBE = () => () => {};

const accessStateCache = new WeakMap<
  ClientModuleAccessSnapshot,
  OpenSDLAccessState
>();

export function toOpenSDLAccessState(
  snapshot: ClientModuleAccessSnapshot,
): OpenSDLAccessState {
  const cached = accessStateCache.get(snapshot);
  if (cached) return cached;
  const isShared = snapshot.mode === "shared";
  const derived: OpenSDLAccessState = Object.freeze({
    ...snapshot,
    isShared,
    canConfigureRuntime: !isShared,
  });
  accessStateCache.set(snapshot, derived);
  return derived;
}

export function useOpenSDLAccess(): OpenSDLAccessState {
  const context = useOpenSDL();
  const access = context.access;
  const subscribe =
    access && typeof access.subscribe === "function"
      ? access.subscribe
      : NOOP_SUBSCRIBE;
  const fallbackSnapshot = useCallback(
    () => readOpenSDLAccessSnapshot(access),
    [access],
  );
  const getSnapshot =
    access && typeof access.getSnapshot === "function"
      ? access.getSnapshot
      : fallbackSnapshot;
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return toOpenSDLAccessState(snapshot);
}
