import { describe, expect, it } from "vitest";

import type { HubAssetVersion } from "../types/hub";
import {
  resolveSimulationAsset,
  resolveSimulationAssetUrl,
  summarizeSimulationDevices,
} from "./osdlSimulation";

const asset: HubAssetVersion = {
  namespace: "scienceol",
  name: "heater-dalong",
  display_name: "Dalong Heater",
  description: "A virtual heater preview.",
  tags: ["heater"],
  version: "1.0.0",
  manifest_digest: "sha256:asset",
  pull_reference: "hub.liyanlabs.com/scienceol/heater-dalong@sha256:asset",
  type: "instrument",
  source_format: "openusd",
  capabilities: ["visual", "simulation", "opensdl-device"],
  bindings: { device_types: ["simulation.heater"] },
  license_spdx: "CC-BY-4.0",
  preview: {
    media_type: "model/gltf-binary",
    digest: "sha256:preview",
    size: 1,
    url: "/hub-previews/preview.glb",
  },
  thumbnail: {
    media_type: "image/png",
    digest: "sha256:thumbnail",
    size: 1,
    url: "/hub-previews/thumbnail.png",
  },
};

const device = {
  device_id: "sim:lab-sim:heater-1",
  device_type: "simulation.heater",
  description: "Virtual heater",
  role: "heater",
  online: true,
  actions: [],
  last_status: null,
};

describe("simulation Hub asset helpers", () => {
  it("resolves a device-type binding from the manifest digest", () => {
    expect(resolveSimulationAsset(device, [asset])).toBeUndefined();
    expect(
      resolveSimulationAsset(
        {
          ...device,
          last_status: {
            device_id: device.device_id,
            timestamp: 1,
            properties: { model_manifest_digest: asset.manifest_digest },
          },
        },
        [asset],
      ),
    ).toEqual(asset);
  });

  it("resolves relative Hub previews against the backend origin", () => {
    expect(
      resolveSimulationAssetUrl(
        "/hub-previews/preview.glb",
        "https://lab.test/",
      ),
    ).toBe("https://lab.test/hub-previews/preview.glb");
    expect(
      resolveSimulationAssetUrl("hub-previews/preview.glb", "https://lab.test"),
    ).toBe("https://lab.test/hub-previews/preview.glb");
  });

  it("preserves absolute and browser-local asset URLs", () => {
    expect(
      resolveSimulationAssetUrl(
        "https://cdn.test/preview.glb",
        "https://lab.test",
      ),
    ).toBe("https://cdn.test/preview.glb");
    expect(
      resolveSimulationAssetUrl(
        "data:model/gltf-binary;base64,abc",
        "https://lab.test",
      ),
    ).toBe("data:model/gltf-binary;base64,abc");
  });

  it("counts online, active, and catalog-bound devices", () => {
    const devices = [
      {
        ...device,
        last_status: {
          device_id: device.device_id,
          timestamp: 0,
          properties: {
            running: true,
            model_manifest_digest: asset.manifest_digest,
            simulation_asset: {
              namespace: asset.namespace,
              name: asset.name,
              version: asset.version,
            },
          },
        },
      },
      {
        ...device,
        device_id: "sim:lab-sim:probe-1",
        device_type: "simulation.probe",
        online: false,
        last_status: {
          device_id: "sim:lab-sim:probe-1",
          timestamp: 0,
          properties: { running: false },
        },
      },
    ];

    expect(summarizeSimulationDevices(devices, [asset])).toEqual({
      total: 2,
      online: 1,
      active: 1,
      bound: 1,
    });
  });
});
