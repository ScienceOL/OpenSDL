import { useState, useSyncExternalStore } from "react";
import { useSurfaceVisible } from "../shared/core/viewActive";

interface ElementRecord {
  intersecting: boolean;
  width: number;
  height: number;
  visible: boolean;
  readonly listeners: Set<() => void>;
}

const observedElements = new Map<Element, ElementRecord>();
let sharedIntersectionObserver: IntersectionObserver | null = null;
let sharedResizeObserver: ResizeObserver | null = null;

const alwaysFalse = () => false;
const subscribeNever = () => () => {};

function syncRecordVisibility(record: ElementRecord): void {
  const nextVisible =
    record.intersecting && record.width > 0 && record.height > 0;
  if (record.visible === nextVisible) return;
  record.visible = nextVisible;
  for (const listener of [...record.listeners]) {
    listener();
  }
}

function handleIntersectionEntries(
  entries: readonly IntersectionObserverEntry[],
): void {
  const touched = new Set<ElementRecord>();
  for (const entry of entries) {
    const record = observedElements.get(entry.target);
    if (!record) continue;
    record.intersecting = entry.isIntersecting;
    record.width = entry.boundingClientRect.width;
    record.height = entry.boundingClientRect.height;
    touched.add(record);
  }
  for (const record of touched) {
    syncRecordVisibility(record);
  }
}

function readResizeEntrySize(entry: ResizeObserverEntry): {
  readonly width: number;
  readonly height: number;
} {
  const borderBox = Array.isArray(entry.borderBoxSize)
    ? entry.borderBoxSize[0]
    : entry.borderBoxSize;
  if (
    borderBox &&
    typeof borderBox.inlineSize === "number" &&
    typeof borderBox.blockSize === "number"
  ) {
    return {
      width: borderBox.inlineSize,
      height: borderBox.blockSize,
    };
  }
  return {
    width: entry.contentRect.width,
    height: entry.contentRect.height,
  };
}

function handleResizeEntries(entries: readonly ResizeObserverEntry[]): void {
  const touched = new Set<ElementRecord>();
  for (const entry of entries) {
    const record = observedElements.get(entry.target);
    if (!record) continue;
    const size = readResizeEntrySize(entry);
    record.width = size.width;
    record.height = size.height;
    touched.add(record);
  }
  for (const record of touched) {
    syncRecordVisibility(record);
  }
}

function ensureObservers(): void {
  if (sharedIntersectionObserver === null) {
    sharedIntersectionObserver = new IntersectionObserver(
      handleIntersectionEntries,
    );
  }
  if (sharedResizeObserver === null && typeof ResizeObserver !== "undefined") {
    sharedResizeObserver = new ResizeObserver(handleResizeEntries);
  }
}

function teardownObserversIfIdle(): void {
  if (observedElements.size > 0) return;
  if (sharedIntersectionObserver !== null) {
    sharedIntersectionObserver.disconnect();
    sharedIntersectionObserver = null;
  }
  if (sharedResizeObserver !== null) {
    sharedResizeObserver.disconnect();
    sharedResizeObserver = null;
  }
}

function subscribeElementVisibility(
  element: Element,
  listener: () => void,
): () => void {
  let record = observedElements.get(element);
  if (!record) {
    ensureObservers();
    record = {
      intersecting: false,
      width: 0,
      height: 0,
      visible: false,
      listeners: new Set([listener]),
    };
    observedElements.set(element, record);
    sharedIntersectionObserver?.observe(element);
    sharedResizeObserver?.observe(element);
  } else {
    record.listeners.add(listener);
  }
  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    const current = observedElements.get(element);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      observedElements.delete(element);
      sharedIntersectionObserver?.unobserve(element);
      sharedResizeObserver?.unobserve(element);
      teardownObserversIfIdle();
    }
  };
}

function getElementVisibleSnapshot(element: Element): boolean {
  return observedElements.get(element)?.visible ?? false;
}

interface ViewportBinding {
  setElement(nextElement: Element | null): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): boolean;
}

function createViewportBinding(): ViewportBinding {
  let element: Element | null = null;
  let listener: (() => void) | null = null;
  let unsubscribe: (() => void) | null = null;

  const getSnapshot = (): boolean => {
    if (element === null) return false;
    if (typeof IntersectionObserver === "undefined") return true;
    return getElementVisibleSnapshot(element);
  };

  const detach = () => {
    if (unsubscribe !== null) {
      unsubscribe();
      unsubscribe = null;
    }
  };

  const attach = (onNotify: () => void) => {
    if (element === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    unsubscribe = subscribeElementVisibility(element, onNotify);
  };

  return {
    setElement(nextElement) {
      if (element === nextElement) return;
      const previousVisible = listener !== null ? getSnapshot() : false;
      detach();
      element = nextElement;
      if (listener === null) return;
      const currentListener = listener;
      let notified = false;
      attach(() => {
        notified = true;
        currentListener();
      });
      if (!notified && getSnapshot() !== previousVisible) {
        currentListener();
      }
    },
    subscribe(nextListener) {
      listener = nextListener;
      detach();
      attach(nextListener);
      return () => {
        if (listener === nextListener) {
          listener = null;
        }
        detach();
      };
    },
    getSnapshot,
  };
}

export function useViewportVisibility<TElement extends Element = Element>(): {
  ref: (node: TElement | null) => void;
  visible: boolean;
} {
  const surfaceVisible = useSurfaceVisible();
  const [binding] = useState(createViewportBinding);
  const visible = useSyncExternalStore(
    surfaceVisible ? binding.subscribe : subscribeNever,
    surfaceVisible ? binding.getSnapshot : alwaysFalse,
    alwaysFalse,
  );

  return {
    ref: binding.setElement,
    visible,
  };
}
