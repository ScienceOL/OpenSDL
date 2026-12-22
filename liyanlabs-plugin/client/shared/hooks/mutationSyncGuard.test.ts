import { describe, expect, it } from "vitest";
import { createMutationSyncGuard } from "./mutationSyncGuard";

describe("createMutationSyncGuard", () => {
  it("removes idle key entries across mutations, guarded reads, and aborted waits without ABA hazards", async () => {
    const guard = createMutationSyncGuard();
    expect("bump" in guard).toBe(false);
    expect(guard.trackedKeyCount()).toBe(0);

    const initialGen = guard.read("inst-a");
    const mutationGen = guard.begin("inst-a");
    expect(guard.trackedKeyCount()).toBe(1);
    expect(guard.bumpIfCurrent("inst-a", mutationGen)).toBe(true);
    const endResult = guard.end("inst-a");
    expect(endResult).toEqual({ idle: true, needsReconcile: false });
    expect(guard.trackedKeyCount()).toBe(0);

    expect(guard.isStale("inst-a", initialGen)).toBe(true);
    expect(guard.isStale("inst-a", mutationGen)).toBe(true);

    for (let index = 0; index < 25; index += 1) {
      const key = `ephemeral-${index}`;
      const token = guard.begin(key);
      expect(guard.bumpIfCurrent(key, token)).toBe(true);
      guard.end(key);
    }
    expect(guard.trackedKeyCount()).toBe(0);

    const abortController = new AbortController();
    const busyKey = "inst-abort";
    const busyToken = guard.begin(busyKey);
    const waitPromise = guard.waitForIdle([busyKey], abortController.signal);
    abortController.abort();
    await expect(waitPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(guard.bumpIfCurrent(busyKey, busyToken)).toBe(true);
    guard.end(busyKey);
    expect(guard.trackedKeyCount()).toBe(0);
  });

  it("pins active readers via beginRead/endRead so unrelated key mutations do not trigger false staleness", async () => {
    const guard = createMutationSyncGuard();
    let resolveFetch!: (value: string) => void;

    const queryPromise = guard.runGuardedQuery({
      keys: ["key-a"],
      readCached: () => "cached-a",
      fetchValue: () =>
        new Promise<string>((resolve) => {
          resolveFetch = resolve;
        }),
    });
    expect(guard.trackedKeyCount()).toBe(1);

    const otherGen = guard.begin("key-b");
    expect(guard.trackedKeyCount()).toBe(2);
    expect(guard.bumpIfCurrent("key-b", otherGen)).toBe(true);
    guard.end("key-b");
    expect(guard.trackedKeyCount()).toBe(1);

    resolveFetch("fresh-a");
    expect(await queryPromise).toBe("fresh-a");
    expect(guard.trackedKeyCount()).toBe(0);
  });

  it("skips post-commit reconciliation when a dropped warm poll is superseded by a clean commit, but reconciles when the mutation fails or explicitly requests it", async () => {
    const guard = createMutationSyncGuard();
    const key = "inst-warm";

    const cleanGen = guard.begin(key);
    let resolveWarmPoll!: (value: string) => void;
    const cleanPollPromise = guard.runGuardedQuery({
      keys: [key],
      readCached: () => "cached",
      fetchValue: () =>
        new Promise<string>((resolve) => {
          resolveWarmPoll = resolve;
        }),
    });
    resolveWarmPoll("stale-during-clean");
    expect(await cleanPollPromise).toBe("cached");
    expect(guard.bumpIfCurrent(key, cleanGen)).toBe(true);
    expect(guard.end(key)).toEqual({ idle: true, needsReconcile: false });
    expect(guard.trackedKeyCount()).toBe(0);

    guard.begin(key);
    let resolveFailedPoll!: (value: string) => void;
    const failedPollPromise = guard.runGuardedQuery({
      keys: [key],
      readCached: () => "cached",
      fetchValue: () =>
        new Promise<string>((resolve) => {
          resolveFailedPoll = resolve;
        }),
    });
    resolveFailedPoll("fresh-dropped-before-failure");
    expect(await failedPollPromise).toBe("cached");
    expect(guard.end(key)).toEqual({ idle: true, needsReconcile: true });
    expect(guard.trackedKeyCount()).toBe(0);

    const explicitGen = guard.begin(key);
    guard.markNeedsReconcile(key);
    expect(guard.bumpIfCurrent(key, explicitGen)).toBe(true);
    expect(guard.end(key)).toEqual({ idle: true, needsReconcile: true });
    expect(guard.trackedKeyCount()).toBe(0);
  });
});
