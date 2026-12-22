import { toByteArray } from "base64-js";
import { ModuleRangeQueue } from "./core/moduleRangeQueue";

export type ScenePreviewRange = {
  data_base64: string;
  total_size: number;
  next_offset: number;
  eof: boolean;
};
export type PreviewRangeRequest = {
  manifest: string;
  preview: string;
  offset: number;
};
type RangeReader = (
  request: PreviewRangeRequest,
  signal: AbortSignal,
) => Promise<ScenePreviewRange>;

export const SCENE_PREVIEW_BYTE_LIMIT = 32 * 1024 * 1024;

export function scenePreviewReader(read: RangeReader) {
  const queue = new ModuleRangeQueue();
  return async (manifest: string, preview: string, signal: AbortSignal) => {
    const range = (offset: number) =>
      queue.run(signal, () => read({ manifest, preview, offset }, signal));
    const first = await range(0);
    if (
      !Number.isSafeInteger(first.total_size) ||
      first.total_size < 1 ||
      first.total_size > SCENE_PREVIEW_BYTE_LIMIT
    )
      throw new Error("Invalid scene preview size");
    const bytes = new Uint8Array(first.total_size);
    const copy = (
      chunk: ScenePreviewRange,
      offset: number,
      expectedLength?: number,
    ) => {
      const content = toByteArray(chunk.data_base64);
      if (
        chunk.total_size !== bytes.length ||
        content.length < 1 ||
        offset + content.length > bytes.length ||
        chunk.next_offset !== offset + content.length ||
        chunk.eof !== (chunk.next_offset === bytes.length) ||
        (expectedLength !== undefined && content.length !== expectedLength)
      )
        throw new Error("Invalid scene preview range");
      bytes.set(content, offset);
      return content.length;
    };
    const chunkSize = copy(first, 0);
    if (first.eof) return bytes;
    let cursor = chunkSize;
    await Promise.all(
      Array.from(
        { length: Math.min(4, Math.ceil(bytes.length / chunkSize) - 1) },
        async () => {
          while (cursor < bytes.length) {
            const offset = cursor;
            cursor += chunkSize;
            copy(
              await range(offset),
              offset,
              Math.min(chunkSize, bytes.length - offset),
            );
          }
        },
      ),
    );
    return bytes;
  };
}
