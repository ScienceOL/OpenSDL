interface MutationSyncState {
  generation: number;
  inFlightMutations: number;
  activeReads: number;
  needsReconcile: boolean;
  droppedPollWhileInFlight: boolean;
  idleWaiters: Set<() => void>;
}

export interface MutationSyncEndResult {
  readonly idle: boolean;
  readonly needsReconcile: boolean;
}

export interface GuardedQueryOptions<TResult> {
  readonly keys: readonly string[];
  readonly signal?: AbortSignal;
  readonly readCached: () => TResult | undefined;
  readonly fetchValue: () => Promise<TResult>;
  readonly maxAttempts?: number;
}

export interface MutationSyncGuard {
  read(key: string): number;
  hasInFlight(key: string): boolean;
  trackedKeyCount(): number;
  begin(key: string): number;
  beginRead(key: string): number;
  endRead(key: string): void;
  bumpIfCurrent(key: string, expectedGeneration: number): boolean;
  markNeedsReconcile(key: string): void;
  end(key: string): MutationSyncEndResult;
  isStale(key: string, startGeneration: number): boolean;
  waitForIdle(keys: readonly string[], signal?: AbortSignal): Promise<void>;
  runGuardedQuery<TResult>(
    options: GuardedQueryOptions<TResult>,
  ): Promise<TResult>;
}

function createAbortError(): Error {
  const error = new Error("Operation aborted");
  error.name = "AbortError";
  return error;
}

export function createMutationSyncGuard(): MutationSyncGuard {
  const states = new Map<string, MutationSyncState>();
  let nextGeneration = 0;

  const getOrCreate = (key: string): MutationSyncState => {
    let state = states.get(key);
    if (!state) {
      state = {
        generation: nextGeneration,
        inFlightMutations: 0,
        activeReads: 0,
        needsReconcile: false,
        droppedPollWhileInFlight: false,
        idleWaiters: new Set(),
      };
      states.set(key, state);
    }
    return state;
  };

  const cleanupIfIdle = (key: string, state: MutationSyncState): void => {
    if (
      state.inFlightMutations === 0 &&
      state.activeReads === 0 &&
      state.idleWaiters.size === 0 &&
      states.get(key) === state
    ) {
      states.delete(key);
    }
  };

  const read = (key: string): number =>
    states.get(key)?.generation ?? nextGeneration;

  const hasInFlight = (key: string): boolean =>
    (states.get(key)?.inFlightMutations ?? 0) > 0;

  const trackedKeyCount = (): number => states.size;

  const begin = (key: string): number => {
    const state = getOrCreate(key);
    nextGeneration += 1;
    state.generation = nextGeneration;
    state.inFlightMutations += 1;
    return state.generation;
  };

  const beginRead = (key: string): number => {
    const state = getOrCreate(key);
    state.activeReads += 1;
    return state.generation;
  };

  const endRead = (key: string): void => {
    const state = states.get(key);
    if (!state) {
      return;
    }
    state.activeReads = Math.max(0, state.activeReads - 1);
    cleanupIfIdle(key, state);
  };

  const bumpIfCurrent = (key: string, expectedGeneration: number): boolean => {
    const state = states.get(key);
    if (!state || state.generation !== expectedGeneration) {
      if (state && state.inFlightMutations > 0) {
        state.needsReconcile = true;
      }
      return false;
    }
    nextGeneration += 1;
    state.generation = nextGeneration;
    state.droppedPollWhileInFlight = false;
    return true;
  };

  const markNeedsReconcile = (key: string): void => {
    const state = states.get(key);
    if (!state || state.inFlightMutations === 0) {
      return;
    }
    state.needsReconcile = true;
  };

  const markDroppedPoll = (key: string): void => {
    const state = states.get(key);
    if (!state || state.inFlightMutations === 0) {
      return;
    }
    state.droppedPollWhileInFlight = true;
  };

  const end = (key: string): MutationSyncEndResult => {
    const state = states.get(key);
    if (!state) {
      return { idle: true, needsReconcile: false };
    }
    state.inFlightMutations = Math.max(0, state.inFlightMutations - 1);
    const idle = state.inFlightMutations === 0;
    let needsReconcile = false;
    if (idle) {
      needsReconcile = state.needsReconcile || state.droppedPollWhileInFlight;
      state.needsReconcile = false;
      state.droppedPollWhileInFlight = false;
      if (state.idleWaiters.size > 0) {
        const waiters = Array.from(state.idleWaiters);
        state.idleWaiters.clear();
        for (const notify of waiters) {
          notify();
        }
      }
      cleanupIfIdle(key, state);
    }
    return { idle, needsReconcile };
  };

  const isStale = (key: string, startGeneration: number): boolean =>
    hasInFlight(key) || read(key) !== startGeneration;

  const waitForIdle = async (
    keys: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> => {
    while (true) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      const busyEntries: Array<[string, MutationSyncState]> = [];
      for (const key of keys) {
        const state = states.get(key);
        if (state && state.inFlightMutations > 0) {
          busyEntries.push([key, state]);
        }
      }
      if (busyEntries.length === 0) {
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          for (const [busyKey, state] of busyEntries) {
            state.idleWaiters.delete(onIdle);
            cleanupIfIdle(busyKey, state);
          }
          signal?.removeEventListener("abort", onAbort);
        };
        const onIdle = () => {
          cleanup();
          resolve();
        };
        const onAbort = () => {
          cleanup();
          reject(createAbortError());
        };
        for (const [, state] of busyEntries) {
          state.idleWaiters.add(onIdle);
        }
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  };

  const runGuardedQuery = async <TResult>({
    keys,
    signal,
    readCached,
    fetchValue,
    maxAttempts = 3,
  }: GuardedQueryOptions<TResult>): Promise<TResult> => {
    let lastValue!: TResult;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const startGenerations = keys.map((key) => beginRead(key));
      let value: TResult;
      let stale: boolean;
      try {
        value = await fetchValue();
        stale = keys.some((key, index) =>
          isStale(key, startGenerations[index]),
        );
      } finally {
        for (const key of keys) {
          endRead(key);
        }
      }
      lastValue = value;
      if (!stale) {
        return value;
      }
      const cached = readCached();
      if (cached !== undefined) {
        for (const key of keys) {
          markDroppedPoll(key);
        }
        return cached;
      }
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (attempt + 1 >= maxAttempts) {
        for (const key of keys) {
          markNeedsReconcile(key);
        }
        return value;
      }
      await waitForIdle(keys, signal);
      const cachedAfterIdle = readCached();
      if (cachedAfterIdle !== undefined) {
        return cachedAfterIdle;
      }
    }
    return lastValue;
  };

  return {
    read,
    hasInFlight,
    trackedKeyCount,
    begin,
    beginRead,
    endRead,
    bumpIfCurrent,
    markNeedsReconcile,
    end,
    isStale,
    waitForIdle,
    runGuardedQuery,
  };
}
