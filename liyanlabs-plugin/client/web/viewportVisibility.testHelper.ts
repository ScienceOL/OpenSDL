interface MockIntersectionRecord {
  readonly observer: IntersectionObserver;
  readonly target: Element;
  readonly callback: IntersectionObserverCallback;
}

interface MockResizeRecord {
  readonly observer: ResizeObserver;
  readonly target: Element;
  readonly callback: ResizeObserverCallback;
}

function createRect(width: number, height: number): DOMRectReadOnly {
  return {
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  };
}

export function installMockIntersectionObserver() {
  const previous = globalThis.IntersectionObserver;
  const records: MockIntersectionRecord[] = [];
  let createdCount = 0;

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = "0px";
    readonly thresholds = [0];
    private readonly callback: IntersectionObserverCallback;

    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
      createdCount += 1;
    }

    observe(target: Element) {
      records.push({ observer: this, target, callback: this.callback });
    }

    unobserve(target: Element) {
      const index = records.findIndex(
        (record) => record.observer === this && record.target === target,
      );
      if (index >= 0) records.splice(index, 1);
    }

    disconnect() {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        if (records[index].observer === this) {
          records.splice(index, 1);
        }
      }
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  globalThis.IntersectionObserver = MockIntersectionObserver;
  return {
    get observerCount() {
      return createdCount;
    },
    get activeTargetCount() {
      return records.length;
    },
    isObserving(target: Element) {
      return records.some((record) => record.target === target);
    },
    emit(
      isIntersecting: boolean,
      width: number,
      height: number,
      target?: Element,
    ) {
      for (const record of [...records]) {
        if (target && record.target !== target) continue;
        const rect = createRect(width, height);
        const entry: IntersectionObserverEntry = {
          target: record.target,
          isIntersecting,
          intersectionRatio: isIntersecting && width > 0 && height > 0 ? 1 : 0,
          boundingClientRect: rect,
          intersectionRect: isIntersecting ? rect : createRect(0, 0),
          rootBounds: null,
          time: 0,
        };
        record.callback([entry], record.observer);
      }
    },
    restore() {
      globalThis.IntersectionObserver = previous;
    },
  };
}

export function installMockResizeObserver() {
  const previous = globalThis.ResizeObserver;
  const records: MockResizeRecord[] = [];
  let createdCount = 0;

  class MockResizeObserver implements ResizeObserver {
    private readonly callback: ResizeObserverCallback;

    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      createdCount += 1;
    }

    observe(target: Element) {
      records.push({ observer: this, target, callback: this.callback });
    }

    unobserve(target: Element) {
      const index = records.findIndex(
        (record) => record.observer === this && record.target === target,
      );
      if (index >= 0) records.splice(index, 1);
    }

    disconnect() {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        if (records[index].observer === this) {
          records.splice(index, 1);
        }
      }
    }
  }

  globalThis.ResizeObserver = MockResizeObserver;
  return {
    get observerCount() {
      return createdCount;
    },
    get activeTargetCount() {
      return records.length;
    },
    isObserving(target: Element) {
      return records.some((record) => record.target === target);
    },
    emit(width: number, height: number, target?: Element) {
      for (const record of [...records]) {
        if (target && record.target !== target) continue;
        const boxSize: ResizeObserverSize = {
          inlineSize: width,
          blockSize: height,
        };
        const entry: ResizeObserverEntry = {
          target: record.target,
          borderBoxSize: [boxSize],
          contentBoxSize: [boxSize],
          devicePixelContentBoxSize: [boxSize],
          contentRect: createRect(width, height),
        };
        record.callback([entry], record.observer);
      }
    },
    restore() {
      globalThis.ResizeObserver = previous;
    },
  };
}
