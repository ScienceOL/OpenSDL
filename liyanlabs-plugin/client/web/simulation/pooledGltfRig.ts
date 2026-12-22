import { useCallback, useEffect, useState } from "react";
import type { Group } from "three";
import { assetUrl } from "../assets";
import { acquireGltfAsset } from "./gltfAssetPool";

export interface AcquirePooledGltfRigOptions<TRig extends { dispose(): void }> {
  key: string;
  assetPath: string;
  prepare: (scene: Group) => void;
  createRig: (scene: Group) => TRig;
  ready: (rig: TRig) => void;
  failed: () => void;
}

export type PooledGltfRigAcquire<TRig extends { dispose(): void }> = (
  ready: (rig: TRig) => void,
  failed: () => void,
) => () => void;

export type ActivePooledGltfRigState<TRig> =
  | { status: "loading" | "error"; retry: () => void }
  | { status: "ready"; rig: TRig; retry: () => void };

export type PooledGltfRigState<TRig> =
  | { status: "idle"; retry: () => void }
  | ActivePooledGltfRigState<TRig>;

type InternalPooledRigState<TRig extends { dispose(): void }> =
  | {
      acquire: PooledGltfRigAcquire<TRig>;
      attempt: number;
      status: "loading" | "error";
    }
  | {
      acquire: PooledGltfRigAcquire<TRig>;
      attempt: number;
      status: "ready";
      rig: TRig;
    };

export function acquirePooledGltfRig<TRig extends { dispose(): void }>(
  options: AcquirePooledGltfRigOptions<TRig>,
): () => void {
  let rig: TRig | undefined;
  let released = false;
  const release = acquireGltfAsset({
    key: options.key,
    url: (signal) => assetUrl(options.assetPath, signal),
    prepare: (asset) => {
      options.prepare(asset.scene);
    },
    ready: (asset) => {
      if (released) return;
      const created = options.createRig(asset.scene);
      rig = created;
      try {
        options.ready(created);
      } catch (error) {
        if (rig === created) {
          rig = undefined;
          created.dispose();
        }
        throw error;
      }
    },
    failed: () => {
      if (released) return;
      options.failed();
    },
  });
  return () => {
    if (released) return;
    released = true;
    const currentRig = rig;
    rig = undefined;
    currentRig?.dispose();
    release();
  };
}

export function usePooledGltfRig<TRig extends { dispose(): void }>(
  acquire: PooledGltfRigAcquire<TRig>,
): ActivePooledGltfRigState<TRig>;
export function usePooledGltfRig<TRig extends { dispose(): void }>(
  acquire: PooledGltfRigAcquire<TRig> | null | undefined,
): PooledGltfRigState<TRig>;
export function usePooledGltfRig<TRig extends { dispose(): void }>(
  acquire: PooledGltfRigAcquire<TRig> | null | undefined,
): PooledGltfRigState<TRig> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<InternalPooledRigState<TRig> | null>(null);

  const retry = useCallback(() => {
    if (!acquire) return;
    setAttempt((value) => value + 1);
  }, [acquire]);

  useEffect(() => {
    if (!acquire) {
      setState(null);
      return undefined;
    }
    let active = true;
    let acquiredRig: TRig | undefined;
    setState({ acquire, attempt, status: "loading" });
    const release = acquire(
      (rig) => {
        if (!active) return;
        acquiredRig = rig;
        setState({ acquire, attempt, status: "ready", rig });
      },
      () => {
        if (!active) return;
        setState({ acquire, attempt, status: "error" });
      },
    );
    return () => {
      active = false;
      const disposedRig = acquiredRig;
      acquiredRig = undefined;
      release();
      if (disposedRig) {
        setState((current) =>
          current?.status === "ready" && current.rig === disposedRig
            ? null
            : current,
        );
      }
    };
  }, [acquire, attempt]);

  if (!acquire) {
    return { status: "idle", retry };
  }
  if (!state || state.acquire !== acquire || state.attempt !== attempt) {
    return { status: "loading", retry };
  }
  if (state.status === "ready") {
    return { status: "ready", rig: state.rig, retry };
  }
  return { status: state.status, retry };
}
