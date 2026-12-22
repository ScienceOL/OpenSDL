import { describe, expect, it } from "vitest";
import type { OsdlDevice } from "../contract";
import {
  bundledAssetCacheKey,
  deviceModelCacheKey,
  deviceModelFormatBadge,
  normalizeRegistryHost,
  resolveBundledControlPlaneAsset,
  resolveBundledDeviceModelAsset,
  resolveBundledWorkerHostAsset,
  resolveDeviceModelFromDevice,
} from "./deviceModels";

function makeDevice(properties?: Record<string, unknown>): OsdlDevice {
  return {
    device_id: "gamma:elite-es66",
    device_type: "elite.es66",
    description: "Elite ES66 robot arm",
    online: true,
    actions: [],
    last_status: properties
      ? { device_id: "gamma:elite-es66", timestamp: 1, properties }
      : null,
  };
}

describe("deviceModels", () => {
  it("resolves explicit OpenSDL-Hub model_asset descriptors across glb, gltf, and usd", () => {
    for (const format of ["glb", "gltf", "usd"] as const) {
      const model = resolveDeviceModelFromDevice(
        makeDevice({
          model_asset: {
            namespace: "opensdl",
            name: "elite-es66-robot",
            version: "1.0.0",
            format,
          },
          model_registry: "hub.liyanlabs.com",
        }),
      );
      expect(model).toEqual({
        namespace: "opensdl",
        name: "elite-es66-robot",
        version: "1.0.0",
        format,
        registry: "hub.liyanlabs.com",
        manifestDigest: undefined,
        previewDigest: undefined,
      });
    }
  });

  it("falls back to simulation_asset and returns undefined when no model exists", () => {
    expect(resolveDeviceModelFromDevice(makeDevice())).toBeUndefined();
    expect(resolveDeviceModelFromDevice(makeDevice({}))).toBeUndefined();
    const simulated = resolveDeviceModelFromDevice(
      makeDevice({
        simulation_asset: {
          namespace: "opensdl",
          name: "thermal-cycler",
          version: "1.0.0",
        },
      }),
    );
    expect(simulated?.name).toBe("thermal-cycler");
    expect(simulated?.format).toBe("usd");
  });

  it("maps canonical unpinned opensdl device models to bundled PNG previews at each package's canonical version", () => {
    const model = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: {
          namespace: "opensdl",
          name: "orbbec-gemini-335",
          version: "1.0.0",
          format: "usd",
        },
      }),
    );
    expect(model).toBeDefined();
    expect(resolveBundledDeviceModelAsset(model!)).toBe(
      "models/orbbec-gemini-335.png",
    );
    for (const instrumentName of [
      "pipette",
      "syringe-pump",
      "heated-stirrer",
    ]) {
      for (const version of ["1.0.2", "1.1.0"]) {
        const canonicalInstrument = resolveDeviceModelFromDevice(
          makeDevice({
            model_asset: {
              namespace: "opensdl",
              name: instrumentName,
              version,
              format: "usd",
            },
          }),
        );
        expect(resolveBundledDeviceModelAsset(canonicalInstrument!)).toBe(
          `models/${instrumentName}.png`,
        );
        expect(deviceModelCacheKey(canonicalInstrument!)).toBe(
          bundledAssetCacheKey(`models/${instrumentName}.png`),
        );
      }
      const staleInstrument = resolveDeviceModelFromDevice(
        makeDevice({
          model_asset: {
            namespace: "opensdl",
            name: instrumentName,
            version: "1.0.0",
            format: "usd",
          },
        }),
      );
      expect(resolveBundledDeviceModelAsset(staleInstrument!)).toBeUndefined();
    }
    for (const version of ["1.0.0", "1.1.0"]) {
      const thermalCycler = resolveDeviceModelFromDevice(
        makeDevice({
          model_asset: {
            namespace: "opensdl",
            name: "thermal-cycler",
            version,
            format: "glb",
          },
        }),
      );
      expect(resolveBundledDeviceModelAsset(thermalCycler!)).toBe(
        "models/thermal-cycler.png",
      );
    }
    for (const hardwareName of [
      "elite-es66-robot",
      "prcxi-sc9300-workstation",
      "onvif-ptz-camera",
      "orbbec-gemini-335",
      "xyz-linear-stage",
    ]) {
      const pinnedHardware = resolveDeviceModelFromDevice(
        makeDevice({
          model_asset: {
            namespace: "opensdl",
            name: hardwareName,
            version: "1.0.0",
            format: "glb",
          },
        }),
      );
      expect(resolveBundledDeviceModelAsset(pinnedHardware!)).toBe(
        `models/${hardwareName}.png`,
      );
      const unbundledV110Hardware = resolveDeviceModelFromDevice(
        makeDevice({
          model_asset: {
            namespace: "opensdl",
            name: hardwareName,
            version: "1.1.0",
            format: "glb",
          },
        }),
      );
      expect(
        resolveBundledDeviceModelAsset(unbundledV110Hardware!),
      ).toBeUndefined();
    }
    const defaultRegistryModel = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: {
          namespace: "opensdl",
          name: "elite-es66-robot",
          version: "1.0.0",
          format: "glb",
        },
        model_registry: "hub.liyanlabs.com",
      }),
    );
    expect(resolveBundledDeviceModelAsset(defaultRegistryModel!)).toBe(
      "models/elite-es66-robot.png",
    );
    expect(deviceModelCacheKey(model!)).toBe(
      JSON.stringify(["bundled", "models/orbbec-gemini-335.png"]),
    );
    expect(
      deviceModelCacheKey({ ...model!, registry: "hub.liyanlabs.com" }),
    ).toBe(deviceModelCacheKey(model!));
    const nonBundled = {
      namespace: "opensdl",
      name: "custom-robot",
      version: "1.0.0",
      format: "glb" as const,
    };
    expect(deviceModelCacheKey(nonBundled, "hub.test.liyanlabs.com")).not.toBe(
      deviceModelCacheKey(
        { ...nonBundled, registry: "hub.liyanlabs.com" },
        "hub.test.liyanlabs.com",
      ),
    );
    expect(deviceModelCacheKey(nonBundled, "hub.test.liyanlabs.com")).not.toBe(
      deviceModelCacheKey(nonBundled, "hub.uat.liyanlabs.com"),
    );
    expect(
      deviceModelCacheKey(
        { ...nonBundled, registry: "HUB.LIYANLABS.COM:443" },
        "hub.liyanlabs.com",
      ),
    ).toBe(
      deviceModelCacheKey(
        { ...nonBundled, registry: "hub.liyanlabs.com" },
        "hub.liyanlabs.com",
      ),
    );
    expect(
      deviceModelCacheKey({
        ...model!,
        manifestDigest: "a|b",
        previewDigest: "c",
      }),
    ).not.toBe(
      deviceModelCacheKey({
        ...model!,
        manifestDigest: "a",
        previewDigest: "b|c",
      }),
    );
    expect(deviceModelFormatBadge("gltf")).toBe("glTF");
    expect(deviceModelFormatBadge("usd")).toBe("USD");
  });

  it("resolves OS-distinct bundled worker host PNG previews and falls back to linux when omitted", () => {
    expect(resolveBundledWorkerHostAsset("ubuntu")).toBe(
      "models/worker-host-ubuntu.png",
    );
    expect(resolveBundledWorkerHostAsset("windows")).toBe(
      "models/worker-host-windows.png",
    );
    expect(resolveBundledWorkerHostAsset("macos")).toBe(
      "models/worker-host-macos.png",
    );
    expect(resolveBundledWorkerHostAsset("linux")).toBe(
      "models/worker-host-linux.png",
    );
    expect(resolveBundledWorkerHostAsset(undefined)).toBe(
      "models/worker-host-linux.png",
    );
    expect(resolveBundledWorkerHostAsset()).toBe(
      "models/worker-host-linux.png",
    );
  });

  it("resolves the bundled control-plane server PNG preview asset", () => {
    expect(resolveBundledControlPlaneAsset()).toBe(
      "models/control-plane-server.png",
    );
    expect(bundledAssetCacheKey(resolveBundledControlPlaneAsset())).toBe(
      JSON.stringify(["bundled", "models/control-plane-server.png"]),
    );
  });

  it("normalizes default Hub registry casing and :443 so bundled previews and cache keys stay unified", () => {
    expect(normalizeRegistryHost("HUB.LIYANLABS.COM")).toBe(
      "hub.liyanlabs.com",
    );
    expect(normalizeRegistryHost("hub.liyanlabs.com:443")).toBe(
      "hub.liyanlabs.com",
    );
    expect(normalizeRegistryHost("HUB.LIYANLABS.COM:443")).toBe(
      "hub.liyanlabs.com",
    );
    expect(normalizeRegistryHost("HUB.CUSTOM.EXAMPLE:5000")).toBe(
      "hub.custom.example:5000",
    );

    const baseAsset = {
      namespace: "opensdl",
      name: "orbbec-gemini-335",
      version: "1.0.0",
      format: "usd",
    };
    const canonicalModel = resolveDeviceModelFromDevice(
      makeDevice({ model_asset: baseAsset }),
    );
    expect(canonicalModel).toBeDefined();

    for (const rawRegistry of [
      "HUB.LIYANLABS.COM",
      "hub.liyanlabs.com:443",
      "HUB.LIYANLABS.COM:443",
    ]) {
      const model = resolveDeviceModelFromDevice(
        makeDevice({
          model_asset: baseAsset,
          model_registry: rawRegistry,
        }),
      );
      expect(model?.registry).toBe("hub.liyanlabs.com");
      expect(resolveBundledDeviceModelAsset(model!)).toBe(
        "models/orbbec-gemini-335.png",
      );
      expect(deviceModelCacheKey(model!)).toBe(
        deviceModelCacheKey(canonicalModel!),
      );
      expect(
        resolveBundledDeviceModelAsset({
          ...canonicalModel!,
          registry: rawRegistry,
        }),
      ).toBe("models/orbbec-gemini-335.png");
      expect(
        deviceModelCacheKey({
          ...canonicalModel!,
          registry: rawRegistry,
        }),
      ).toBe(deviceModelCacheKey(canonicalModel!));
    }

    for (const badRegistry of [
      "",
      " hub.liyanlabs.com",
      "hub.liyanlabs.com ",
      "hub.liyanlabs.com/path",
      "hub.liyanlabs.com?x=1",
      "hub.liyanlabs.com#frag",
      "https://hub.liyanlabs.com",
      "hub.liyanlabs.com:0",
      "hub.liyanlabs.com:65536",
      "hub.liyanlabs.com:0443",
      "hub.liyanlabs.com:",
      "a".repeat(254),
    ]) {
      expect(normalizeRegistryHost(badRegistry)).toBeUndefined();
      expect(
        resolveDeviceModelFromDevice(
          makeDevice({ model_asset: baseAsset, model_registry: badRegistry }),
        ),
      ).toBeUndefined();
    }
  });

  it("bypasses bundled PNG previews for digest-pinned models, other versions, and custom registries", () => {
    const baseAsset = {
      namespace: "opensdl",
      name: "orbbec-gemini-335",
      version: "1.0.0",
      format: "usd",
    };
    const digestPinnedManifest = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: baseAsset,
        model_manifest_digest: "sha256:" + "a".repeat(64),
      }),
    );
    expect(
      resolveBundledDeviceModelAsset(digestPinnedManifest!),
    ).toBeUndefined();

    const digestPinnedPreview = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: baseAsset,
        model_preview_digest: "sha256:" + "b".repeat(64),
      }),
    );
    expect(
      resolveBundledDeviceModelAsset(digestPinnedPreview!),
    ).toBeUndefined();

    const newerVersion = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: { ...baseAsset, version: "2.0.0" },
      }),
    );
    expect(resolveBundledDeviceModelAsset(newerVersion!)).toBeUndefined();

    const customRegistry = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: baseAsset,
        model_registry: "hub.custom.example",
      }),
    );
    expect(resolveBundledDeviceModelAsset(customRegistry!)).toBeUndefined();

    const otherNamespace = resolveDeviceModelFromDevice(
      makeDevice({
        model_asset: { ...baseAsset, namespace: "custom" },
      }),
    );
    expect(resolveBundledDeviceModelAsset(otherNamespace!)).toBeUndefined();
  });

  it("fails closed when model_preview_digest or model_manifest_digest is malformed", () => {
    const baseAsset = {
      namespace: "opensdl",
      name: "orbbec-gemini-335",
      version: "1.0.0",
      format: "usd",
    };
    for (const badDigest of [
      "",
      "sha256:short",
      "sha256:" + "A".repeat(64),
      "sha256:" + "g".repeat(64),
      "sha256:" + "a".repeat(63),
      "sha256:" + "a".repeat(65),
      "md5:" + "a".repeat(64),
      123,
      null,
    ]) {
      expect(
        resolveDeviceModelFromDevice(
          makeDevice({
            model_asset: baseAsset,
            model_preview_digest: badDigest,
          }),
        ),
      ).toBeUndefined();
      expect(
        resolveDeviceModelFromDevice(
          makeDevice({
            model_asset: baseAsset,
            model_manifest_digest: badDigest,
          }),
        ),
      ).toBeUndefined();
    }
  });

  it("rejects invalid formats, traversal segments, control chars, whitespace, and URL metacharacters", () => {
    const tooLong = "a".repeat(129);
    for (const badAsset of [
      { namespace: "opensdl", name: "robot", version: "1.0.0", format: "obj" },
      { namespace: "opensdl", name: "robot", version: "1.0.0", format: "USD" },
      { namespace: "opensdl", name: "robot", version: "1.0.0" },
      { namespace: "..", name: "robot", version: "1.0.0", format: "glb" },
      { namespace: "../etc", name: "robot", version: "1.0.0", format: "glb" },
      { namespace: ".", name: "robot", version: "1.0.0", format: "glb" },
      { namespace: "", name: "robot", version: "1.0.0", format: "glb" },
      { namespace: "opensdl", name: tooLong, version: "1.0.0", format: "glb" },
      {
        namespace: " opensdl ",
        name: "robot",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad name",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad\tname",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad\nname",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad\x00name",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad\x1fname",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad\x7fname",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad\u0085name",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad?x=1",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "bad#frag",
        version: "1.0.0",
        format: "glb",
      },
      { namespace: "opensdl", name: "bad%2f", version: "1.0.0", format: "glb" },
      { namespace: "opensdl", name: "a/b", version: "1.0.0", format: "glb" },
      { namespace: "opensdl", name: "a\\b", version: "1.0.0", format: "glb" },
      {
        namespace: "https://evil.example",
        name: "robot",
        version: "1.0.0",
        format: "glb",
      },
      {
        namespace: "opensdl",
        name: "robot",
        version: "1.0?beta",
        format: "glb",
      },
    ]) {
      expect(
        resolveDeviceModelFromDevice(makeDevice({ model_asset: badAsset })),
      ).toBeUndefined();
    }
  });

  it("ignores non-object device properties without throwing", () => {
    for (const badProperties of [null, "raw", 42, true, ["a", "b"]]) {
      const device: OsdlDevice = {
        device_id: "gamma:bad",
        device_type: "robot",
        description: "Bad telemetry",
        online: true,
        actions: [],
        last_status: {
          device_id: "gamma:bad",
          timestamp: 1,
          properties: badProperties as unknown as Record<string, unknown>,
        },
      };
      expect(resolveDeviceModelFromDevice(device)).toBeUndefined();
    }
  });
});
