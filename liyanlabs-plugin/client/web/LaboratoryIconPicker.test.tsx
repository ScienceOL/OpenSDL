// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LaboratoryIconPicker,
  LaboratoryProfileIcon,
} from "./LaboratoryIconPicker";
import * as iconUpload from "./laboratoryIconUpload";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key.split(".").pop() ?? key,
  }),
}));

const CUSTOM_PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("LaboratoryIconPicker", () => {
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it("renders all 8 bespoke duotone preset emblems and selects presets", async () => {
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryIconPicker
            value="flask"
            label="Icon"
            onChange={onChange}
          />,
        );
      });

      const radios = container.querySelectorAll<HTMLButtonElement>(
        'button[role="radio"]',
      );
      expect(radios).toHaveLength(8);
      const previewEmblem = container.querySelector(
        '[data-slot="laboratory-icon-preview"] svg[data-emblem="flask"]',
      );
      expect(previewEmblem).not.toBeNull();
      expect(
        container.querySelector('[data-slot="laboratory-icon-reset"]'),
      ).toBeNull();

      const dnaButton = container.querySelector<HTMLButtonElement>(
        'button[role="radio"][aria-label="dna"]',
      )!;
      await act(async () => {
        dnaButton.click();
      });
      expect(onChange).toHaveBeenCalledWith("dna");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("renders custom image preview, uploads valid raster files, shows errors for invalid files, and resets to default", async () => {
    const onChange = vi.fn();
    const processSpy = vi
      .spyOn(iconUpload, "processLaboratoryIconFile")
      .mockResolvedValueOnce({ ok: true, dataUrl: CUSTOM_PNG })
      .mockResolvedValueOnce({ ok: false, code: "invalidFormat" });

    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryIconPicker
            value="microscope"
            label="Icon"
            onChange={onChange}
          />,
        );
      });

      const fileInput =
        container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const pngFile = new File([new Uint8Array([1, 2, 3])], "lab.png", {
        type: "image/png",
      });
      Object.defineProperty(fileInput, "files", {
        configurable: true,
        value: [pngFile],
      });
      await act(async () => {
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
      });
      expect(processSpy).toHaveBeenCalledWith(pngFile);
      expect(onChange).toHaveBeenCalledWith(CUSTOM_PNG);

      const svgFile = new File(["<svg/>"], "bad.svg", {
        type: "image/svg+xml",
      });
      Object.defineProperty(fileInput, "files", {
        configurable: true,
        value: [svgFile],
      });
      await act(async () => {
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        "invalidFormat",
      );

      await act(async () => {
        root.render(
          <LaboratoryIconPicker
            value={CUSTOM_PNG}
            label="Icon"
            onChange={onChange}
          />,
        );
      });

      const previewImage = container.querySelector<HTMLImageElement>(
        '[data-slot="laboratory-icon-preview"] img',
      );
      expect(previewImage?.getAttribute("src")).toBe(CUSTOM_PNG);
      expect(
        container.querySelector('[data-slot="laboratory-icon-upload"]')
          ?.textContent,
      ).toContain("replace");

      const resetButton = container.querySelector<HTMLButtonElement>(
        '[data-slot="laboratory-icon-reset"]',
      )!;
      expect(resetButton).not.toBeNull();
      await act(async () => {
        resetButton.click();
      });
      expect(onChange).toHaveBeenLastCalledWith("flask");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("normalizes empty string value to select the flask preset radio", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryIconPicker value="" label="Icon" onChange={vi.fn()} />,
        );
      });
      const flaskRadio = container.querySelector<HTMLButtonElement>(
        'button[role="radio"][aria-label="flask"]',
      );
      expect(flaskRadio?.getAttribute("aria-checked")).toBe("true");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("calls preventDefault on drop when disabled without starting an upload", async () => {
    const processSpy = vi.spyOn(iconUpload, "processLaboratoryIconFile");
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryIconPicker
            value="flask"
            label="Icon"
            disabled
            onChange={onChange}
          />,
        );
      });
      const preview = container.querySelector<HTMLDivElement>(
        '[data-slot="laboratory-icon-preview"]',
      )!;
      const pngFile = new File([new Uint8Array([1, 2, 3])], "dropped.png", {
        type: "image/png",
      });
      const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvent, "dataTransfer", {
        value: { files: [pngFile] },
      });

      await act(async () => {
        preview.dispatchEvent(dropEvent);
        await Promise.resolve();
      });
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(processSpy).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      await act(() => root.unmount());
    }
  });

  it("cancels a stale in-flight upload when the user selects a preset before resolution", async () => {
    let resolveUpload!: (
      result: iconUpload.ProcessLaboratoryIconResult,
    ) => void;
    const pendingPromise = new Promise<iconUpload.ProcessLaboratoryIconResult>(
      (resolve) => {
        resolveUpload = resolve;
      },
    );
    vi.spyOn(iconUpload, "processLaboratoryIconFile").mockReturnValueOnce(
      pendingPromise,
    );
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryIconPicker
            value="flask"
            label="Icon"
            onChange={onChange}
          />,
        );
      });

      const fileInput =
        container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const pngFile = new File([new Uint8Array([1, 2, 3])], "slow.png", {
        type: "image/png",
      });
      Object.defineProperty(fileInput, "files", {
        configurable: true,
        value: [pngFile],
      });
      await act(async () => {
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      });

      const atomRadio = container.querySelector<HTMLButtonElement>(
        'button[role="radio"][aria-label="atom"]',
      )!;
      await act(async () => {
        atomRadio.click();
      });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("atom");

      await act(async () => {
        resolveUpload({ ok: true, dataUrl: CUSTOM_PNG });
        await Promise.resolve();
      });
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      await act(() => root.unmount());
    }
  });

  it("falls back to the sized flask emblem when a custom icon image fails to load", async () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryProfileIcon
            icon={CUSTOM_PNG}
            fill
            className="osdl:size-5"
          />,
        );
      });
      const image = container.querySelector<HTMLImageElement>("img")!;
      expect(image).not.toBeNull();
      expect(image.className).toBe(
        "osdl:block osdl:size-full osdl:object-cover",
      );

      await act(async () => {
        image.dispatchEvent(new Event("error"));
      });
      expect(container.querySelector("img")).toBeNull();
      const fallbackSvg = container.querySelector('svg[data-emblem="flask"]');
      expect(fallbackSvg).not.toBeNull();
      expect(fallbackSvg?.getAttribute("class")).toBe("osdl:size-5");
    } finally {
      await act(() => root.unmount());
    }
  });

  it("catches unexpected icon processor rejections and reports encodeFailed without leaking unhandled rejections", async () => {
    const onChange = vi.fn();
    vi.spyOn(iconUpload, "processLaboratoryIconFile").mockRejectedValueOnce(
      new Error("canvas crashed"),
    );
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <LaboratoryIconPicker
            value="flask"
            label="Icon"
            onChange={onChange}
          />,
        );
      });

      const fileInput =
        container.querySelector<HTMLInputElement>('input[type="file"]')!;
      const pngFile = new File([new Uint8Array([1, 2, 3])], "broken.png", {
        type: "image/png",
      });
      Object.defineProperty(fileInput, "files", {
        configurable: true,
        value: [pngFile],
      });
      await act(async () => {
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
      });

      expect(onChange).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        "encodeFailed",
      );
      expect(
        container.querySelector<HTMLButtonElement>(
          '[data-slot="laboratory-icon-upload"]',
        )?.disabled,
      ).toBe(false);
    } finally {
      await act(() => root.unmount());
    }
  });
});
