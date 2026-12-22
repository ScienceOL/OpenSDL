// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HUB_PRESETS,
  getDefaultHubOrigin,
  getHubOrigin,
  hubOriginHost,
  hubService,
  setActiveHubOrigin,
  setHubOrigin,
  subscribeHubOrigin,
  useHubOrigin,
} from "./hubService";
import {
  STUDIO_516_BREADBOARD_HEIGHT_M,
  STUDIO_516_WORKBENCH,
  builtinRooms,
  defaultRoom,
  environmentReference,
  resolveBuiltinRoom,
  selectPrimaryBench,
  starterRoom,
  studio516Room,
} from "../core/environmentAsset";
import type { HubAssetVersion } from "../types/hub";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hubService reactive origin", () => {
  it("tracks channel default, switches active origin, notifies subscribers, and resets on abort", () => {
    const lifetime = new AbortController();
    const listener = vi.fn();
    const unsubscribe = subscribeHubOrigin(listener);
    try {
      setHubOrigin("https://hub.test.liyanlabs.com/", lifetime.signal);
      expect(getDefaultHubOrigin()).toBe("https://hub.test.liyanlabs.com");
      expect(getHubOrigin()).toBe("https://hub.test.liyanlabs.com");
      expect(hubOriginHost()).toBe("hub.test.liyanlabs.com");
      expect(listener).toHaveBeenCalledTimes(1);

      setActiveHubOrigin("https://hub.liyanlabs.com/");
      expect(getDefaultHubOrigin()).toBe("https://hub.test.liyanlabs.com");
      expect(getHubOrigin()).toBe("https://hub.liyanlabs.com");
      expect(hubOriginHost()).toBe("hub.liyanlabs.com");
      expect(listener).toHaveBeenCalledTimes(2);

      setActiveHubOrigin("https://hub.liyanlabs.com");
      expect(listener).toHaveBeenCalledTimes(2);

      setActiveHubOrigin(null);
      expect(getHubOrigin()).toBe("https://hub.test.liyanlabs.com");
      expect(listener).toHaveBeenCalledTimes(3);

      lifetime.abort();
      expect(getHubOrigin()).toBe("");
      expect(getDefaultHubOrigin()).toBe("");
      expect(listener).toHaveBeenCalledTimes(4);
    } finally {
      unsubscribe();
      lifetime.abort();
    }
  });

  it("updates React consumers via useHubOrigin and routes hubService requests to the active origin", async () => {
    const lifetime = new AbortController();
    const container = document.createElement("div");
    const root = createRoot(container);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ items: [] }),
    } as Response);

    function Probe() {
      return createElement("span", null, useHubOrigin());
    }

    try {
      setHubOrigin("https://hub.test.liyanlabs.com", lifetime.signal);
      await act(() => root.render(createElement(Probe)));
      expect(container.textContent).toBe("https://hub.test.liyanlabs.com");

      await act(() => {
        setActiveHubOrigin("https://hub.liyanlabs.com");
      });
      expect(container.textContent).toBe("https://hub.liyanlabs.com");

      await hubService.list({ capability: "visual" }, lifetime.signal);
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://hub.liyanlabs.com/api/v1/assets?capability=visual",
        expect.objectContaining({ method: "GET", credentials: "omit" }),
      );
      expect(HUB_PRESETS.map((preset) => preset.origin)).toEqual([
        "https://hub.liyanlabs.com",
        "https://hub.test.liyanlabs.com",
        "https://hub.uat.liyanlabs.com",
      ]);
      expect(hubOriginHost("http://localhost:8080")).toBe("localhost:8080");
    } finally {
      await act(() => root.unmount());
      lifetime.abort();
    }
  });
});

describe("environmentAsset builtins and Hub-pinned references", () => {
  it("resolves Studio 516 as defaultRoom alongside starterRoom", () => {
    expect(defaultRoom).toBe(studio516Room);
    expect(builtinRooms).toEqual([studio516Room, starterRoom]);
    expect(resolveBuiltinRoom(studio516Room.ref)).toBe(studio516Room);
    expect(resolveBuiltinRoom(starterRoom.ref)).toBe(starterRoom);
    expect(resolveBuiltinRoom("builtin/missing:1.0.0@sha256:00")).toBeNull();
    expect(studio516Room.layout.benches).toHaveLength(2);
    expect(STUDIO_516_BREADBOARD_HEIGHT_M).toBe(0.014);
    expect(selectPrimaryBench(studio516Room.layout)).toEqual(
      STUDIO_516_WORKBENCH,
    );
    expect(selectPrimaryBench(null)).toBe(STUDIO_516_WORKBENCH);
  });

  it("preserves registry host from pull_reference and falls back to bare reference", () => {
    const baseAsset = {
      namespace: "opensdl",
      name: "weighing-laboratory",
      version: "1.2.0",
      manifest_digest: "sha256:" + "a".repeat(64),
      pull_reference:
        "hub.liyanlabs.com/opensdl/weighing-laboratory@sha256:" +
        "a".repeat(64),
    } as HubAssetVersion;

    expect(environmentReference(baseAsset)).toBe(
      `hub.liyanlabs.com/opensdl/weighing-laboratory:1.2.0@sha256:${"a".repeat(64)}`,
    );
    expect(
      environmentReference({
        ...baseAsset,
        pull_reference: "opensdl/weighing-laboratory@sha256:" + "a".repeat(64),
      }),
    ).toBe(`opensdl/weighing-laboratory:1.2.0@sha256:${"a".repeat(64)}`);
  });
});
