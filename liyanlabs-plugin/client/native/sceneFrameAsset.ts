import { fromByteArray } from "base64-js";
import { callOpenSDLTool } from "../shared/core/opensdlClient";
import type { OpenSDLContext } from "../shared/runtime";
import type { ScenePreviewRange } from "../shared/scenePreview";

export function readFrameAsset(
  context: OpenSDLContext,
  request: Record<string, unknown>,
  signal?: AbortSignal,
) {
  if (
    request.type === "asset" &&
    typeof request.path === "string" &&
    request.path.startsWith("client/assets/")
  )
    return context.files.read(request.path, { signal }).then((file) => ({
      data: fromByteArray(file.bytes),
      mediaType: file.mediaType,
      totalSize: file.bytes.byteLength,
      nextOffset: file.bytes.byteLength,
      eof: true,
    }));
  if (
    request.type === "preview-range" &&
    typeof request.manifest === "string" &&
    typeof request.preview === "string" &&
    Number.isSafeInteger(request.offset)
  ) {
    const { manifest, preview, offset } = request;
    return callOpenSDLTool<ScenePreviewRange>(
      context,
      "simulation.preview",
      { manifest, preview, offset },
      { signal },
    ).then((chunk) => ({
        data: chunk.data_base64,
        mediaType: "model/gltf-binary",
        totalSize: chunk.total_size,
        nextOffset: chunk.next_offset,
        eof: chunk.eof,
      }));
  }
}
