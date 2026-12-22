import type { ComponentType } from "react";
import {
  isRecord,
  type CapsuleExtensionDefinition,
  type CapsuleExtensionProps,
  type ClientModuleAccessContext,
  type ClientModuleAccessSnapshot,
  type ClientModuleContext,
  type ClientModuleMediaOfferRequest,
  type ClientModuleMediaOfferResult,
  type ClientModulePreferences,
  type ClientModuleRole,
  type ClientModuleToolCall,
  type ClientModuleToolResult,
  type ClientModuleUserProfile,
  type PluginDisposer,
  type PluginResources,
  type ResourceProvider,
  type ResourceSnapshot,
  type ResourceSource,
} from "@liyanlabs/plugin-sdk";
import { encodeOpenSDLToolResult } from "../core/opensdlClient";

export class PluginLifecycle {
  private readonly controller = new AbortController();
  private readonly disposers = new Set<() => Promise<void>>();
  private disposal: Promise<void> | undefined;
  private closed = false;

  readonly signal = this.controller.signal;

  readonly effect = (setup: () => PluginDisposer): (() => Promise<void>) => {
    if (this.closed) {
      throw new Error("Plugin activation has been disposed");
    }
    const cleanup = setup();
    let task: Promise<void> | undefined;
    const dispose = (): Promise<void> => {
      if (!task) {
        task = Promise.resolve()
          .then(cleanup)
          .finally(() => {
            this.disposers.delete(dispose);
          });
      }
      return task;
    };
    this.disposers.add(dispose);
    return dispose;
  };

  readonly dispose = (): Promise<void> => {
    if (this.disposal) {
      return this.disposal;
    }
    this.closed = true;
    this.disposal = Promise.resolve().then(async () => {
      const pending = [...this.disposers].reverse();
      const errors: unknown[] = [];
      for (const dispose of pending) {
        try {
          await dispose();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) {
        throw new AggregateError(errors, "Plugin cleanup failed");
      }
    });
    this.controller.abort();
    return this.disposal;
  };
}

interface ResourceRecordState {
  protocol: string | undefined;
  snapshot: ResourceSnapshot<unknown>;
  source: ResourceSource<unknown>;
  listeners: Set<() => void>;
  holders: number;
  controller?: AbortController;
}

function idleResourceSnapshot(
  status: "none" | "loading",
): ResourceSnapshot<unknown> {
  return { status, value: undefined, failure: undefined };
}

function protocolOfAddress(address: string): string | undefined {
  try {
    const parsedUrl = new URL(address);
    return parsedUrl.protocol === "liyanlabs-resource:" && parsedUrl.hostname
      ? parsedUrl.hostname.toLowerCase()
      : undefined;
  } catch {
    return undefined;
  }
}

export class ResourceRegistry {
  private readonly providers = new Map<string, ResourceProvider>();
  private readonly records = new Map<string, ResourceRecordState>();

  scope(
    lifecycle: Pick<PluginLifecycle, "signal" | "effect">,
  ): PluginResources {
    return {
      source: this.source,
      pin: (address, signal) => {
        if (signal.aborted) {
          return () => {};
        }
        const remove = lifecycle.effect(() => this.pin(address, signal));
        return () => {
          void remove().catch(() => {});
        };
      },
      register: (provider) =>
        lifecycle.effect(() => {
          const protocol = provider.protocol;
          if (!/^[a-z][a-z0-9-]*$/.test(protocol)) {
            throw new Error("Invalid resource protocol");
          }
          if (this.providers.has(protocol)) {
            throw new Error(
              `Resource protocol "${protocol}" is already registered`,
            );
          }
          this.providers.set(protocol, provider);
          for (const [address, record] of this.records) {
            if (record.protocol !== protocol) {
              continue;
            }
            if (record.holders) {
              this.start(address, record);
            } else {
              this.publish(record, idleResourceSnapshot("loading"));
            }
          }
          const remove = () => {
            if (this.providers.get(protocol) !== provider) {
              return;
            }
            this.providers.delete(protocol);
            for (const record of this.records.values()) {
              if (record.protocol !== protocol) {
                continue;
              }
              this.stop(record);
              this.publish(record, idleResourceSnapshot("none"));
            }
          };
          lifecycle.signal.addEventListener("abort", remove, { once: true });
          if (lifecycle.signal.aborted) {
            remove();
          }
          return () => {
            lifecycle.signal.removeEventListener("abort", remove);
            remove();
          };
        }),
    };
  }

  readonly source = <Value = unknown>(
    address: string,
  ): ResourceSource<Value> =>
    this.record(address).source as ResourceSource<Value>;

  readonly pin = (address: string, signal: AbortSignal): (() => void) => {
    if (signal.aborted) {
      return () => {};
    }
    const record = this.record(address);
    this.hold(address, record);
    let held = true;
    const release = () => {
      if (!held) {
        return;
      }
      held = false;
      signal.removeEventListener("abort", release);
      this.release(record);
    };
    signal.addEventListener("abort", release, { once: true });
    return release;
  };

  private record(address: string): ResourceRecordState {
    const existing = this.records.get(address);
    if (existing) {
      return existing;
    }
    const protocol = protocolOfAddress(address);
    const record: ResourceRecordState = {
      protocol,
      holders: 0,
      listeners: new Set(),
      snapshot: idleResourceSnapshot(
        protocol && this.providers.has(protocol) ? "loading" : "none",
      ),
      source: {
        getSnapshot: () => record.snapshot,
        subscribe: (listener) => {
          record.listeners.add(listener);
          this.hold(address, record);
          let held = true;
          return () => {
            if (!held) {
              return;
            }
            held = false;
            record.listeners.delete(listener);
            this.release(record);
          };
        },
      },
    };
    this.records.set(address, record);
    return record;
  }

  private hold(address: string, record: ResourceRecordState): void {
    if (++record.holders === 1) {
      this.start(address, record);
    }
  }

  private release(record: ResourceRecordState): void {
    if (--record.holders > 0) {
      return;
    }
    this.stop(record);
    this.publish(
      record,
      idleResourceSnapshot(
        record.protocol && this.providers.has(record.protocol)
          ? "loading"
          : "none",
      ),
    );
  }

  private stop(record: ResourceRecordState): void {
    record.controller?.abort();
    record.controller = undefined;
  }

  private publish(
    record: ResourceRecordState,
    snapshot: ResourceSnapshot<unknown>,
  ): void {
    record.snapshot = snapshot;
    for (const listener of [...record.listeners]) {
      listener();
    }
  }

  private start(address: string, record: ResourceRecordState): void {
    const provider = record.protocol && this.providers.get(record.protocol);
    if (!provider) {
      return;
    }
    const controller = new AbortController();
    record.controller = controller;
    this.publish(record, idleResourceSnapshot("loading"));
    void this.consume(address, record, provider, controller.signal);
  }

  private async consume(
    address: string,
    record: ResourceRecordState,
    provider: ResourceProvider,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      for await (const frame of provider.open(address, { signal })) {
        if (signal.aborted) {
          break;
        }
        this.publish(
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
      if (!signal.aborted) {
        this.publish(record, {
          status: "failed",
          value: record.snapshot.value,
          failure: error,
        });
      }
    }
  }
}

export interface CapsuleExtensionEntry<Body> {
  readonly definition: CapsuleExtensionDefinition;
  readonly Body: Body;
  readonly registrationId: number;
}

interface CapsuleRegistration<Body> extends CapsuleExtensionEntry<Body> {
  readonly matchers: readonly {
    readonly length: number;
    readonly test: (address: string) => boolean;
  }[];
}

const PRIORITY_RANKS = { extension: 3, builtin: 2, fallback: 1 } as const;

function globToRegExp(pattern: string): RegExp {
  let source = "^";
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === "*" && pattern[index + 1] === "*") {
      source += ".*";
      index += 2;
      continue;
    }
    if (char === "*") {
      source += "[^/]*";
      index += 1;
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      index += 1;
      continue;
    }
    source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    index += 1;
  }
  source += "$";
  return new RegExp(source, "i");
}

function compileCapsulePattern(pattern: string): (address: string) => boolean {
  const whole = pattern.includes(":");
  const matcher = globToRegExp(pattern);
  return (address: string) => {
    if (whole) {
      return matcher.test(address);
    }
    try {
      return matcher.test(new URL(address).pathname);
    } catch {
      return false;
    }
  };
}

function acceptsCapsuleAddress(
  definition: CapsuleExtensionDefinition,
  address: string,
): boolean {
  try {
    return definition.canOpen?.(address) !== false;
  } catch {
    return false;
  }
}

export class CapsuleExtensionRegistry<Body> {
  private readonly registrations = new Map<string, CapsuleRegistration<Body>>();
  private cached: readonly CapsuleRegistration<Body>[] = [];
  private order = 0;

  entries(): readonly CapsuleExtensionEntry<Body>[] {
    return this.cached;
  }

  get(id: string): CapsuleExtensionEntry<Body> | undefined {
    return this.cached.find((entry) => entry.definition.id === id);
  }

  accepts(entry: CapsuleExtensionEntry<Body>, address: string): boolean {
    return (
      this.get(entry.definition.id) === entry &&
      acceptsCapsuleAddress(entry.definition, address)
    );
  }

  title(entry: CapsuleExtensionEntry<Body>, address: string): string {
    try {
      return entry.definition.title(address);
    } catch {
      return entry.definition.id;
    }
  }

  register(definition: CapsuleExtensionDefinition, Body: Body): () => void {
    const registration: CapsuleRegistration<Body> = {
      definition,
      Body,
      registrationId: this.order++,
      matchers: (definition.patterns ?? []).map((pattern) => ({
        length: pattern.length,
        test: compileCapsulePattern(pattern),
      })),
    };
    this.registrations.set(definition.id, registration);
    this.rebuild();
    return () => {
      if (this.registrations.get(definition.id) !== registration) {
        return;
      }
      this.registrations.delete(definition.id);
      this.rebuild();
    };
  }

  resolve(
    address: string,
    kind?: string,
  ): CapsuleExtensionEntry<Body> | undefined {
    if (kind !== undefined) {
      const entry = this.cached.find(
        (candidate) => candidate.definition.kind === kind,
      );
      return entry && this.accepts(entry, address) ? entry : undefined;
    }
    const candidates = this.cached.flatMap((entry) => {
      const matches = entry.matchers.filter((matcher) => matcher.test(address));
      if (matches.length === 0 || !acceptsCapsuleAddress(entry.definition, address)) {
        return [];
      }
      return [
        {
          registration: entry,
          length: Math.max(...matches.map((matcher) => matcher.length)),
        },
      ];
    });
    candidates.sort(
      (left, right) =>
        PRIORITY_RANKS[right.registration.definition.priority ?? "extension"] -
          PRIORITY_RANKS[left.registration.definition.priority ?? "extension"] ||
        right.length - left.length ||
        left.registration.registrationId - right.registration.registrationId,
    );
    return candidates[0]?.registration;
  }

  private rebuild(): void {
    const kinds = new Map<string, CapsuleRegistration<Body>>();
    for (const entry of this.registrations.values()) {
      const current = kinds.get(entry.definition.kind);
      if (
        !current ||
        PRIORITY_RANKS[entry.definition.priority ?? "extension"] >
          PRIORITY_RANKS[current.definition.priority ?? "extension"]
      ) {
        kinds.set(entry.definition.kind, entry);
      }
    }
    this.cached = [...kinds.values()].sort(
      (left, right) => left.registrationId - right.registrationId,
    );
  }
}

export interface TestTeamPluginShare {
  readonly id: string;
  readonly team_id: string;
  readonly display_name: string;
  readonly owner_user_id: string;
  readonly owner_username: string;
  readonly device_name?: string;
  readonly device_online?: boolean;
  readonly effective_role: string;
  readonly is_owner: boolean;
}

export function personalScopeId(installationId: string): string {
  return `personal:${installationId}`;
}

export function sharedScopeId(shareId: string): string {
  return `share:${shareId}`;
}

export function normalizeClientModuleRole(role: string): ClientModuleRole {
  if (role === "manager" || role === "operator" || role === "viewer") {
    return role;
  }
  return "viewer";
}

export function buildSharedAccessSnapshot(
  share: TestTeamPluginShare,
  teamName?: string,
): ClientModuleAccessSnapshot {
  const role = normalizeClientModuleRole(share.effective_role);
  return {
    mode: "shared",
    role,
    isOwner: share.is_owner,
    canOperate: role === "operator" || role === "manager",
    canManage: role === "manager",
    teamId: share.team_id,
    ...(teamName ? { teamName } : {}),
    shareId: share.id,
    shareName: share.display_name,
    ownerUserId: share.owner_user_id,
    ownerName: share.owner_username,
    ...(share.device_name ? { deviceName: share.device_name } : {}),
    deviceOnline: share.device_online,
  };
}

function accessSnapshotsEqual(
  left: ClientModuleAccessSnapshot,
  right: ClientModuleAccessSnapshot,
): boolean {
  return (
    left.mode === right.mode &&
    left.role === right.role &&
    left.isOwner === right.isOwner &&
    left.canOperate === right.canOperate &&
    left.canManage === right.canManage &&
    left.teamId === right.teamId &&
    left.teamName === right.teamName &&
    left.shareId === right.shareId &&
    left.shareName === right.shareName &&
    left.ownerUserId === right.ownerUserId &&
    left.ownerName === right.ownerName &&
    left.deviceName === right.deviceName &&
    left.deviceOnline === right.deviceOnline
  );
}

export class ClientModuleAccessStore {
  private snapshot: ClientModuleAccessSnapshot;
  private readonly listeners = new Set<() => void>();
  readonly context: ClientModuleAccessContext;

  constructor(initial: ClientModuleAccessSnapshot) {
    this.snapshot = initial;
    const store = this;
    this.context = {
      get mode() {
        return store.snapshot.mode;
      },
      get role() {
        return store.snapshot.role;
      },
      get isOwner() {
        return store.snapshot.isOwner;
      },
      get canOperate() {
        return store.snapshot.canOperate;
      },
      get canManage() {
        return store.snapshot.canManage;
      },
      get teamId() {
        return store.snapshot.teamId;
      },
      get teamName() {
        return store.snapshot.teamName;
      },
      get shareId() {
        return store.snapshot.shareId;
      },
      get shareName() {
        return store.snapshot.shareName;
      },
      get ownerUserId() {
        return store.snapshot.ownerUserId;
      },
      get ownerName() {
        return store.snapshot.ownerName;
      },
      get deviceName() {
        return store.snapshot.deviceName;
      },
      get deviceOnline() {
        return store.snapshot.deviceOnline;
      },
      subscribe: (listener) => this.subscribe(listener),
      getSnapshot: () => this.getSnapshot(),
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ClientModuleAccessSnapshot => this.snapshot;

  update(next: ClientModuleAccessSnapshot): void {
    if (accessSnapshotsEqual(this.snapshot, next)) {
      return;
    }
    this.snapshot = next;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

const PERSONAL_ACCESS_SNAPSHOT: ClientModuleAccessSnapshot = Object.freeze({
  mode: "personal",
  role: "manager",
  isOwner: true,
  canOperate: true,
  canManage: true,
});

export function createPersonalClientModuleAccess(): ClientModuleAccessContext {
  return new ClientModuleAccessStore(PERSONAL_ACCESS_SNAPSHOT).context;
}

export function createSharedClientModuleAccess(
  share: TestTeamPluginShare,
  teamName?: string,
): ClientModuleAccessStore {
  return new ClientModuleAccessStore(
    buildSharedAccessSnapshot(share, teamName),
  );
}

export function createTestPreferences(): ClientModulePreferences {
  const values = new Map<string, unknown>();
  const listeners = new Map<string, Set<() => void>>();
  return {
    get<Value = unknown>(key: string): Value | undefined {
      return values.get(key) as Value | undefined;
    },
    set(key: string, value: unknown): void {
      if (value === undefined) {
        values.delete(key);
      } else {
        values.set(key, value);
      }
      const keyListeners = listeners.get(key);
      if (!keyListeners) {
        return;
      }
      for (const listener of [...keyListeners]) {
        listener();
      }
    },
    subscribe(key: string, listener: () => void): () => void {
      let keyListeners = listeners.get(key);
      if (!keyListeners) {
        keyListeners = new Set();
        listeners.set(key, keyListeners);
      }
      keyListeners.add(listener);
      return () => {
        keyListeners.delete(listener);
      };
    },
  };
}

export type OpenSDLOperationHandler = (
  operation: string,
  args: Record<string, unknown>,
  options?: { signal?: AbortSignal },
) => Promise<unknown> | unknown;

export function createTestToolAdapter(handler: OpenSDLOperationHandler): {
  readonly tools: ClientModuleContext<unknown>["tools"];
  readonly media: ClientModuleContext<unknown>["media"];
} {
  const invokeTool = async (
    input: ClientModuleToolCall,
    options?: { signal?: AbortSignal },
  ): Promise<ClientModuleToolResult> => {
    const result = await handler(input.toolName, input.arguments, options);
    return encodeOpenSDLToolResult(result, input.toolName);
  };
  return {
    tools: {
      call: invokeTool,
      callAction: invokeTool,
    },
    media: {
      async offer(
        input: ClientModuleMediaOfferRequest,
        options?: { signal?: AbortSignal },
      ): Promise<ClientModuleMediaOfferResult> {
        const result = await handler(
          "camera.offer",
          { source_id: input.sourceId, sdp: input.sdp },
          options,
        );
        if (isRecord(result) && typeof result.sdp === "string") {
          return { sdp: result.sdp };
        }
        if (isRecord(result) && typeof result.answer_sdp === "string") {
          return { sdp: result.answer_sdp };
        }
        return { sdp: "" };
      },
    },
  };
}

export interface TestClientModuleHarness {
  readonly owner: PluginLifecycle;
  readonly capsules: CapsuleExtensionRegistry<
    ComponentType<CapsuleExtensionProps>
  >;
  readonly registeredTabs: Map<string, ComponentType<CapsuleExtensionProps>>;
  readonly registeredSettings: ComponentType[];
  readonly context: ClientModuleContext<
    ComponentType<CapsuleExtensionProps>,
    ComponentType
  >;
}

export function createTestClientModuleHarness({
  installationId,
  identity = installationId,
  scopeId = personalScopeId(installationId),
  access = createPersonalClientModuleAccess(),
  fileMediaType = "text/css",
  registerInCapsules = false,
  handler,
  tools,
  media,
  preferences = createTestPreferences(),
  users,
}: {
  readonly installationId: string;
  readonly identity?: string;
  readonly scopeId?: string;
  readonly access?: ClientModuleAccessContext;
  readonly fileMediaType?: string;
  readonly registerInCapsules?: boolean;
  readonly handler?: OpenSDLOperationHandler;
  readonly tools?: ClientModuleContext<unknown>["tools"];
  readonly media?: ClientModuleContext<unknown>["media"];
  readonly preferences?: ClientModulePreferences;
  readonly users?: {
    lookup(
      userIds: string[],
      options?: { signal?: AbortSignal },
    ): Promise<Record<string, ClientModuleUserProfile>>;
  };
}): TestClientModuleHarness {
  const owner = new PluginLifecycle();
  const resources = new ResourceRegistry();
  const capsules = new CapsuleExtensionRegistry<
    ComponentType<CapsuleExtensionProps>
  >();
  const registeredTabs = new Map<
    string,
    ComponentType<CapsuleExtensionProps>
  >();
  const registeredSettings: ComponentType[] = [];
  const adapter = handler ? createTestToolAdapter(handler) : undefined;

  const context: ClientModuleContext<
    ComponentType<CapsuleExtensionProps>,
    ComponentType
  > = {
    identity,
    scopeId,
    access,
    installationId,
    environment: {
      backendUrl: "https://liyanlabs.local",
      hubOrigin: "https://hub.liyanlabs.com",
    },
    signal: owner.signal,
    effect: owner.effect,
    resources: resources.scope(owner),
    sidebarRightTabs: {
      register: (definition: CapsuleExtensionDefinition, Body) => {
        registeredTabs.set(definition.id, Body);
        const unregister = registerInCapsules
          ? capsules.register(definition, Body)
          : () => {};
        return async () => {
          unregister();
        };
      },
    },
    settings: {
      register: (Body) => {
        registeredSettings.push(Body);
        return async () => {};
      },
    },
    files: {
      read: async () => ({
        bytes: new Uint8Array(),
        mediaType: fileMediaType,
      }),
    },
    tools: tools ??
      adapter?.tools ?? {
        call: async () => ({ content: [], isError: false }),
        callAction: async () => ({ content: [], isError: false }),
      },
    connections: {
      list: async () => [],
    },
    media: media ??
      adapter?.media ?? {
        offer: async () => ({ sdp: "" }),
      },
    preferences,
    users: users ?? {
      lookup: async () => ({}),
    },
  };

  return { owner, capsules, registeredTabs, registeredSettings, context };
}
