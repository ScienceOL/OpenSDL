import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import {
  fetchVerifiedGltfBytes,
  fetchVerifiedScenePreview,
} from "./gltfBinary";
import { disposeAsset } from "./simulationAssetResources";

export function configureGltfLoader(loader: GLTFLoader): GLTFLoader {
  if (
    MeshoptDecoder.supported &&
    typeof loader.setMeshoptDecoder === "function"
  ) {
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

type Subscriber = { ready: (asset: GLTF) => void; failed: () => void };
type Load = {
  controller: AbortController;
  subscribers: Set<Subscriber>;
  result?: GLTF;
  failed: boolean;
};
const loads = new Map<string, Load>();

export function acquireGltfAsset(
  options: Subscriber & {
    key: string;
    url?: string | ((signal: AbortSignal) => Promise<string>);
    digest?: string;
    manifest?: string;
    prepare?: (asset: GLTF) => void;
  },
) {
  const source = options.manifest
    ? ["runner", options.manifest]
    : typeof options.url === "string"
      ? ["url", options.url]
      : ["package"];
  const key = JSON.stringify([options.key, options.digest, source]);
  const previous = loads.get(key);
  const load: Load =
    previous && !previous.failed
      ? previous
      : {
          controller: new AbortController(),
          subscribers: new Set(),
          failed: false,
        };
  const first = load !== previous;
  loads.set(key, load);
  const subscriber: Subscriber = {
    ready: options.ready,
    failed: options.failed,
  };
  load.subscribers.add(subscriber);
  const deliver = (target: Subscriber) => {
    if (!load.result) return;
    try {
      target.ready(load.result);
    } catch {
      target.failed();
    }
  };
  const failed = () => {
    if (load.controller.signal.aborted || loads.get(key) !== load) return;
    load.failed = true;
    load.controller.abort();
    load.subscribers.forEach((target) => target.failed());
  };
  const ready = (result: GLTF) => {
    if (
      load.controller.signal.aborted ||
      loads.get(key) !== load ||
      load.subscribers.size === 0
    ) {
      disposeAsset(...result.scenes);
      return;
    }
    try {
      options.prepare?.(result);
      load.result = result;
      load.subscribers.forEach(deliver);
    } catch {
      disposeAsset(...result.scenes);
      load.failed = true;
      load.subscribers.forEach((target) => target.failed());
    }
  };
  if (first)
    Promise.resolve()
      .then(async () => {
        const url =
          typeof options.url === "function"
            ? await options.url(load.controller.signal)
            : options.url;
        if (load.controller.signal.aborted || loads.get(key) !== load) return;
        const loader = configureGltfLoader(new GLTFLoader());
        if (!options.digest) {
          if (!url) throw new Error("Missing model URL");
          loader.load(url, ready, undefined, failed);
          return;
        }
        const signal = load.controller.signal;
        let bytes: ArrayBuffer;
        if (options.manifest) {
          bytes = await fetchVerifiedScenePreview(
            options.manifest,
            options.digest,
            signal,
          );
        } else {
          if (!url) throw new Error("Missing model URL");
          bytes = await fetchVerifiedGltfBytes(url, options.digest, signal);
        }
        if (load.controller.signal.aborted || loads.get(key) !== load) return;
        ready(await loader.parseAsync(bytes, ""));
      })
      .catch(failed);
  else deliver(subscriber);
  return () => {
    if (!load.subscribers.delete(subscriber)) return;
    if (load.subscribers.size === 0) {
      load.controller.abort();
      if (loads.get(key) === load) loads.delete(key);
      const disposedResult = load.result;
      load.result = undefined;
      if (disposedResult) disposeAsset(...disposedResult.scenes);
    }
  };
}
