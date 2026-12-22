// @vitest-environment node
import { createRequire } from "node:module";
import { fileURLToPath, URL as FileURL } from "node:url";
import { expect, it, vi } from "vitest";

it("commits the packaged production Fiber root with the host development React identity", async () => {
  vi.stubEnv(
    "OPENSDL_ESBUILD_ROOT",
    fileURLToPath(new FileURL("../", import.meta.url)),
  );
  const { bundleClientEntry } = await import("../build.mjs");
  const bundle = await bundleClientEntry(
    "client/shared/__fixtures__/fiberRoot.ts",
    ["react"],
    "web",
  );
  expect(bundle.imports).not.toContain("react/jsx-runtime");
  const require = createRequire(
    fileURLToPath(new FileURL("../package.json", import.meta.url)),
  );
  const dom = new (require("jsdom").JSDOM)(
    "<!doctype html><html><body></body></html>",
  );
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("screen", dom.window.screen);
  vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("Element", dom.window.Element);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const module = {
    exports: {} as {
      createRoot: typeof import("@react-three/fiber").createRoot;
      BridgeProbe: () => import("react").ReactNode;
      CanvasProbe: import("react").ComponentType<Record<string, unknown>>;
      useState: unknown;
      useContext: unknown;
    },
  };
  new Function("require", "module", "exports", bundle.code)(
    require,
    module,
    module.exports,
  );
  const canvas = document.createElement("canvas");
  const hostReact = require("react");
  expect(module.exports.useState).toBe(hostReact.useState);
  expect(module.exports.useContext).toBe(hostReact.useContext);
  const renderer = {
    render() {},
    setPixelRatio() {},
    setSize() {},
    getPixelRatio: () => 1,
    xr: {
      isPresenting: false,
      addEventListener() {},
      removeEventListener() {},
    },
    shadowMap: {},
    domElement: canvas,
  };
  const root = module.exports.createRoot(canvas),
    created = vi.fn();
  try {
    await root.configure({
      gl: renderer as never,
      size: { width: 100, height: 100, top: 0, left: 0 },
      onCreated: created,
    });
    const store = root.render(
      require("react").createElement(module.exports.BridgeProbe),
    );
    await vi.waitFor(() => expect(created).toHaveBeenCalledOnce());
    expect(store.getState().internal.active).toBe(true);
    const bounds = {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      toJSON: () => ({}),
    };
    vi.spyOn(
      dom.window.HTMLElement.prototype,
      "getBoundingClientRect",
    ).mockReturnValue(bounds);
    class ResizeObserver {
      constructor(private callback: () => void) {}
      observe() {
        setTimeout(() => hostReact.act(() => this.callback()), 0);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserver);
    dom.window.ResizeObserver = ResizeObserver;
    const context = hostReact.createContext("unbridged"),
      hostRoot = require("react-dom/client").createRoot(
        document.createElement("div"),
      );
    const committed = vi.fn();
    try {
      await hostReact.act(async () =>
        hostRoot.render(
          hostReact.createElement(
            context.Provider,
            { value: "bridged-" },
            hostReact.createElement(module.exports.CanvasProbe, {
              renderer,
              onCreated: committed,
              context,
            }),
          ),
        ),
      );
      await vi.waitFor(() => expect(committed).toHaveBeenCalledOnce());
      expect(committed.mock.calls[0][0].scene.children[0].name).toBe(
        "bridged-host-state",
      );
    } finally {
      await hostReact.act(async () => hostRoot.unmount());
    }
  } finally {
    root.unmount();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
