// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CUSTOM_LABORATORY_ICON_BYTES,
  isCustomLaboratoryIcon,
} from "../shared/contract";
import {
  MAX_LABORATORY_ICON_SOURCE_BYTES,
  processLaboratoryIconFile,
} from "./laboratoryIconUpload";

function createMockCanvasEnvironment(
  encode: (dimension: number, mimeType?: string, quality?: number) => string,
) {
  const drawImage = vi.fn();
  const clearRect = vi.fn();
  const context = {
    clearRect,
    drawImage,
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "low" as ImageSmoothingQuality,
  };
  const originalCreateElement = document.createElement.bind(document);
  const createElementSpy = vi
    .spyOn(document, "createElement")
    .mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() === "canvas") {
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: vi.fn(() => context),
          toDataURL: vi.fn((mimeType?: string, quality?: number) =>
            encode(fakeCanvas.width, mimeType, quality),
          ),
        };
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);
  return { createElementSpy, drawImage, clearRect, context };
}

describe("processLaboratoryIconFile", () => {
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalCreateImageBitmap === undefined) {
      Reflect.deleteProperty(globalThis, "createImageBitmap");
    } else {
      Object.defineProperty(globalThis, "createImageBitmap", {
        configurable: true,
        writable: true,
        value: originalCreateImageBitmap,
      });
    }
  });

  it("rejects SVG and unsupported image formats", async () => {
    const svgFile = new File(["<svg></svg>"], "logo.svg", {
      type: "image/svg+xml",
    });
    const gifFile = new File(["GIF89a"], "anim.gif", { type: "image/gif" });
    const disguisedSvg = new File(["<svg></svg>"], "vector.svg", {
      type: "image/png",
    });

    expect(await processLaboratoryIconFile(svgFile)).toEqual({
      ok: false,
      code: "invalidFormat",
    });
    expect(await processLaboratoryIconFile(gifFile)).toEqual({
      ok: false,
      code: "invalidFormat",
    });
    expect(await processLaboratoryIconFile(disguisedSvg)).toEqual({
      ok: false,
      code: "invalidFormat",
    });
  });

  it("reports encodeFailed for empty files and fileTooLarge for files larger than 10 MB", async () => {
    const emptyFile = new File([], "empty.png", { type: "image/png" });
    const oversizedFile = new File(["x"], "huge.png", { type: "image/png" });
    Object.defineProperty(oversizedFile, "size", {
      value: MAX_LABORATORY_ICON_SOURCE_BYTES + 1,
    });

    expect(await processLaboratoryIconFile(emptyFile)).toEqual({
      ok: false,
      code: "encodeFailed",
    });
    expect(await processLaboratoryIconFile(oversizedFile)).toEqual({
      ok: false,
      code: "fileTooLarge",
    });
  });

  it("center-crops non-square images to 1:1 square and closes the decoded bitmap", async () => {
    const closeSpy = vi.fn();
    const fakeBitmap = {
      width: 400,
      height: 200,
      close: closeSpy,
    } as unknown as ImageBitmap;
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: vi.fn().mockResolvedValue(fakeBitmap),
    });
    const validWebp = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4";
    const { drawImage, context } = createMockCanvasEnvironment(() => validWebp);

    const file = new File([new Uint8Array([1, 2, 3, 4])], "bench.png", {
      type: "image/png",
    });
    const result = await processLaboratoryIconFile(file);

    expect(result).toEqual({ ok: true, dataUrl: validWebp });
    expect(isCustomLaboratoryIcon(validWebp)).toBe(true);
    expect(context.imageSmoothingEnabled).toBe(true);
    expect(context.imageSmoothingQuality).toBe("high");
    expect(drawImage).toHaveBeenCalledWith(
      fakeBitmap,
      100,
      0,
      200,
      200,
      0,
      0,
      128,
      128,
    );
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it("steps down quality and dimensions until the encoded data URL fits within the 24 KiB limit", async () => {
    const closeSpy = vi.fn();
    const fakeBitmap = {
      width: 256,
      height: 512,
      close: closeSpy,
    } as unknown as ImageBitmap;
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: vi.fn().mockResolvedValue(fakeBitmap),
    });
    const oversizedBase64 = "A".repeat(
      Math.ceil((MAX_CUSTOM_LABORATORY_ICON_BYTES + 12) / 3) * 4,
    );
    const compactJpeg = "data:image/jpeg;base64,/9j/4AAQ";
    const attempts: Array<{
      dimension: number;
      mimeType?: string;
      quality?: number;
    }> = [];

    const { drawImage } = createMockCanvasEnvironment(
      (dimension, mimeType, quality) => {
        attempts.push({ dimension, mimeType, quality });
        if (dimension === 96 && mimeType === "image/jpeg") {
          return compactJpeg;
        }
        return `data:${mimeType ?? "image/png"};base64,${oversizedBase64}`;
      },
    );

    const file = new File([new Uint8Array([9, 8, 7])], "portrait.webp", {
      type: "image/webp",
    });
    const result = await processLaboratoryIconFile(file);

    expect(result).toEqual({ ok: true, dataUrl: compactJpeg });
    expect(drawImage).toHaveBeenNthCalledWith(
      1,
      fakeBitmap,
      0,
      128,
      256,
      256,
      0,
      0,
      128,
      128,
    );
    expect(drawImage).toHaveBeenNthCalledWith(
      2,
      fakeBitmap,
      0,
      128,
      256,
      256,
      0,
      0,
      96,
      96,
    );
    expect(attempts).toEqual([
      { dimension: 128, mimeType: "image/webp", quality: 0.88 },
      { dimension: 128, mimeType: "image/webp", quality: 0.76 },
      { dimension: 128, mimeType: "image/webp", quality: 0.62 },
      { dimension: 128, mimeType: "image/png", quality: undefined },
      { dimension: 128, mimeType: "image/jpeg", quality: 0.84 },
      { dimension: 96, mimeType: "image/webp", quality: 0.78 },
      { dimension: 96, mimeType: "image/webp", quality: 0.62 },
      { dimension: 96, mimeType: "image/png", quality: undefined },
      { dimension: 96, mimeType: "image/jpeg", quality: 0.8 },
    ]);
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it("returns encodeFailed when all resize and compression attempts exceed limits", async () => {
    const closeSpy = vi.fn();
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: vi.fn().mockResolvedValue({
        width: 128,
        height: 128,
        close: closeSpy,
      }),
    });
    const oversizedBase64 = "A".repeat(
      Math.ceil((MAX_CUSTOM_LABORATORY_ICON_BYTES + 12) / 3) * 4,
    );
    createMockCanvasEnvironment(
      (_, mimeType) =>
        `data:${mimeType ?? "image/png"};base64,${oversizedBase64}`,
    );

    const file = new File([new Uint8Array([1, 2])], "dense.jpg", {
      type: "image/jpeg",
    });
    const result = await processLaboratoryIconFile(file);

    expect(result).toEqual({ ok: false, code: "encodeFailed" });
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it("skips remaining WebP attempts and redundant same-dimension PNG when canvas falls back from WebP to PNG", async () => {
    const closeSpy = vi.fn();
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      writable: true,
      value: vi.fn().mockResolvedValue({
        width: 256,
        height: 256,
        close: closeSpy,
      }),
    });
    const oversizedPngBytes = new Uint8Array(
      MAX_CUSTOM_LABORATORY_ICON_BYTES + 12,
    );
    oversizedPngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const oversizedPng = `data:image/png;base64,${Buffer.from(oversizedPngBytes).toString("base64")}`;
    const oversizedJpegBytes = new Uint8Array(
      MAX_CUSTOM_LABORATORY_ICON_BYTES + 12,
    );
    oversizedJpegBytes.set([0xff, 0xd8, 0xff], 0);
    const oversizedJpeg = `data:image/jpeg;base64,${Buffer.from(oversizedJpegBytes).toString("base64")}`;
    const compactJpeg = "data:image/jpeg;base64,/9j/4AAQ";
    const attempts: Array<{
      dimension: number;
      mimeType?: string;
      quality?: number;
    }> = [];

    createMockCanvasEnvironment((dimension, mimeType, quality) => {
      attempts.push({ dimension, mimeType, quality });
      if (mimeType === "image/webp" || mimeType === "image/png") {
        return oversizedPng;
      }
      if (dimension === 96 && mimeType === "image/jpeg") {
        return compactJpeg;
      }
      return oversizedJpeg;
    });

    const file = new File([new Uint8Array([1, 2, 3])], "photo.png", {
      type: "image/png",
    });
    const result = await processLaboratoryIconFile(file);

    expect(result).toEqual({ ok: true, dataUrl: compactJpeg });
    expect(attempts).toEqual([
      { dimension: 128, mimeType: "image/webp", quality: 0.88 },
      { dimension: 128, mimeType: "image/jpeg", quality: 0.84 },
      { dimension: 96, mimeType: "image/png", quality: undefined },
      { dimension: 96, mimeType: "image/jpeg", quality: 0.8 },
    ]);
    expect(closeSpy).toHaveBeenCalledOnce();
  });
});
