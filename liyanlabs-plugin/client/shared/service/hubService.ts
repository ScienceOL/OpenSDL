import { useSyncExternalStore } from "react";
import type {
  HubAssetPage,
  HubAssetVersion,
  HubCatalogFilters,
} from "../types/hub";

export interface HubPreset {
  readonly id: "prod" | "test" | "uat";
  readonly origin: string;
}

export const HUB_PRESETS: readonly HubPreset[] = [
  { id: "prod", origin: "https://hub.liyanlabs.com" },
  { id: "test", origin: "https://hub.test.liyanlabs.com" },
  { id: "uat", origin: "https://hub.uat.liyanlabs.com" },
];

let defaultHubOrigin = "";
let hubOrigin = "";
let lifetime: AbortSignal | undefined;
const originSubscribers = new Set<() => void>();

export function normalizeHubOrigin(value?: string | null): string {
  return value ? value.trim().replace(/\/+$/, "") : "";
}

function notifyOriginSubscribers() {
  for (const listener of originSubscribers) listener();
}

export function setHubOrigin(value: string, signal: AbortSignal) {
  const normalized = normalizeHubOrigin(value);
  const previous = hubOrigin;
  lifetime = signal;
  if (signal.aborted) {
    defaultHubOrigin = "";
    hubOrigin = "";
    if (previous !== hubOrigin) notifyOriginSubscribers();
    return;
  }
  defaultHubOrigin = normalized;
  hubOrigin = normalized;
  if (previous !== hubOrigin) notifyOriginSubscribers();
  signal.addEventListener(
    "abort",
    () => {
      if (lifetime !== signal) return;
      const hadOrigin = hubOrigin !== "";
      defaultHubOrigin = "";
      hubOrigin = "";
      lifetime = undefined;
      if (hadOrigin) notifyOriginSubscribers();
    },
    { once: true },
  );
}

export function setActiveHubOrigin(origin: string | null | undefined) {
  const normalized = normalizeHubOrigin(origin);
  const next = normalized || defaultHubOrigin;
  if (next === hubOrigin) return;
  hubOrigin = next;
  notifyOriginSubscribers();
}

export function getHubOrigin(): string {
  return hubOrigin;
}

export function getDefaultHubOrigin(): string {
  return defaultHubOrigin;
}

export function subscribeHubOrigin(listener: () => void): () => void {
  originSubscribers.add(listener);
  return () => {
    originSubscribers.delete(listener);
  };
}

export function useHubOrigin(): string {
  return useSyncExternalStore(subscribeHubOrigin, getHubOrigin, getHubOrigin);
}

export function hubOriginHost(origin = hubOrigin): string {
  const normalized = normalizeHubOrigin(origin);
  if (!normalized) return "";
  try {
    return new URL(normalized).host.toLowerCase();
  } catch {
    return "";
  }
}

export class HubCatalogError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HubCatalogError";
  }
}

/** Dedicated public transport: no account client, token, cookies or refresh flow. */
async function catalogGet<T>(
  origin: string,
  path: string,
  filters?: HubCatalogFilters,
  signal?: AbortSignal,
): Promise<T> {
  const boundLifetime = lifetime;
  const controller = new AbortController(),
    abort = () => controller.abort();
  boundLifetime?.addEventListener("abort", abort, { once: true });
  signal?.addEventListener("abort", abort, { once: true });
  if (boundLifetime?.aborted || signal?.aborted) controller.abort();
  try {
    const url = new URL(`${origin}/api/v1/assets${path}`);
    for (const [key, value] of Object.entries(filters ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: "GET",
        signal: controller.signal,
        credentials: "omit",
        headers: { Accept: "application/json" },
      });
    } catch (cause) {
      throw new Error("Hub catalog request failed", { cause });
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (cause) {
      if (response.ok)
        throw new Error("Hub catalog returned invalid JSON", { cause });
    }
    if (!response.ok) {
      const detail =
        body !== null && typeof body === "object" && "detail" in body
          ? body.detail
          : undefined;
      throw new HubCatalogError(
        response.status,
        typeof detail === "string"
          ? detail
          : `Hub catalog returned HTTP ${response.status}`,
      );
    }
    return body as T;
  } finally {
    boundLifetime?.removeEventListener("abort", abort);
    signal?.removeEventListener("abort", abort);
  }
}

function assetPath(namespace: string, name: string): string {
  return `/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`;
}

function normalizeAssetVersion(
  item: HubAssetVersion,
  origin: string,
): HubAssetVersion {
  if (item.preview?.url) {
    item.preview.url = new URL(item.preview.url, origin).href;
  }
  if (item.thumbnail?.url) {
    item.thumbnail.url = new URL(item.thumbnail.url, origin).href;
  }
  return item;
}

class HubService {
  async list(
    filters: HubCatalogFilters = {},
    signal?: AbortSignal,
  ): Promise<HubAssetPage> {
    const origin = hubOrigin;
    const page = await catalogGet<HubAssetPage>(origin, "", filters, signal);
    for (const item of page.items) normalizeAssetVersion(item, origin);
    return page;
  }

  async get(
    namespace: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<HubAssetVersion> {
    const origin = hubOrigin;
    return normalizeAssetVersion(
      await catalogGet(origin, assetPath(namespace, name), undefined, signal),
      origin,
    );
  }

  async versions(
    namespace: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<HubAssetPage> {
    const origin = hubOrigin;
    const page = await catalogGet<HubAssetPage>(
      origin,
      `${assetPath(namespace, name)}/versions`,
      undefined,
      signal,
    );
    for (const item of page.items) normalizeAssetVersion(item, origin);
    return page;
  }

  async version(
    namespace: string,
    name: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<HubAssetVersion> {
    const origin = hubOrigin;
    return normalizeAssetVersion(
      await catalogGet(
        origin,
        `${assetPath(namespace, name)}/versions/${encodeURIComponent(version)}`,
        undefined,
        signal,
      ),
      origin,
    );
  }
}

export const hubService = new HubService();
