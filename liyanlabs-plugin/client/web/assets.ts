type Reader = (
  path: string,
  signal?: AbortSignal,
) => Promise<{ bytes: Uint8Array; mediaType: string }>;
type PreviewReader = (
  manifest: string,
  digest: string,
  signal: AbortSignal,
) => Promise<Uint8Array>;
let previewReader: PreviewReader | undefined;
export function scenePreview(
  manifest: string,
  digest: string,
  signal: AbortSignal,
) {
  if (!previewReader) throw new Error("Scene preview is unavailable");
  return previewReader(manifest, digest, signal);
}
let reader: Reader;
const urls = new Map<string, string>();
export function configureAssets(
  read: Reader,
  signal: AbortSignal,
  previews?: PreviewReader,
) {
  previewReader = previews;
  reader = read;
  signal.addEventListener(
    "abort",
    () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
    { once: true },
  );
}
export function readAsset(path: string, signal?: AbortSignal) {
  return reader(`client/assets/${path}`, signal);
}
export async function assetUrl(
  path: string,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) throw new Error("Scene asset acquisition aborted");
  const cached = urls.get(path);
  if (cached) return cached;
  const { bytes, mediaType } = await readAsset(path, signal);
  if (signal?.aborted) throw new Error("Scene asset acquisition aborted");
  const shared = urls.get(path);
  if (shared) return shared;
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: mediaType }),
  );
  urls.set(path, url);
  return url;
}
