import type { ComponentType } from "react";
import type {
  ClientModuleAccessSnapshot,
  ClientModuleContext,
  ClientModuleMediaOfferRequest,
  ClientModuleMediaOfferResult,
  ClientModulePreferences,
  ClientModuleToolCall,
  ClientModuleToolResult,
  PluginDisposer,
  ResourceProvider,
  ResourceSnapshot,
  ResourceSource,
} from "@liyanlabs/plugin-sdk";

declare module "virtual:liyanlabs-preview.css" {}

export interface PluginUIPreviewDefinition {
  title: string;
  scenarios: Array<{ id: string; title: string; Component: ComponentType }>;
}

export interface PreviewServices {
  tools: (
    input: ClientModuleToolCall,
    signal: AbortSignal,
  ) => Promise<ClientModuleToolResult>;
  mediaOffer?: (
    input: ClientModuleMediaOfferRequest,
    signal: AbortSignal,
  ) => Promise<ClientModuleMediaOfferResult>;
}

function createPreviewPreferences(signal: AbortSignal): ClientModulePreferences {
  const values = new Map<string, unknown>();
  const listeners = new Map<string, Set<() => void>>();
  return {
    get<Value = unknown>(key: string): Value | undefined {
      return values.get(key) as Value | undefined;
    },
    set(key: string, value: unknown): void {
      if (signal.aborted) return;
      if (value === undefined) {
        values.delete(key);
      } else {
        values.set(key, value);
      }
      const keyListeners = listeners.get(key);
      if (!keyListeners) return;
      for (const listener of [...keyListeners]) {
        listener();
      }
    },
    subscribe(key: string, listener: () => void): () => void {
      if (signal.aborted) return () => {};
      let keyListeners = listeners.get(key);
      if (!keyListeners) {
        keyListeners = new Set();
        listeners.set(key, keyListeners);
      }
      keyListeners.add(listener);
      return () => {
        keyListeners?.delete(listener);
      };
    },
  };
}

function createPreviewResources(signal: AbortSignal) {
  const providers = new Map<string, ResourceProvider>();
  const records = new Map<
    string,
    {
      snapshot: ResourceSnapshot<unknown>;
      listeners: Set<() => void>;
      holders: number;
      controller?: AbortController;
      source: ResourceSource<unknown>;
    }
  >();

  const protocolOf = (address: string): string | undefined => {
    try {
      const parsed = new URL(address);
      return parsed.protocol === "liyanlabs-resource:" && parsed.hostname
        ? parsed.hostname.toLowerCase()
        : undefined;
    } catch {
      return undefined;
    }
  };

  const publish = (
    record: { snapshot: ResourceSnapshot<unknown>; listeners: Set<() => void> },
    next: ResourceSnapshot<unknown>,
  ) => {
    record.snapshot = next;
    for (const listener of [...record.listeners]) {
      listener();
    }
  };

  const start = (
    address: string,
    record: {
      snapshot: ResourceSnapshot<unknown>;
      listeners: Set<() => void>;
      controller?: AbortController;
    },
  ) => {
    const protocol = protocolOf(address);
    const provider = protocol ? providers.get(protocol) : undefined;
    if (!provider) return;
    const controller = new AbortController();
    record.controller = controller;
    publish(record, { status: "loading", value: undefined, failure: undefined });
    void (async () => {
      try {
        for await (const frame of provider.open(address, {
          signal: controller.signal,
        })) {
          if (controller.signal.aborted) break;
          publish(
            record,
            frame.ok
              ? { status: "live", value: frame.value, failure: undefined }
              : {
                  status: "failed",
                  value: record.snapshot.value,
                  failure: frame.error,
                },
          );
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          publish(record, {
            status: "failed",
            value: record.snapshot.value,
            failure: error,
          });
        }
      }
    })();
  };

  const getRecord = (address: string) => {
    const existing = records.get(address);
    if (existing) return existing;
    const record = {
      snapshot: {
        status: "loading",
        value: undefined,
        failure: undefined,
      } as ResourceSnapshot<unknown>,
      listeners: new Set<() => void>(),
      holders: 0,
      controller: undefined as AbortController | undefined,
      source: {
        getSnapshot: () => record.snapshot,
        subscribe: (listener: () => void) => {
          record.listeners.add(listener);
          record.holders += 1;
          if (record.holders === 1) start(address, record);
          return () => {
            record.listeners.delete(listener);
            record.holders -= 1;
            if (record.holders <= 0) {
              record.controller?.abort();
              record.controller = undefined;
            }
          };
        },
      },
    };
    records.set(address, record);
    return record;
  };

  return {
    register<Value>(provider: ResourceProvider<Value>) {
      providers.set(provider.protocol, provider as ResourceProvider);
      return async () => {
        if (providers.get(provider.protocol) === provider) {
          providers.delete(provider.protocol);
        }
      };
    },
    source<Value = unknown>(address: string): ResourceSource<Value> {
      return getRecord(address).source as ResourceSource<Value>;
    },
    pin(address: string, pinSignal: AbortSignal) {
      if (signal.aborted || pinSignal.aborted) return () => {};
      const unsubscribe = getRecord(address).source.subscribe(() => {});
      pinSignal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
  };
}

export function createPreviewContext(services: PreviewServices): {
  context: ClientModuleContext<unknown>;
  dispose(): Promise<void>;
} {
  const controller = new AbortController();
  const disposers: PluginDisposer[] = [];
  const accessSnapshot: ClientModuleAccessSnapshot = Object.freeze({
    mode: "personal",
    role: "manager",
    isOwner: true,
    canOperate: true,
    canManage: true,
  });
  const invokeTool = (
    input: ClientModuleToolCall,
    options?: { signal?: AbortSignal },
  ) => services.tools(input, options?.signal ?? controller.signal);
  const context: ClientModuleContext<unknown> = {
    signal: controller.signal,
    effect(setup) {
      const cleanup = setup();
      disposers.push(cleanup);
      return async () => {
        await cleanup();
      };
    },
    sidebarRightTabs: {
      register: () => async () => {},
    },
    settings: {
      register: () => async () => {},
    },
    resources: createPreviewResources(controller.signal),
    identity: "preview-installation",
    scopeId: "personal:preview-installation",
    installationId: "preview-installation",
    access: {
      ...accessSnapshot,
      subscribe: () => () => {},
      getSnapshot: () => accessSnapshot,
    },
    environment: {
      backendUrl: "https://liyanlabs.local",
      hubOrigin: "https://hub.liyanlabs.com",
    },
    files: {
      async read(filePath) {
        const response = await fetch(`/${filePath}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          bytes,
          mediaType:
            response.headers.get("content-type") ?? "application/octet-stream",
        };
      },
    },
    tools: {
      call: invokeTool,
      callAction: invokeTool,
    },
    connections: {
      list: async () => [],
    },
    media: {
      offer: (input, options) =>
        services.mediaOffer
          ? services.mediaOffer(input, options?.signal ?? controller.signal)
          : Promise.resolve({ sdp: "" }),
    },
    preferences: createPreviewPreferences(controller.signal),
    users: {
      lookup: async () => ({}),
    },
  };
  return {
    context,
    async dispose() {
      controller.abort();
      for (const cleanup of [...disposers].reverse()) {
        await cleanup();
      }
    },
  };
}
