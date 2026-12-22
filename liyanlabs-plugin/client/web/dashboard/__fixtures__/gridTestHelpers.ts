import { act } from "react";

export interface MockResizeObserverController {
  emitWidth(width: number): Promise<void>;
  restore(): void;
}

interface ObserverRecord {
  readonly callback: ResizeObserverCallback;
  readonly targets: Set<Element>;
  observer?: ResizeObserver;
}

export function installMockResizeObserver(): MockResizeObserverController {
  const originalResizeObserver = globalThis.ResizeObserver;
  const records = new Set<ObserverRecord>();
  let restored = false;

  class MockResizeObserver implements ResizeObserver {
    private readonly record: ObserverRecord;

    constructor(callback: ResizeObserverCallback) {
      this.record = { callback, targets: new Set<Element>(), observer: this };
      records.add(this.record);
    }

    observe(target: Element) {
      this.record.targets.add(target);
    }

    unobserve(target: Element) {
      this.record.targets.delete(target);
    }

    disconnect() {
      this.record.targets.clear();
      records.delete(this.record);
    }
  }

  globalThis.ResizeObserver = MockResizeObserver;

  return {
    async emitWidth(width: number) {
      await act(async () => {
        for (const record of [...records]) {
          if (record.targets.size === 0 || !record.observer) continue;
          const entries = [...record.targets].map(
            (target) =>
              ({
                target,
                contentRect: { width } as DOMRectReadOnly,
              }) as ResizeObserverEntry,
          );
          record.callback(entries, record.observer);
        }
      });
    },
    restore() {
      if (restored) return;
      restored = true;
      records.clear();
      globalThis.ResizeObserver = originalResizeObserver;
    },
  };
}

export interface MockAnimationFramesController {
  readonly pendingCount: number;
  flush(timestamp?: number): boolean;
  flushAll(timestamp?: number): number;
  restore(): void;
}

export function installMockAnimationFrames(options?: {
  immediate?: boolean;
}): MockAnimationFramesController {
  const immediate = options?.immediate ?? false;
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;
  const pendingFrames = new Map<number, FrameRequestCallback>();
  let nextFrameId = 1;
  let restored = false;

  window.requestAnimationFrame = (callback) => {
    const frameId = nextFrameId++;
    if (immediate) {
      callback(0);
      return frameId;
    }
    pendingFrames.set(frameId, callback);
    return frameId;
  };

  window.cancelAnimationFrame = (frameId) => {
    pendingFrames.delete(frameId);
  };

  return {
    get pendingCount() {
      return pendingFrames.size;
    },
    flush(timestamp = 0) {
      const nextEntry = pendingFrames.entries().next();
      if (nextEntry.done) return false;
      const [frameId, callback] = nextEntry.value;
      pendingFrames.delete(frameId);
      callback(timestamp);
      return true;
    },
    flushAll(timestamp = 0) {
      const queued = [...pendingFrames.entries()];
      pendingFrames.clear();
      for (const [, callback] of queued) {
        callback(timestamp);
      }
      return queued.length;
    },
    restore() {
      if (restored) return;
      restored = true;
      pendingFrames.clear();
      window.requestAnimationFrame = originalRequestAnimationFrame;
      window.cancelAnimationFrame = originalCancelAnimationFrame;
    },
  };
}
