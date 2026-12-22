import { beforeEach, vi } from "vitest";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  value: true,
  writable: true,
});

class ResizeObserverMock implements ResizeObserver {
  constructor(_callback: ResizeObserverCallback) {}
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, "ResizeObserver", {
  value: ResizeObserverMock,
  writable: true,
  configurable: true,
});

if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
  class DOMMatrixReadOnlyMock {
    readonly m11: number;
    readonly m22: number;

    constructor(transform?: string | number[]) {
      if (Array.isArray(transform)) {
        const rawM11 = Number(transform[0]);
        const rawM22 =
          transform.length === 16 ? Number(transform[5]) : Number(transform[3]);
        this.m11 = Number.isFinite(rawM11) ? rawM11 : 1;
        this.m22 = Number.isFinite(rawM22) ? rawM22 : 1;
        return;
      }
      if (typeof transform === "string") {
        const matrixMatch = transform.match(/matrix\(([^)]+)\)/);
        if (matrixMatch) {
          const values = matrixMatch[1]
            .split(",")
            .map((part) => Number(part.trim()));
          this.m11 = Number.isFinite(values[0]) ? values[0] : 1;
          this.m22 = Number.isFinite(values[3]) ? values[3] : 1;
          return;
        }
        const scaleMatch = transform.match(/scale\(([^)]+)\)/);
        if (scaleMatch) {
          const values = scaleMatch[1]
            .split(",")
            .map((part) => Number(part.trim()));
          const scaleX = Number.isFinite(values[0]) ? values[0] : 1;
          const scaleY =
            values.length > 1 && Number.isFinite(values[1])
              ? values[1]
              : scaleX;
          this.m11 = scaleX;
          this.m22 = scaleY;
          return;
        }
      }
      this.m11 = 1;
      this.m22 = 1;
    }
  }

  Object.defineProperty(globalThis, "DOMMatrixReadOnly", {
    value: DOMMatrixReadOnlyMock,
    writable: true,
    configurable: true,
  });
}

if (
  typeof globalThis.PointerEvent === "undefined" &&
  typeof globalThis.MouseEvent !== "undefined"
) {
  class PointerEventPolyfill extends globalThis.MouseEvent {
    readonly pointerId: number;
    readonly width: number;
    readonly height: number;
    readonly pressure: number;
    readonly tangentialPressure: number;
    readonly tiltX: number;
    readonly tiltY: number;
    readonly twist: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;

    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.width = params.width ?? 1;
      this.height = params.height ?? 1;
      this.pressure = params.pressure ?? 0;
      this.tangentialPressure = params.tangentialPressure ?? 0;
      this.tiltX = params.tiltX ?? 0;
      this.tiltY = params.tiltY ?? 0;
      this.twist = params.twist ?? 0;
      this.pointerType = params.pointerType ?? "mouse";
      this.isPrimary = params.isPrimary ?? true;
    }
  }

  Object.defineProperty(globalThis, "PointerEvent", {
    value: PointerEventPolyfill,
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  if (typeof localStorage !== "undefined") {
    localStorage.clear();
  }
  vi.clearAllMocks();
});
