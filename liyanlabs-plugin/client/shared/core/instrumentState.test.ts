import { describe, it, expect } from "vitest";
import {
  applyInstrumentObservation,
  reconcileInstrumentSnapshot,
} from "./instrumentState";
import type { OsdlDevicesResponse } from "../contract";
const state = (revision: number, run_id = "one") => ({
  schema_version: 2,
  model_id: "balance",
  run_id,
  revision,
  time_s: 0,
  motion: {},
  values: { mass_g: 18.4 },
});
const current: OsdlDevicesResponse = {
  devices: [
    {
      device_id: "balance",
      device_type: "simulation.analytical_balance",
      description: "",
      online: true,
      actions: [],
      last_status: {
        device_id: "balance",
        timestamp: 10,
        properties: { model_state: state(5), model_manifest_digest: "digest" },
      },
    },
  ],
};
describe("instrument observations", () => {
  it("accepts later inventory telemetry after a command observation", () => {
    const afterCommand = applyInstrumentObservation(current, {
      device_id: "balance",
      timestamp: 11,
      properties: { model_state: state(6) },
    })!;
    const inventory = structuredClone(current);
    inventory.devices[0].last_status!.timestamp = 12;
    inventory.devices[0].last_status!.properties = { model_state: state(7) };
    expect(
      reconcileInstrumentSnapshot(afterCommand, inventory).devices[0],
    ).toEqual(inventory.devices[0]);
  });

  it("reconciles a late poll without rewinding a live observation or retaining removed devices", () => {
    const stale = structuredClone(current);
    stale.devices[0].last_status!.properties = { model_state: state(3) };
    stale.devices[0].description = "fresh metadata";
    const merged = reconcileInstrumentSnapshot(current, stale);
    expect(merged.devices[0].description).toBe("fresh metadata");
    expect(merged.devices[0].last_status).toBe(current.devices[0].last_status);
    expect(
      reconcileInstrumentSnapshot(current, { ...stale, devices: [] }).devices,
    ).toEqual([]);
    const restarted = structuredClone(stale);
    restarted.devices[0].last_status!.timestamp = 11;
    restarted.devices[0].last_status!.properties = {
      model_state: state(0, "new run"),
    };
    expect(reconcileInstrumentSnapshot(current, restarted).devices[0]).toEqual(
      restarted.devices[0],
    );
  });
  it("updates only newer confirmed state and preserves package binding", () => {
    const updated = applyInstrumentObservation(current, {
      device_id: "balance",
      timestamp: 11,
      properties: { model_state: state(6) },
    })!;
    expect(updated.devices[0].last_status?.properties).toEqual({
      model_state: state(6),
      model_manifest_digest: "digest",
    });
    expect(
      applyInstrumentObservation(updated, {
        device_id: "balance",
        timestamp: 10,
        properties: { model_state: state(7) },
      }),
    ).toBe(updated);
    expect(
      applyInstrumentObservation(updated, {
        device_id: "balance",
        timestamp: 12,
        properties: { model_state: state(4) },
      }),
    ).toBe(updated);
  });
  it("allows the revision to restart only in a new runtime generation", () => {
    const restarted = applyInstrumentObservation(current, {
      device_id: "balance",
      timestamp: 11,
      properties: { model_state: state(0, "two") },
    })!;
    expect(restarted.devices[0].last_status?.properties).toMatchObject({
      model_state: state(0, "two"),
    });
  });

  it("returns the exact previous snapshot reference when devices, cameras, workers, and metadata are unchanged", () => {
    const previous: OsdlDevicesResponse = {
      profile_id: "lab-1",
      devices: [
        structuredClone(current.devices[0]),
        {
          device_id: "heater",
          device_type: "heater",
          description: "Heater",
          online: true,
          actions: [],
          last_status: {
            device_id: "heater",
            timestamp: 20,
            properties: { temperature_c: 37 },
          },
        },
      ],
      cameras: [{ id: "cam131", description: "Bench camera" }],
      workers: [
        {
          id: "gamma",
          available: true,
          os: "ubuntu",
          cpu_percent: 12,
          memory_used_bytes: 1024,
          memory_total_bytes: 4096,
        },
      ],
    };
    const identicalIncoming = structuredClone(previous);
    const sameSnapshot = reconcileInstrumentSnapshot(
      previous,
      identicalIncoming,
    );
    expect(sameSnapshot).toBe(previous);

    const partialChangeIncoming = structuredClone(previous);
    partialChangeIncoming.devices[1].last_status!.properties = {
      temperature_c: 42,
    };
    const updatedSnapshot = reconcileInstrumentSnapshot(
      previous,
      partialChangeIncoming,
    );
    expect(updatedSnapshot).not.toBe(previous);
    expect(updatedSnapshot.devices[0]).toBe(previous.devices[0]);
    expect(updatedSnapshot.devices[1]).not.toBe(previous.devices[1]);
    expect(updatedSnapshot.devices[1]).toEqual(
      partialChangeIncoming.devices[1],
    );
    expect(updatedSnapshot.devices[1].actions).toBe(
      previous.devices[1].actions,
    );
    expect(updatedSnapshot.cameras).toBe(previous.cameras);
    expect(updatedSnapshot.workers).toBe(previous.workers);
  });
});
