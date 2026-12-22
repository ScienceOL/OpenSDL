import { describe, expect, it } from "vitest";
import { buildLiveLabTwinEntities } from "./liveLabSimulation";
import { projectSimulationDevices } from "./simulationWorld";
import { projectSimulationScene } from "./simulationSceneDisplay";
import {
  SIMULATION_SCENE_VERSION,
  parseSimulationSceneSnapshot,
  parseSimulationSceneEvent,
  serializeBoundedSimulationSceneSnapshot,
  serializeSimulationSceneSnapshot,
  SIMULATION_SCENE_MAX_ENTITIES,
  type SimulationSceneSnapshot,
} from "./simulationSceneBridge";

const snapshot = (): SimulationSceneSnapshot => ({
  version: SIMULATION_SCENE_VERSION,
  type: "snapshot",
  frameId: "frame-1",
  entities: [
    {
      id: "sim:one",
      label: "Heater",
      kind: "heater",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      parent: null,
      transition: null,
      online: true,
      running: false,
      temperature: null,
      targetTemperature: null,
      speed: null,
      valveOpen: null,
      conditions: [],
      modelState: null,
      asset: null,
    },
  ],
  selectedId: null,
  available: true,
  language: "en",
  dark: false,
  reducedMotion: true,
  view: "overview",
  viewRevision: 0,
  showGrid: false,
});
describe("display-only scene bridge", () => {
  it("round trips missing measurements without inventing zero and accepts no selection", () => {
    const frame = snapshot();
    expect(
      parseSimulationSceneSnapshot(serializeSimulationSceneSnapshot(frame)!),
    ).toEqual(frame);
    expect(
      parseSimulationSceneSnapshot(
        JSON.stringify({ ...frame, selectedId: "sim:missing" }),
      ),
    ).toBeNull();
    const { selectedId: _, ...absent } = frame;
    expect(parseSimulationSceneSnapshot(JSON.stringify(absent))).toBeNull();
  });
  it("rejects malformed, nonfinite, unknown and oversized display input", () => {
    for (const value of [
      null,
      "0",
      { type: "snapshot", entities: [{ position: [null, 0, 0] }] },
      { ...snapshot(), auth: "secret" },
      {
        ...snapshot(),
        entities: Array.from(
          { length: SIMULATION_SCENE_MAX_ENTITIES + 1 },
          (_, i) => ({ ...snapshot().entities[0], id: `sim:${i}` }),
        ),
      },
      {
        ...snapshot(),
        entities: [snapshot().entities[0], snapshot().entities[0]],
      },
    ])
      expect(parseSimulationSceneSnapshot(JSON.stringify(value))).toBeNull();
    expect(
      parseSimulationSceneSnapshot(
        JSON.stringify(snapshot()).replace("[0,0,0]", "[1e999,0,0]"),
      ),
    ).toBeNull();
    expect(parseSimulationSceneSnapshot(" ".repeat(131073))).toBeNull();
    expect(
      serializeSimulationSceneSnapshot({
        ...snapshot(),
        entities: [{ ...snapshot().entities[0], temperature: NaN }],
      }),
    ).toBeNull();
  });
  it("accepts only versioned ready, select and closed rendering error events", () => {
    expect(parseSimulationSceneEvent('{"type":"command"}')).toBeNull();
    for (const event of [
      { version: SIMULATION_SCENE_VERSION, type: "ready", frameId: "a" },
      {
        version: SIMULATION_SCENE_VERSION,
        type: "select",
        frameId: "a",
        deviceId: "sim:one",
      },
      {
        version: SIMULATION_SCENE_VERSION,
        type: "error",
        frameId: "a",
        code: "render-failed",
      },
    ])
      expect(parseSimulationSceneEvent(JSON.stringify(event))).toEqual(event);
    expect(
      parseSimulationSceneEvent(
        JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          type: "select",
          frameId: "a",
          deviceId: null,
        }),
      ),
    ).toBeNull();
    expect(
      parseSimulationSceneEvent(
        JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          type: "error",
          frameId: "a",
          code: "eval",
          script: "x",
        }),
      ),
    ).toBeNull();
  });
  it("projects an explicit display allowlist, preserving unavailable binding identity", () => {
    const entities = projectSimulationDevices([
      {
        device_id: "sim:one",
        device_type: "simulation.heater",
        description: "Heater",
        online: true,
        actions: [{ name: "reset", description: "private" }],
        last_status: {
          device_id: "sim:one",
          timestamp: 1,
          properties: {
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            secret: "hidden",
            simulation_asset: {
              namespace: "lab",
              name: "heater",
              version: "1",
            },
          },
        },
      },
    ]);
    const display = projectSimulationScene(entities);
    expect(display[0].asset).toBeNull();
    expect(JSON.stringify(display)).not.toMatch(
      /device_type|actions|private|secret|timestamp|runtime/,
    );
    expect(Object.keys(display[0]).sort()).toEqual(
      Object.keys(snapshot().entities[0]).sort(),
    );
  });
  it("sends manifest and GLB digests and rejects URLs in bound assets", () => {
    const entities = projectSimulationDevices([
      {
        device_id: "sim:one",
        device_type: "simulation.heater",
        description: "Heater",
        online: true,
        actions: [],
        last_status: {
          device_id: "sim:one",
          timestamp: 1,
          properties: {
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            model_registry: "hub.example",
            simulation_asset: { namespace: "lab", name: "heater" },
            model_manifest_digest: "sha256:" + "a".repeat(64),
            model_preview_digest: "sha256:" + "b".repeat(64),
          },
        },
      },
    ]);
    const asset = {
      namespace: "lab",
      name: "heater",
      version: "1",
      display_name: "Heater",
      description: "Unused metadata",
      tags: [],
      manifest_digest: "sha256:" + "a".repeat(64),
      pull_reference: "private source reference",
      type: "instrument" as const,
      source_format: "gltf" as const,
      capabilities: ["visual" as const],
      bindings: { device_types: ["simulation.heater"] },
      license_spdx: "MIT",
      preview: {
        url: "/heater.glb",
        size: 1,
        digest: "sha256:" + "b".repeat(64),
        media_type: "model/gltf-binary",
      },
      thumbnail: {
        url: "/heater.png",
        size: 1,
        digest: "sha256:" + "b".repeat(64),
        media_type: "image/png",
      },
    };
    const projected = projectSimulationScene(entities);
    expect(projected[0].asset).toEqual({
      identity: asset.manifest_digest,
      digest: asset.preview.digest,
    });
    expect(JSON.stringify(projected)).not.toMatch(
      /private|Unused|bindings|manifest_digest|thumbnail|capabilities/,
    );
    for (const url of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,script",
      "https://user:secret@example.com/model.glb",
    ]) {
      expect(
        parseSimulationSceneSnapshot(
          JSON.stringify({
            ...snapshot(),
            entities: [
              {
                ...snapshot().entities[0],
                asset: {
                  identity: asset.manifest_digest,
                  digest: asset.preview.digest,
                  url,
                },
              },
            ],
          }),
        ),
      ).toBeNull();
    }
  });
});

it("rejects preview playback controls and an unversioned snapshot", () => {
  expect(
    parseSimulationSceneSnapshot(
      JSON.stringify({ ...snapshot(), previewPlaying: true }),
    ),
  ).toBeNull();
  expect(
    parseSimulationSceneSnapshot(JSON.stringify({ ...snapshot(), version: 1 })),
  ).toBeNull();
});

it("rejects V3 snapshots and move events at the V4 bridge boundary", () => {
  expect(
    parseSimulationSceneSnapshot(
      JSON.stringify({ ...snapshot(), version: 3, placementEnabled: true }),
    ),
  ).toBeNull();
  expect(
    parseSimulationSceneEvent(
      JSON.stringify({
        version: 3,
        frameId: "frame-1",
        type: "move",
        deviceId: "sim:one",
        position: [0, 0, 0],
      }),
    ),
  ).toBeNull();
});

it("round-trips liveTwins including omitted optional fields, allows selecting a twin, and rejects duplicates or NaN telemetry", () => {
  const liveTwins = buildLiveLabTwinEntities([
    {
      device_id: "gamma:elite-es66",
      device_type: "elite.es66",
      description: "Elite ES66",
      online: true,
      actions: [],
      last_status: {
        device_id: "gamma:elite-es66",
        timestamp: 100,
        properties: {
          joint_1_rad: 0.1,
          joint_2_rad: -0.2,
          running: true,
        },
      },
    },
    {
      device_id: "standalone-sensor",
      device_type: "custom.sensor",
      description: "Standalone Sensor",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);
  const standalone = liveTwins.find((twin) => twin.id === "standalone-sensor")!;
  expect("workerId" in standalone).toBe(false);
  expect("hubModelHint" in standalone).toBe(false);

  const frame: SimulationSceneSnapshot = {
    ...snapshot(),
    liveTwins,
    selectedId: "gamma:elite-es66",
  };
  const serialized = serializeSimulationSceneSnapshot(frame);
  expect(serialized).not.toBeNull();
  expect(parseSimulationSceneSnapshot(serialized!)).toEqual(frame);

  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      liveTwins: [{ ...liveTwins[0], id: "sim:one" }],
    }),
  ).not.toBeNull();

  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      liveTwins: [liveTwins[0], liveTwins[0]],
    }),
  ).toBeNull();

  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      liveTwins: [
        {
          ...liveTwins[0],
          telemetry: { ...liveTwins[0].telemetry, temperatureC: Number.NaN },
        },
      ],
    }),
  ).toBeNull();

  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      liveTwins: [
        {
          ...liveTwins[0],
          telemetry: {
            ...liveTwins[0].telemetry,
            axisMm: { x: Number.NaN },
          },
        },
      ],
    }),
  ).toBeNull();
});

it("bounds liveTwins count, deduplicates twin IDs, and shrinks oversized frames without dropping simulation entities", () => {
  const manyTwins = buildLiveLabTwinEntities(
    Array.from({ length: SIMULATION_SCENE_MAX_ENTITIES + 6 }, (_, index) => ({
      device_id: `gamma:sensor-${index}`,
      device_type: "custom.sensor",
      description: `Sensor ${index}`,
      online: true,
      actions: [],
      last_status: null,
    })),
  );
  const selectedPastCap = manyTwins[SIMULATION_SCENE_MAX_ENTITIES + 3].id;
  const boundedCapText = serializeBoundedSimulationSceneSnapshot({
    ...snapshot(),
    liveTwins: [manyTwins[0], ...manyTwins],
    selectedId: selectedPastCap,
  });
  expect(boundedCapText).not.toBeNull();
  const boundedCap = parseSimulationSceneSnapshot(boundedCapText!)!;
  expect(boundedCap.liveTwins).toHaveLength(SIMULATION_SCENE_MAX_ENTITIES);
  expect(boundedCap.selectedId).toBe(selectedPastCap);
  expect(
    boundedCap.liveTwins?.some((twin) => twin.id === selectedPastCap),
  ).toBe(true);

  const largeTwins = manyTwins
    .slice(0, SIMULATION_SCENE_MAX_ENTITIES)
    .map((twin, index) => ({
      ...twin,
      label: `${twin.label} ${"x".repeat(1900)}`,
      liveDeviceIds: Array.from(
        { length: 20 },
        (_, memberIndex) =>
          `gamma:cluster:node-${index}:device-${memberIndex}-${"y".repeat(64)}`,
      ),
    }));
  const oversizedText = serializeBoundedSimulationSceneSnapshot({
    ...snapshot(),
    liveTwins: largeTwins,
    selectedId: largeTwins[largeTwins.length - 1].id,
  });
  expect(oversizedText).not.toBeNull();
  expect(oversizedText!.length).toBeLessThanOrEqual(131072);
  const oversized = parseSimulationSceneSnapshot(oversizedText!)!;
  expect(oversized.entities).toEqual(snapshot().entities);
  expect(oversized.liveTwins?.length ?? 0).toBeLessThan(largeTwins.length);
  expect(oversized.selectedId).toBeNull();
});

it("validates selectedSource membership, forwards select source, and isolates individually malformed liveTwins", () => {
  const validTwins = buildLiveLabTwinEntities([
    {
      device_id: "sim:one",
      device_type: "jialeme.qpcr",
      description: "Colliding Twin",
      online: true,
      actions: [],
      last_status: null,
    },
    {
      device_id: "gamma:sensor-tail",
      device_type: "custom.sensor",
      description: "Trailing Valid Sensor",
      online: true,
      actions: [],
      last_status: null,
    },
  ]);
  const collidingTwin = validTwins.find((twin) => twin.id === "sim:one")!;
  const trailingTwin = validTwins.find(
    (twin) => twin.id === "gamma:sensor-tail",
  )!;

  const withSource = serializeSimulationSceneSnapshot({
    ...snapshot(),
    liveTwins: [collidingTwin],
    selectedId: "sim:one",
    selectedSource: "live-twin",
  });
  expect(withSource).not.toBeNull();
  expect(parseSimulationSceneSnapshot(withSource!)?.selectedSource).toBe(
    "live-twin",
  );

  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      liveTwins: [trailingTwin],
      selectedId: "sim:one",
      selectedSource: "live-twin",
    }),
  ).toBeNull();
  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      liveTwins: [trailingTwin],
      selectedId: "gamma:sensor-tail",
      selectedSource: "simulation",
    }),
  ).toBeNull();
  expect(
    serializeSimulationSceneSnapshot({
      ...snapshot(),
      selectedId: null,
      selectedSource: "live-twin",
    }),
  ).toBeNull();
  expect(
    parseSimulationSceneEvent(
      JSON.stringify({
        version: SIMULATION_SCENE_VERSION,
        frameId: "frame-1",
        type: "select",
        deviceId: "sim:one",
        source: "live-twin",
      }),
    ),
  ).toEqual({
    version: SIMULATION_SCENE_VERSION,
    frameId: "frame-1",
    type: "select",
    deviceId: "sim:one",
    source: "live-twin",
  });

  const oversizedLabelTwin = {
    ...collidingTwin,
    id: "gamma:oversized-label",
    label: "L".repeat(3000),
    deviceType: "T".repeat(700),
    telemetry: {
      ...collidingTwin.telemetry,
      statusText: "S".repeat(700),
    },
  };
  const nanTelemetryTwin = {
    ...collidingTwin,
    id: "gamma:nan-telemetry",
    telemetry: {
      ...collidingTwin.telemetry,
      temperatureC: Number.NaN,
    },
  };
  const sanitizedText = serializeBoundedSimulationSceneSnapshot({
    ...snapshot(),
    liveTwins: [nanTelemetryTwin, oversizedLabelTwin, trailingTwin],
    selectedId: "gamma:nan-telemetry",
    selectedSource: "live-twin",
  });
  expect(sanitizedText).not.toBeNull();
  const sanitized = parseSimulationSceneSnapshot(sanitizedText!)!;
  expect(sanitized.liveTwins?.map((twin) => twin.id)).toEqual([
    "gamma:oversized-label",
    "gamma:sensor-tail",
  ]);
  expect(sanitized.liveTwins?.[0].label.length).toBe(2048);
  expect(sanitized.liveTwins?.[0].deviceType.length).toBe(512);
  expect(sanitized.liveTwins?.[0].telemetry.statusText.length).toBe(512);
  expect(sanitized.selectedId).toBeNull();
  expect(sanitized.selectedSource).toBeNull();
});
