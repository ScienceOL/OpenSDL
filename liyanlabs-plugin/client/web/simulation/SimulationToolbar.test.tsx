import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ViewActiveProvider } from "../../shared/core/viewActive";
import { SimulationToolbar } from "./SimulationToolbar";
import { useSimulationShortcuts } from "./useSimulationShortcuts";
import type { RenderQuality, StudioPreset } from "./studio";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

let container: HTMLDivElement;
let root: Root;
let previousScrollIntoView: PropertyDescriptor | undefined;

beforeEach(() => {
  previousScrollIntoView = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollIntoView",
  );
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  container = document.createElement("div");
  container.className = "opensdl-plugin";
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  if (previousScrollIntoView) {
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollIntoView",
      previousScrollIntoView,
    );
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

async function openCombobox(trigger: HTMLElement) {
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
}

describe("SimulationToolbar unified dropdowns", () => {
  it("uses unified @liyanlabs/plugin-ui Select triggers and borderless popovers for studio preset and render quality", async () => {
    const onStudioPreset = vi.fn<(preset: StudioPreset) => void>();
    const onRenderQuality = vi.fn<(quality: RenderQuality) => void>();

    function Harness() {
      const [preset, setPreset] = useState<StudioPreset>("cycles");
      const [quality, setQuality] = useState<RenderQuality>("high");
      return (
        <SimulationToolbar
          view="overview"
          onView={vi.fn()}
          hasSelection={false}
          studioPreset={preset}
          onStudioPreset={(nextPreset) => {
            setPreset(nextPreset);
            onStudioPreset(nextPreset);
          }}
          renderQuality={quality}
          onRenderQuality={(nextQuality) => {
            setQuality(nextQuality);
            onRenderQuality(nextQuality);
          }}
          showGrid={true}
          onToggleGrid={vi.fn()}
          available={true}
          fetching={false}
          failed={false}
          onRefresh={vi.fn()}
        />
      );
    }

    await act(async () => root.render(<Harness />));

    expect(container.querySelector("select")).toBeNull();
    const presetTrigger = container.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label="capsule.simulation.studio.presetLabel"]',
    )!;
    const qualityTrigger = container.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label="capsule.simulation.studio.qualityLabel"]',
    )!;
    expect(presetTrigger).not.toBeNull();
    expect(qualityTrigger).not.toBeNull();
    expect(presetTrigger.dataset.slot).toBe("select-trigger");
    expect(presetTrigger.dataset.size).toBe("sm");
    expect(presetTrigger.textContent).toContain(
      "capsule.simulation.studio.presets.cycles",
    );
    expect(qualityTrigger.textContent).toContain(
      "capsule.simulation.studio.qualities.high",
    );

    await openCombobox(presetTrigger);
    const presetContent = document.querySelector<HTMLElement>(
      '[data-slot="select-content"]',
    );
    expect(presetContent).not.toBeNull();
    expect(presetContent?.className).toContain("!border-0");
    expect(presetContent?.className).toContain("!ring-0");
    const presetOptions = [
      ...document.querySelectorAll<HTMLElement>('[role="option"]'),
    ];
    expect(presetOptions.map((option) => option.textContent)).toEqual([
      "capsule.simulation.studio.presets.cycles",
      "capsule.simulation.studio.presets.clean_lab",
      "capsule.simulation.studio.presets.dark_showcase",
    ]);

    await act(async () => {
      presetOptions[2]!.click();
    });
    expect(onStudioPreset).toHaveBeenCalledWith("dark_showcase");
    expect(presetTrigger.textContent).toContain(
      "capsule.simulation.studio.presets.dark_showcase",
    );

    await openCombobox(qualityTrigger);
    const qualityOptions = [
      ...document.querySelectorAll<HTMLElement>('[role="option"]'),
    ];
    expect(qualityOptions.map((option) => option.textContent)).toEqual([
      "capsule.simulation.studio.qualities.high",
      "capsule.simulation.studio.qualities.balanced",
      "capsule.simulation.studio.qualities.performance",
    ]);

    await act(async () => {
      qualityOptions[1]!.click();
    });
    expect(onRenderQuality).toHaveBeenCalledWith("balanced");
    expect(qualityTrigger.textContent).toContain(
      "capsule.simulation.studio.qualities.balanced",
    );
  });

  it("does not let simulation keyboard shortcuts hijack focused or open Select popups", async () => {
    const onClosePanel = vi.fn();
    const onToggleGrid = vi.fn();
    const onSelectCameraView = vi.fn();

    function ShortcutHarness() {
      useSimulationShortcuts({
        hasPanel: true,
        hasSelection: false,
        canRemoveSelected: false,
        onClosePanel,
        onUndo: vi.fn(),
        onRedo: vi.fn(),
        onRotateSelected: vi.fn(),
        onRemoveSelected: vi.fn(),
        onSelectCameraView,
        onToggleGrid,
      });
      return (
        <SimulationToolbar
          view="overview"
          onView={onSelectCameraView}
          hasSelection={false}
          studioPreset="cycles"
          onStudioPreset={vi.fn()}
          showGrid={true}
          onToggleGrid={onToggleGrid}
          available={true}
          fetching={false}
          failed={false}
          onRefresh={vi.fn()}
        />
      );
    }

    await act(async () =>
      root.render(
        <ViewActiveProvider active={true}>
          <ShortcutHarness />
        </ViewActiveProvider>,
      ),
    );

    const presetTrigger = container.querySelector<HTMLButtonElement>(
      'button[role="combobox"][aria-label="capsule.simulation.studio.presetLabel"]',
    )!;
    await act(async () => {
      presetTrigger.focus();
      presetTrigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "g", bubbles: true }),
      );
      presetTrigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", bubbles: true }),
      );
    });
    expect(onToggleGrid).not.toHaveBeenCalled();
    expect(onSelectCameraView).not.toHaveBeenCalled();

    await openCombobox(presetTrigger);
    const openListbox =
      document.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(openListbox).not.toBeNull();
    await act(async () => {
      openListbox.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(onClosePanel).not.toHaveBeenCalled();

    await act(async () => {
      presetTrigger.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onClosePanel).toHaveBeenCalledOnce();
  });
});
