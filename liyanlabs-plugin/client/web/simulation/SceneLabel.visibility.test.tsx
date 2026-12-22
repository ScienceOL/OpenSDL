import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { SceneLabel, SceneOverlay } from "./SceneLabel";
it("keeps device notices in the live status region without camera transforms", async () => {
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <SceneOverlay>
          <SceneLabel>Channel unknown</SceneLabel>
        </SceneOverlay>,
      ),
    );
    const notice = container.querySelector("[aria-live]");
    expect(notice?.textContent).toBe("Channel unknown");
    expect(notice?.querySelector("[style*=transform]")).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
