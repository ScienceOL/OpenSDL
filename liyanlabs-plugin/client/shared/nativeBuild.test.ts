// @vitest-environment node
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import type { ResourceProvider } from "@liyanlabs/plugin-sdk";
import { createTestToolAdapter } from "./__fixtures__/clientModuleContextFixture";
import type { OpenSDLContext } from "./runtime";
import type { OsdlDevicesResponse } from "./contract";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("preserves native resource await, failure recovery, and cancellation after lowering", async () => {
  vi.stubEnv(
    "OPENSDL_ESBUILD_ROOT",
    fileURLToPath(new URL("../", import.meta.url)),
  );
  const { bundleClientEntry } = await import("../build.mjs");
  const bundle = await bundleClientEntry(
    "client/shared/runtime.tsx",
    ["react"],
    "native",
  );
  const require = createRequire(
    fileURLToPath(new URL("../package.json", import.meta.url)),
  );
  const module = { exports: {} as typeof import("./runtime") };
  new Function("require", "module", "exports", bundle.code)(
    require,
    module,
    module.exports,
  );
  vi.useFakeTimers();
  let provider!: ResourceProvider<OsdlDevicesResponse>;
  let resolve!: (value: OsdlDevicesResponse) => void;
  const pending = new Promise<OsdlDevicesResponse>((done) => {
    resolve = done;
  });
  const failure = new Error("laboratory unavailable");
  const call = vi
    .fn()
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(failure)
    .mockResolvedValue({ devices: [] });
  module.exports.registerResources({
    resources: {
      register(value: ResourceProvider<OsdlDevicesResponse>) {
        provider = value;
      },
    },
    ...createTestToolAdapter(call),
  } as unknown as OpenSDLContext);
  const controller = new AbortController();
  const resource = provider.open(module.exports.deviceAddress, {
    signal: controller.signal,
  });
  const iterator = resource[Symbol.asyncIterator]();
  let settled = false;
  const first = iterator.next().then((value) => {
    settled = true;
    return value;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  resolve({ devices: [] });
  await expect(first).resolves.toEqual({
    done: false,
    value: { ok: true, value: { devices: [] } },
  });
  const second = iterator.next();
  await vi.advanceTimersByTimeAsync(5000);
  await expect(second).resolves.toEqual({
    done: false,
    value: { ok: false, error: failure },
  });
  const third = iterator.next();
  await vi.advanceTimersByTimeAsync(5000);
  await expect(third).resolves.toEqual({
    done: false,
    value: { ok: true, value: { devices: [] } },
  });
  const stopped = iterator.next();
  controller.abort();
  await expect(stopped).resolves.toEqual({ done: true, value: undefined });
  await vi.advanceTimersByTimeAsync(10000);
  expect(call).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});
