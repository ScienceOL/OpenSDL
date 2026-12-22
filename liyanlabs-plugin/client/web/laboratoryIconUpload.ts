import { isCustomLaboratoryIcon } from "../shared/contract";

export type LaboratoryIconUploadErrorCode =
  | "invalidFormat"
  | "fileTooLarge"
  | "encodeFailed";

export type ProcessLaboratoryIconResult =
  | { readonly ok: true; readonly dataUrl: string }
  | { readonly ok: false; readonly code: LaboratoryIconUploadErrorCode };

export const MAX_LABORATORY_ICON_SOURCE_BYTES = 10 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"] as const;

interface EncodeAttempt {
  readonly mimeType: "image/webp" | "image/png" | "image/jpeg";
  readonly quality?: number;
}

interface EncodeTarget {
  readonly dimension: number;
  readonly attempts: readonly EncodeAttempt[];
}

const ENCODE_TARGETS: readonly EncodeTarget[] = [
  {
    dimension: 128,
    attempts: [
      { mimeType: "image/webp", quality: 0.88 },
      { mimeType: "image/webp", quality: 0.76 },
      { mimeType: "image/webp", quality: 0.62 },
      { mimeType: "image/png" },
      { mimeType: "image/jpeg", quality: 0.84 },
    ],
  },
  {
    dimension: 96,
    attempts: [
      { mimeType: "image/webp", quality: 0.78 },
      { mimeType: "image/webp", quality: 0.62 },
      { mimeType: "image/png" },
      { mimeType: "image/jpeg", quality: 0.8 },
    ],
  },
  {
    dimension: 64,
    attempts: [
      { mimeType: "image/webp", quality: 0.72 },
      { mimeType: "image/png" },
      { mimeType: "image/jpeg", quality: 0.76 },
    ],
  },
];

interface DecodedRasterImage {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly release: () => void;
}

function isSupportedRasterFile(file: File): boolean {
  const normalizedType = file.type.trim().toLowerCase();
  const normalizedName = file.name.trim().toLowerCase();
  if (
    normalizedType === "image/svg+xml" ||
    normalizedName.endsWith(".svg") ||
    normalizedName.endsWith(".svgz")
  ) {
    return false;
  }
  if (normalizedType.length > 0) {
    return ALLOWED_MIME_TYPES.has(normalizedType);
  }
  return ALLOWED_EXTENSIONS.some((extension) =>
    normalizedName.endsWith(extension),
  );
}

function decodeWithImageElement(file: File): Promise<DecodedRasterImage> {
  return new Promise((resolve, reject) => {
    if (
      typeof Image === "undefined" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      reject(new Error("Image element decoder unavailable"));
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    let revoked = false;
    const revoke = () => {
      if (!revoked) {
        revoked = true;
        URL.revokeObjectURL(objectUrl);
      }
    };
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (width <= 0 || height <= 0) {
        revoke();
        reject(new Error("Decoded image has empty dimensions"));
        return;
      }
      resolve({
        source: image,
        width,
        height,
        release: revoke,
      });
    };
    image.onerror = () => {
      revoke();
      reject(new Error("Failed to decode image"));
    };
    image.src = objectUrl;
  });
}

async function decodeRasterImage(file: File): Promise<DecodedRasterImage> {
  if (typeof globalThis.createImageBitmap === "function") {
    try {
      const bitmap = await globalThis.createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => {
            if (typeof bitmap.close === "function") {
              bitmap.close();
            }
          },
        };
      }
      if (typeof bitmap.close === "function") {
        bitmap.close();
      }
    } catch {
      return decodeWithImageElement(file);
    }
  }
  return decodeWithImageElement(file);
}

export async function processLaboratoryIconFile(
  file: File,
): Promise<ProcessLaboratoryIconResult> {
  if (!isSupportedRasterFile(file)) {
    return { ok: false, code: "invalidFormat" };
  }
  if (file.size <= 0) {
    return { ok: false, code: "encodeFailed" };
  }
  if (file.size > MAX_LABORATORY_ICON_SOURCE_BYTES) {
    return { ok: false, code: "fileTooLarge" };
  }
  if (typeof document === "undefined") {
    return { ok: false, code: "encodeFailed" };
  }

  let decoded: DecodedRasterImage;
  try {
    decoded = await decodeRasterImage(file);
  } catch {
    return { ok: false, code: "encodeFailed" };
  }

  try {
    const side = Math.min(decoded.width, decoded.height);
    if (side <= 0) {
      return { ok: false, code: "encodeFailed" };
    }
    const sourceX = Math.floor((decoded.width - side) / 2);
    const sourceY = Math.floor((decoded.height - side) / 2);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      return { ok: false, code: "encodeFailed" };
    }

    let webpUnsupported = false;

    for (const target of ENCODE_TARGETS) {
      canvas.width = target.dimension;
      canvas.height = target.dimension;
      context.clearRect(0, 0, target.dimension, target.dimension);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        decoded.source,
        sourceX,
        sourceY,
        side,
        side,
        0,
        0,
        target.dimension,
        target.dimension,
      );

      let pngFallbackAlreadyTried = false;
      for (const attempt of target.attempts) {
        if (attempt.mimeType === "image/webp" && webpUnsupported) {
          continue;
        }
        if (attempt.mimeType === "image/png" && pngFallbackAlreadyTried) {
          continue;
        }
        let candidate: string;
        try {
          candidate =
            attempt.quality === undefined
              ? canvas.toDataURL(attempt.mimeType)
              : canvas.toDataURL(attempt.mimeType, attempt.quality);
        } catch {
          continue;
        }
        if (
          attempt.mimeType === "image/webp" &&
          !candidate.startsWith("data:image/webp;")
        ) {
          webpUnsupported = true;
          if (candidate.startsWith("data:image/png;base64,")) {
            pngFallbackAlreadyTried = true;
          }
        }
        if (isCustomLaboratoryIcon(candidate)) {
          return { ok: true, dataUrl: candidate };
        }
      }
    }
    return { ok: false, code: "encodeFailed" };
  } catch {
    return { ok: false, code: "encodeFailed" };
  } finally {
    decoded.release();
  }
}
