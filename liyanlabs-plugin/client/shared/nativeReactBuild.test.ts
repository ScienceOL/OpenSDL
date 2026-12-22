// @vitest-environment node
import { createRequire } from "node:module";
import { fileURLToPath, URL as FileURL } from "node:url";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("renders native React elements with distinct exports and host hook identity", async () => {
  const toolRoot = fileURLToPath(
    new FileURL("../", import.meta.url),
  );
  vi.stubEnv("OPENSDL_ESBUILD_ROOT", toolRoot);
  const { bundleClientEntry } = await import("../build.mjs");
  const bundle = await bundleClientEntry(
    "client/shared/__fixtures__/nativeReactBoundary.ts",
    ["react"],
    "native",
  );
  const require = createRequire(`${toolRoot}/package.json`);
  const module = {
    exports: {} as typeof import("./__fixtures__/nativeReactBoundary"),
  };
  new Function("require", "module", "exports", bundle.code)(
    (name: string) => {
      if (name !== "react") throw new Error(`Unexpected import ${name}`);
      return React;
    },
    module,
    module.exports,
  );
  expect(module.exports.useState).toBe(React.useState);
  const dom = new (require("jsdom").JSDOM)(
    "<!doctype html><html><body></body></html>",
  );
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(React.createElement(module.exports.NativeBoundaryProbe)),
    );
    expect(container.textContent).toBe("native host state");
  } finally {
    await act(() => root.unmount());
  }
});
