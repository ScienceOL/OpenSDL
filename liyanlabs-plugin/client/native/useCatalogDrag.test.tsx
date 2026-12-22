// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { GestureResponderEvent, View } from "react-native";
import { expect, it, vi } from "vitest";
import { useCatalogDrag } from "./useCatalogDrag";
import type { HubAssetVersion } from "../shared/types/hub";

it("tracks a held catalog item in viewport coordinates and commits only its released gesture", async () => {
  const root = createRoot(document.createElement("div"));
  let drag!: ReturnType<typeof useCatalogDrag>;
  function Harness() {
    drag = useCatalogDrag("runner", true, 2);
    return null;
  }
  const point = (pageX: number, pageY: number, fingers = 1) => {
    const touch = { pageX, pageY, identifier: "finger" };
    return {
      nativeEvent: {
        ...touch,
        touches: Array(fingers).fill(touch),
        changedTouches: [touch],
      },
    } as GestureResponderEvent;
  };
  const send = vi.fn(() => true),
    save = vi.fn();
  const asset = {
    manifest_digest: "m",
    preview: { url: "https://hub/p", digest: "p" },
  } as HubAssetVersion;
  try {
    await act(() => root.render(<Harness />));
    drag.send.current = send;
    drag.viewport.current = {
      measure: (callback) => callback(0, 0, 200, 400, 30, 70),
    } as View;
    await act(() => drag.measure());
    await act(() => drag.update(point(100, 200), "move"));
    expect(send).not.toHaveBeenCalled();
    await act(() => drag.begin(asset, point(80, 170), save));
    expect(drag.held).toBe(true);
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "start", drag: 1, x: 0.25, y: 0.25 }),
    );
    await act(() => drag.update(point(130, 390), "move"));
    expect(send).toHaveBeenLastCalledWith({
      phase: "move",
      drag: 1,
      x: 0.5,
      y: 0.8,
    });
    drag.finish(1, [0, 0, 0]);
    expect(save).not.toHaveBeenCalled();
    await act(() => drag.update(point(140, 390, 0), "end"));
    expect(drag.held).toBe(false);
    drag.finish(2, [9, 9, 9]);
    drag.finish(1, [1, 0, 2]);
    drag.finish(1, [2, 0, 3]);
    expect(save.mock.calls).toEqual([[[1, 0, 2]]]);
    await act(() => drag.begin(asset, point(80, 170), save));
    await act(() => drag.update(point(130, 390, 2), "move"));
    expect(drag.held).toBe(false);
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "cancel", drag: 2 }),
    );
    drag.finish(2, [1, 0, 0]);
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
