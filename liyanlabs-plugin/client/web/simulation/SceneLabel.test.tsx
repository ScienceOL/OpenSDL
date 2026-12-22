import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Canvas, type RootState } from "@react-three/fiber";
import type { WebGLRenderer } from "three";
import { expect, it, vi } from "vitest";
import { SceneLabel, SceneOverlay } from "./SceneLabel";

it("renders selectable labels through the real R3F reconciler without sending DOM nodes to Three", async () => {
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 400,
      right: 600,
      width: 600,
      height: 400,
      toJSON: () => ({}),
    });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: () => void) {}
      observe() {
        queueMicrotask(() => this.callback());
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const width = vi
    .spyOn(HTMLElement.prototype, "offsetWidth", "get")
    .mockReturnValue(600);
  const height = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockReturnValue(400);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const selected = vi.fn();
  let state: RootState | undefined;
  // Only GPU work is stubbed: Canvas, its reconciler, context bridge and scene labels are real.
  const gl = {
    render: () => {},
    setSize: () => {},
    setPixelRatio: () => {},
    renderLists: { dispose: () => {} },
    forceContextLoss: () => {},
    xr: { addEventListener: () => {}, removeEventListener: () => {} },
  } as unknown as WebGLRenderer;
  try {
    await act(async () =>
      root.render(
        <SceneOverlay>
          <Canvas
            resize={{ debounce: 0 }}
            frameloop="never"
            gl={gl}
            onCreated={(value) => {
              state = value;
            }}
          >
            <SceneLabel>
              <button onClick={selected}>Rotor</button>
            </SceneLabel>
          </Canvas>
        </SceneOverlay>,
      ),
    );
    expect(state).toBeDefined();
    await act(async () => state!.advance(1));
    const label = container.querySelector("button");
    expect(label?.textContent).toBe("Rotor");
    expect(label?.closest("[aria-live]")).toBeTruthy();
    await act(async () => label?.click());
    expect(selected).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
    expect(container.querySelector("button")).toBeNull();
  } finally {
    width.mockRestore();
    height.mockRestore();
    rect.mockRestore();
    vi.unstubAllGlobals();
    container.remove();
  }
});
