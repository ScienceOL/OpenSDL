import {
  QueryClientContext,
  useMutation,
  type QueryClient,
} from "@tanstack/react-query";
import { useCallback, useContext, useState } from "react";
import type { HubConfigSnapshot } from "../contract";
import { callOpenSDLAction, callOpenSDLTool } from "../core/opensdlClient";
import { useOpenSDL, type OpenSDLContext } from "../runtime";
import {
  getDefaultHubOrigin,
  normalizeHubOrigin,
  setActiveHubOrigin,
  setHubOrigin,
  useHubOrigin,
} from "../service/hubService";
import { hubKeys } from "./queries/useHubQueries";
import { readOpenSDLAccessSnapshot } from "../core/openSDLScope";
import { useOpenSDLAccess } from "./useOpenSDLAccess";

export type HubConfig = HubConfigSnapshot;

export function bootstrapHubOrigin(
  client: Pick<OpenSDLContext, "tools" | "signal"> & {
    readonly environment: Readonly<{ hubOrigin?: string }>;
  },
): Promise<HubConfigSnapshot | null> {
  setHubOrigin(client.environment.hubOrigin ?? "", client.signal);
  return callOpenSDLTool<HubConfigSnapshot | null>(
    client,
    "hub.config.read",
    {},
    { signal: client.signal },
  )
    .then((hub) => {
      if (!client.signal.aborted && hub?.origin) {
        setActiveHubOrigin(hub.origin);
      }
      return hub ?? null;
    })
    .catch(() => null);
}

export async function persistHubOrigin(
  client: Pick<OpenSDLContext, "tools"> & {
    readonly signal?: AbortSignal;
    readonly access?: OpenSDLContext["access"];
  },
  queryClient: QueryClient | null | undefined,
  origin: string | null,
  signal?: AbortSignal,
): Promise<HubConfigSnapshot> {
  if (readOpenSDLAccessSnapshot(client.access).mode === "shared") {
    throw new Error("Hub configuration is read-only in shared mode");
  }
  const trimmed = origin?.trim() || null;
  const effectiveSignal = signal ?? client.signal;
  const updated = await callOpenSDLAction<HubConfigSnapshot>(
    client,
    "hub.config.update",
    { origin: trimmed },
    { signal: effectiveSignal },
  );
  if (!effectiveSignal?.aborted) {
    setActiveHubOrigin(updated?.origin ?? trimmed);
    if (queryClient) {
      await queryClient.invalidateQueries({ queryKey: hubKeys.all });
    }
  }
  return updated;
}

export function useHubOriginMutation() {
  const context = useOpenSDL();
  const queryClient = useContext(QueryClientContext);
  return useMutation({
    mutationFn: (origin: string | null) =>
      persistHubOrigin(context, queryClient, origin),
  });
}

export function useHubOriginDraft(
  hubConfig: HubConfigSnapshot | null | undefined,
  updateOrigin: (origin: string | null) => Promise<unknown> | void,
  busy = false,
) {
  const access = useOpenSDLAccess();
  const activeHubOrigin = useHubOrigin();
  const effectiveOrigin = hubConfig?.origin || activeHubOrigin;
  const defaultOrigin = hubConfig?.default_origin || getDefaultHubOrigin();
  const writable = access.canConfigureRuntime && (hubConfig?.writable ?? false);
  const isCustom = hubConfig
    ? hubConfig.customized
    : Boolean(
        effectiveOrigin && defaultOrigin && effectiveOrigin !== defaultOrigin,
      );
  const [draftState, setDraftState] = useState<{
    base: string;
    value: string;
  } | null>(null);
  const draft =
    draftState && draftState.base === effectiveOrigin
      ? draftState.value
      : effectiveOrigin;
  const normalizedDraft = normalizeHubOrigin(draft);
  const dirty = normalizedDraft !== effectiveOrigin;
  const canReset =
    writable &&
    !busy &&
    (isCustom || (Boolean(defaultOrigin) && normalizedDraft !== defaultOrigin));
  const canSave = writable && !busy && dirty;

  const setDraft = useCallback(
    (value: string) => {
      setDraftState({ base: effectiveOrigin, value });
    },
    [effectiveOrigin],
  );

  const submit = useCallback(() => {
    if (!writable) return undefined;
    const next =
      normalizedDraft && normalizedDraft !== defaultOrigin
        ? normalizedDraft
        : null;
    return updateOrigin(next);
  }, [writable, normalizedDraft, defaultOrigin, updateOrigin]);

  const reset = useCallback(() => {
    if (!writable) return undefined;
    setDraftState(null);
    return updateOrigin(null);
  }, [writable, updateOrigin]);

  return {
    effectiveOrigin,
    defaultOrigin,
    isCustom,
    writable,
    draft,
    normalizedDraft,
    dirty,
    canSave,
    canReset,
    setDraft,
    submit,
    reset,
  };
}
