import { scenePreview } from "../assets";

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : new Uint8Array(bytes).buffer;
}

export async function verifySha256(
  bytes: ArrayBuffer,
  expectedDigest: string,
): Promise<void> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const actualDigest =
    "sha256:" +
    Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join("");
  if (actualDigest !== expectedDigest) {
    throw new Error("Model digest mismatch");
  }
}

export async function fetchVerifiedGltfBytes(
  url: string,
  expectedDigest: string,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  if (!expectedDigest) {
    throw new Error("Missing GLTF SHA-256 digest");
  }
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok) throw new Error("Model download failed");
  const bytes = await response.arrayBuffer();
  await verifySha256(bytes, expectedDigest);
  return bytes;
}

export async function fetchVerifiedScenePreview(
  manifestDigest: string,
  previewDigest: string,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  const preview = await scenePreview(manifestDigest, previewDigest, signal);
  const buffer = toArrayBuffer(preview);
  await verifySha256(buffer, previewDigest);
  return buffer;
}
