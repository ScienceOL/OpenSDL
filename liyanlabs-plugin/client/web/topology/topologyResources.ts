import * as THREE from "three";

export interface TopologyDisposableRegistry {
  readonly geometries: THREE.BufferGeometry[];
  readonly materials: THREE.Material[];
  readonly textures: THREE.Texture[];
  trackGeometry<TGeometry extends THREE.BufferGeometry>(
    geometry: TGeometry,
  ): TGeometry;
  trackMaterial<TMaterial extends THREE.Material>(
    material: TMaterial,
  ): TMaterial;
  trackTexture<TTexture extends THREE.Texture>(texture: TTexture): TTexture;
  disposeAll(): void;
}

export function createDisposableRegistry(): TopologyDisposableRegistry {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  return {
    geometries,
    materials,
    textures,
    trackGeometry(geometry) {
      geometries.push(geometry);
      return geometry;
    },
    trackMaterial(material) {
      materials.push(material);
      return material;
    },
    trackTexture(texture) {
      textures.push(texture);
      return texture;
    },
    disposeAll() {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures) texture.dispose();
      geometries.length = 0;
      materials.length = 0;
      textures.length = 0;
    },
  };
}

export function configureCrispTexture<TTexture extends THREE.Texture>(
  texture: TTexture,
  maxAnisotropy: number,
): TTexture {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  texture.needsUpdate = true;
  return texture;
}

export function getCanvas2dContext(
  canvas: HTMLCanvasElement,
): CanvasRenderingContext2D | null {
  try {
    return canvas.getContext("2d");
  } catch {
    return null;
  }
}

export function createCanvas2d(
  width: number,
  height: number,
): {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
} | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = getCanvas2dContext(canvas);
  if (!context) return null;
  return { canvas, context };
}

export interface LoadedImageTexture {
  readonly texture: THREE.Texture;
  readonly aspect: number;
}

export interface ImageTextureSubscriber {
  readonly onLoaded: (loaded: LoadedImageTexture) => void;
  readonly onError: () => void;
}

export interface ImageTextureSubscription {
  readonly settled: boolean;
  readonly unsubscribe: () => void;
}

export interface TopologyImageCache {
  peek(url: string): LoadedImageTexture | null;
  hasFailed(url: string): boolean;
  request(
    url: string,
    subscriber: ImageTextureSubscriber,
  ): ImageTextureSubscription;
  prune(retainedUrls: ReadonlySet<string>): void;
  dispose(): void;
}

interface InFlightImageEntry {
  readonly subscribers: Set<ImageTextureSubscriber>;
  readonly cancel: () => void;
}

function startImageLoad(
  sourceUrl: string,
  maxAnisotropy: number,
  callbacks: {
    readonly onLoaded: (loaded: LoadedImageTexture) => void;
    readonly onError: () => void;
  },
): { readonly cancel: () => void; readonly settled: boolean } {
  if (typeof Image === "undefined") {
    callbacks.onError();
    return { cancel: () => {}, settled: true };
  }

  let cancelled = false;
  let settled = false;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => {
    image.onload = null;
    image.onerror = null;
    settled = true;
    if (cancelled) return;
    const texture = configureCrispTexture(
      new THREE.Texture(image),
      maxAnisotropy,
    );
    const width = image.naturalWidth || 1;
    const height = image.naturalHeight || 1;
    callbacks.onLoaded({ texture, aspect: width / height });
  };
  image.onerror = () => {
    image.onload = null;
    image.onerror = null;
    settled = true;
    if (cancelled) return;
    callbacks.onError();
  };
  image.src = sourceUrl;
  return {
    settled,
    cancel: () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    },
  };
}

export function createTopologyImageCache(
  maxAnisotropy: number,
): TopologyImageCache {
  const loadedCache = new Map<string, LoadedImageTexture>();
  const failedUrls = new Set<string>();
  const inFlight = new Map<string, InFlightImageEntry>();
  let disposed = false;

  const createInFlightSubscription = (
    url: string,
    entry: InFlightImageEntry,
    subscriber: ImageTextureSubscriber,
  ): ImageTextureSubscription => {
    entry.subscribers.add(subscriber);
    return {
      settled: false,
      unsubscribe: () => {
        entry.subscribers.delete(subscriber);
        if (entry.subscribers.size === 0 && inFlight.get(url) === entry) {
          entry.cancel();
          inFlight.delete(url);
        }
      },
    };
  };

  return {
    peek(url) {
      return loadedCache.get(url) ?? null;
    },
    hasFailed(url) {
      return failedUrls.has(url);
    },
    request(url, subscriber) {
      if (disposed) return { settled: true, unsubscribe: () => {} };
      const cached = loadedCache.get(url);
      if (cached) {
        subscriber.onLoaded(cached);
        return { settled: true, unsubscribe: () => {} };
      }
      if (failedUrls.has(url)) {
        subscriber.onError();
        return { settled: true, unsubscribe: () => {} };
      }
      const existing = inFlight.get(url);
      if (existing) {
        return createInFlightSubscription(url, existing, subscriber);
      }

      const subscribers = new Set<ImageTextureSubscriber>([subscriber]);
      const handle = startImageLoad(url, maxAnisotropy, {
        onLoaded(loaded) {
          inFlight.delete(url);
          if (disposed || subscribers.size === 0) {
            loaded.texture.dispose();
            return;
          }
          failedUrls.delete(url);
          loadedCache.set(url, loaded);
          for (const listener of [...subscribers]) {
            if (disposed) break;
            if (!subscribers.has(listener)) continue;
            listener.onLoaded(loaded);
          }
          subscribers.clear();
        },
        onError() {
          inFlight.delete(url);
          if (disposed || subscribers.size === 0) return;
          failedUrls.add(url);
          for (const listener of [...subscribers]) {
            if (disposed) break;
            if (!subscribers.has(listener)) continue;
            listener.onError();
          }
          subscribers.clear();
        },
      });

      if (handle.settled || disposed) {
        return { settled: true, unsubscribe: () => {} };
      }
      const entry: InFlightImageEntry = { subscribers, cancel: handle.cancel };
      inFlight.set(url, entry);
      return createInFlightSubscription(url, entry, subscriber);
    },
    prune(retainedUrls) {
      for (const [url, entry] of [...inFlight]) {
        if (retainedUrls.has(url)) continue;
        entry.cancel();
        entry.subscribers.clear();
        inFlight.delete(url);
      }
      for (const [url, loaded] of loadedCache) {
        if (retainedUrls.has(url)) continue;
        loaded.texture.dispose();
        loadedCache.delete(url);
      }
      for (const url of [...failedUrls]) {
        if (!retainedUrls.has(url)) {
          failedUrls.delete(url);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of inFlight.values()) {
        entry.cancel();
        entry.subscribers.clear();
      }
      inFlight.clear();
      for (const loaded of loadedCache.values()) {
        loaded.texture.dispose();
      }
      loadedCache.clear();
      failedUrls.clear();
    },
  };
}
