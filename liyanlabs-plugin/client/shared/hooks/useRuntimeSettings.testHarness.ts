import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ViewActiveProvider } from "../core/viewActive";
import { useRuntimeSettings, type RuntimeConfig } from "./useRuntimeSettings";

export const baseConfig: RuntimeConfig = {
  connection: { mode: "local" },
  instance: "lab",
  registry_path: "",
  config_path: null,
  espnow_gateway_ports: [],
};

export interface HookProbeHandle<Result> {
  readonly current: Result;
  readonly renderCount: number;
  rerender(): Promise<void>;
  unmount(): Promise<void>;
}

export async function mountHookProbe<Result>(
  useHook: () => Result,
  options?: { queryClient?: QueryClient },
): Promise<HookProbeHandle<Result>> {
  let latest!: Result;
  let renders = 0;
  function Probe() {
    renders += 1;
    latest = useHook();
    return null;
  }
  const root: Root = createRoot(document.createElement("div"));
  const buildTree = () =>
    options?.queryClient
      ? createElement(
          QueryClientProvider,
          { client: options.queryClient },
          createElement(Probe),
        )
      : createElement(Probe);
  const rerender = async () => {
    await act(async () => {
      root.render(buildTree());
    });
  };
  await rerender();
  return {
    get current() {
      return latest;
    },
    get renderCount() {
      return renders;
    },
    rerender,
    async unmount() {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

export interface RuntimeSettingsProbeHandle {
  readonly model: ReturnType<typeof useRuntimeSettings>;
  readonly renderCount: number;
  setSurfaceState(state: {
    visible?: boolean;
    active?: boolean;
  }): Promise<void>;
  unmount(): Promise<void>;
}

export async function mountRuntimeSettingsProbe(options?: {
  visible?: boolean;
  active?: boolean;
  queryClient?: QueryClient;
}): Promise<RuntimeSettingsProbeHandle> {
  let currentVisible = options?.visible ?? true;
  let currentActive = options?.active ?? true;
  let latest!: ReturnType<typeof useRuntimeSettings>;
  let renders = 0;
  function Probe() {
    renders += 1;
    latest = useRuntimeSettings();
    return null;
  }
  const root: Root = createRoot(document.createElement("div"));
  const buildTree = () => {
    const wrapped = createElement(ViewActiveProvider, {
      visible: currentVisible,
      active: currentActive,
      children: createElement(Probe),
    });
    return options?.queryClient
      ? createElement(
          QueryClientProvider,
          { client: options.queryClient },
          wrapped,
        )
      : wrapped;
  };
  const rerender = async () => {
    await act(async () => {
      root.render(buildTree());
    });
  };
  await rerender();
  return {
    get model() {
      return latest;
    },
    get renderCount() {
      return renders;
    },
    async setSurfaceState(state: { visible?: boolean; active?: boolean }) {
      if (state.visible !== undefined) currentVisible = state.visible;
      if (state.active !== undefined) currentActive = state.active;
      await rerender();
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
    },
  };
}
