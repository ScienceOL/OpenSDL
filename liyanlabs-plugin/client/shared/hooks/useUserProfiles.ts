import { useEffect, useMemo, useState } from "react";
import type { ClientModuleUserProfile } from "@liyanlabs/plugin-sdk";
import { useOpenSDL, type OpenSDLContext } from "../runtime";

const EMPTY_PROFILES: Readonly<Record<string, ClientModuleUserProfile>> =
  Object.freeze({});

const profileCaches = new WeakMap<
  OpenSDLContext["users"],
  Map<string, ClientModuleUserProfile>
>();

function getProfileCache(
  users: OpenSDLContext["users"],
): Map<string, ClientModuleUserProfile> {
  let cache = profileCaches.get(users);
  if (!cache) {
    cache = new Map();
    profileCaches.set(users, cache);
  }
  return cache;
}

function normalizeUserIds(
  rawIds: readonly (string | null | undefined)[],
): string[] {
  const unique = new Set<string>();
  for (const rawId of rawIds) {
    if (typeof rawId !== "string") continue;
    const trimmed = rawId.trim();
    if (trimmed.length > 0) {
      unique.add(trimmed);
    }
  }
  return [...unique].sort();
}

function readCachedProfiles(
  cache: Map<string, ClientModuleUserProfile>,
  userIds: readonly string[],
): Readonly<Record<string, ClientModuleUserProfile>> {
  if (userIds.length === 0) return EMPTY_PROFILES;
  const resolved: Record<string, ClientModuleUserProfile> = {};
  let foundCount = 0;
  for (const userId of userIds) {
    const profile = cache.get(userId);
    if (profile) {
      resolved[userId] = profile;
      foundCount += 1;
    }
  }
  return foundCount > 0 ? resolved : EMPTY_PROFILES;
}

export function useUserProfiles(
  rawIds: readonly (string | null | undefined)[],
): Readonly<Record<string, ClientModuleUserProfile>> {
  const context = useOpenSDL();
  const users = context.users;
  const requestKey = normalizeUserIds(rawIds).join("\u0000");
  const normalizedIds = useMemo(
    () => (requestKey ? requestKey.split("\u0000") : []),
    [requestKey],
  );
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (
      normalizedIds.length === 0 ||
      !users ||
      typeof users.lookup !== "function"
    ) {
      return;
    }
    const cache = getProfileCache(users);
    const missingIds = normalizedIds.filter((userId) => !cache.has(userId));
    if (missingIds.length === 0) {
      return;
    }
    const controller = new AbortController();
    void users
      .lookup(missingIds, { signal: controller.signal })
      .then((lookedUp) => {
        if (controller.signal.aborted || !lookedUp) return;
        let changed = false;
        for (const [userId, profile] of Object.entries(lookedUp)) {
          if (
            profile &&
            typeof profile.displayName === "string" &&
            typeof profile.avatarUrl === "string"
          ) {
            cache.set(userId, profile);
            changed = true;
          }
        }
        if (changed) {
          setRevision((current) => current + 1);
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [normalizedIds, users]);

  return useMemo(() => {
    if (!users || normalizedIds.length === 0) {
      return EMPTY_PROFILES;
    }
    const cache = getProfileCache(users);
    return readCachedProfiles(cache, normalizedIds);
  }, [normalizedIds, revision, users]);
}
