import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  defaultRoom,
  parseOciAssetReference,
  resolveBuiltinRoom,
  type ResolvedEnvironment,
  type RoomLayout,
} from "../core/environmentAsset";
import { useRoomAsset } from "./useRoomAsset";

export interface QuerySnapshotSource<TData, TRefetch> {
  readonly data: TData | undefined;
  readonly error: unknown;
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly isError: boolean;
  readonly isSuccess: boolean;
  readonly dataUpdatedAt: number;
  readonly refetch: TRefetch;
}

export function useStableQuerySnapshot<TData, TRefetch>(
  query: QuerySnapshotSource<unknown, TRefetch>,
  data: TData | undefined,
  overrideIsError?: boolean,
) {
  const {
    error,
    isPending,
    isFetching,
    isError,
    isSuccess,
    dataUpdatedAt,
    refetch,
  } = query;
  const resolvedIsError = overrideIsError ?? isError;
  return useMemo(
    () => ({
      data,
      error,
      isPending,
      isFetching,
      isError: resolvedIsError,
      isSuccess,
      dataUpdatedAt,
      refetch,
    }),
    [
      data,
      error,
      isPending,
      isFetching,
      resolvedIsError,
      isSuccess,
      dataUpdatedAt,
      refetch,
    ],
  );
}

interface AwaitingSavedRoom {
  readonly scopeKey: string;
  readonly roomRef: string;
  readonly token: number;
}

interface ScopedResolvedRoom {
  readonly scopeKey: string;
  readonly room: ResolvedEnvironment;
}

export interface UseSimulationRoomFallbackOptions {
  readonly roomScopeKey: string;
  readonly savedRoomRef: string | undefined;
  readonly savedRoomLayout?: RoomLayout | null;
  readonly savedRoomPreviews?: Record<string, string>;
  readonly roomRefOverride?: string | null;
  readonly enabled: boolean;
  readonly mutationPending: boolean;
}

export function useSimulationRoomFallback({
  roomScopeKey,
  savedRoomRef,
  savedRoomLayout,
  savedRoomPreviews,
  roomRefOverride,
  enabled,
  mutationPending,
}: UseSimulationRoomFallbackOptions) {
  const mountedRef = useRef(true);
  const awaitingSavedRoomTokenRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [awaitingSavedRoom, setAwaitingSavedRoom] =
    useState<AwaitingSavedRoom | null>(null);
  const [lastResolvedRoom, setLastResolvedRoom] =
    useState<ScopedResolvedRoom | null>(null);

  const beginAwaitingSavedRoom = useCallback(
    (scopeKey: string, roomRef: string) => {
      const token = ++awaitingSavedRoomTokenRef.current;
      setAwaitingSavedRoom({ scopeKey, roomRef, token });
      return () => {
        if (!mountedRef.current) return;
        setAwaitingSavedRoom((previous) =>
          previous?.token === token ? null : previous,
        );
      };
    },
    [],
  );

  const requestedRoomRef = roomRefOverride ?? savedRoomRef;
  const inlineSavedRoom = useMemo<ResolvedEnvironment | null>(() => {
    if (!requestedRoomRef || requestedRoomRef !== savedRoomRef) return null;
    const builtin = resolveBuiltinRoom(requestedRoomRef);
    if (builtin) return builtin;
    if (!savedRoomLayout) return null;
    const manifestDigest = parseOciAssetReference(requestedRoomRef)?.digest;
    const previewDigest = manifestDigest
      ? savedRoomPreviews?.[manifestDigest]
      : undefined;
    if (!previewDigest) return null;
    return {
      ref: requestedRoomRef,
      digest: previewDigest,
      manifestDigest,
      layout: savedRoomLayout,
    };
  }, [requestedRoomRef, savedRoomRef, savedRoomLayout, savedRoomPreviews]);

  const roomQuery = useRoomAsset(
    requestedRoomRef,
    enabled && inlineSavedRoom === null,
  );
  const resolvedQueryRoom = inlineSavedRoom ?? roomQuery.data;

  useEffect(() => {
    if (requestedRoomRef && resolvedQueryRoom) {
      setLastResolvedRoom((previous) =>
        previous?.scopeKey === roomScopeKey &&
        previous.room === resolvedQueryRoom
          ? previous
          : { scopeKey: roomScopeKey, room: resolvedQueryRoom },
      );
      setAwaitingSavedRoom((previous) =>
        previous &&
        previous.scopeKey === roomScopeKey &&
        previous.roomRef === resolvedQueryRoom.ref
          ? null
          : previous,
      );
    }
  }, [requestedRoomRef, roomScopeKey, resolvedQueryRoom]);

  const isDraftRoomOverride =
    Boolean(roomRefOverride) && roomRefOverride !== savedRoomRef;
  const hasScopedResolvedRoom = lastResolvedRoom?.scopeKey === roomScopeKey;
  const isAwaitingSavedRoom =
    awaitingSavedRoom !== null &&
    awaitingSavedRoom.scopeKey === roomScopeKey &&
    awaitingSavedRoom.roomRef === requestedRoomRef;
  const fallbackRoom =
    (hasScopedResolvedRoom ? lastResolvedRoom.room : undefined) ??
    resolveBuiltinRoom(savedRoomRef) ??
    defaultRoom;
  const useFallbackRoom =
    !resolvedQueryRoom &&
    (isDraftRoomOverride ||
      isAwaitingSavedRoom ||
      (hasScopedResolvedRoom && (roomQuery.isFetching || mutationPending)));
  const room = useStableQuerySnapshot(
    roomQuery,
    useFallbackRoom ? fallbackRoom : resolvedQueryRoom,
    inlineSavedRoom ? false : useFallbackRoom ? false : roomQuery.isError,
  );

  return { room, beginAwaitingSavedRoom };
}
