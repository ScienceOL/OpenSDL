import { describe, expect, it } from "vitest";
import { Euler, Matrix4, Vector3 } from "three";
import type { OsdlDevice } from "../contract";
import { projectSimulationDevices, resolveWorldPoses } from "./simulationWorld";

function device(
  id: string,
  properties: Record<string, unknown> = {},
  role = "heater",
): OsdlDevice {
  return {
    device_id: id,
    device_type: `simulation.${role}`,
    role,
    description: id,
    online: true,
    actions: [],
    last_status: {
      device_id: id,
      timestamp: 1,
      properties: { position: [0, 0, 0], rotation: [0, 0, 0], ...properties },
    },
  };
}

describe("simulation device projection", () => {
  it("reports declared runtime telemetry and leaves missing or malformed values unavailable", () => {
    expect(
      projectSimulationDevices([
        device("measured", { simulation_engine: "kinematic" }),
        device("missing"),
        device("invalid", { simulation_engine: 42 }),
      ]).map((entity) => entity.runtime),
    ).toEqual(["kinematic", null, null]);
  });
  it("classifies exact semantic roles without substring precedence", () => {
    const devices = [
      device("probe", {}, "temperature_sensor"),
      device("other", {}, "heater_probe"),
      { ...device("typed"), role: null, device_type: "simulation.stirrer" },
      device("arbitrary", {}, "__proto__"),
    ];
    expect(projectSimulationDevices(devices).map((item) => item.kind)).toEqual([
      "probe",
      "generic",
      "generic",
      "generic",
    ]);
  });

  it("composes a child pose independent of inventory order and omits entities with no placement", () => {
    const child = device("child", { position: [1, 0, 0], parent: "base" });
    const base = device("base", {
      position: [3, 2, 1],
      rotation: [0, Math.PI / 2, 0],
    });
    const unplaced = device("unplaced", { position: null });
    for (const inventory of [
      [child, base, unplaced],
      [base, unplaced, child],
    ]) {
      const entities = projectSimulationDevices(inventory);
      expect(entities).toHaveLength(2);
      const placed = entities.find((item) => item.id === "child")!;
      expect(placed.position[0]).toBeCloseTo(3);
      expect(placed.position[1]).toBeCloseTo(2);
      expect(placed.position[2]).toBeCloseTo(0);
    }
  });
  it("renders a primitive after clearing the declared runtime model binding", () => {
    const digests = {
      model_manifest_digest: "sha256:" + "a".repeat(64),
      model_preview_digest: "sha256:" + "b".repeat(64),
    };
    const cleared = {
      ...device("heater", digests),
      actions: [{ name: "clear_asset", description: "Clear" }],
    };
    const bound = {
      ...cleared,
      last_status: device("heater", {
        ...digests,
        simulation_asset: { namespace: "lab", name: "heater", version: "1" },
      }).last_status,
    };
    expect(projectSimulationDevices([bound])[0].asset).toEqual({
      identity: digests.model_manifest_digest,
      digest: digests.model_preview_digest,
    });
    expect(projectSimulationDevices([cleared])[0].asset).toBeNull();
  });

  it("preserves unavailable measurements and never infers running from speed", () => {
    const [missing, invalid, measured] = projectSimulationDevices([
      device("missing"),
      device("invalid", {
        temperature: NaN,
        target_temperature: Infinity,
        speed: "12",
      }),
      device("measured", {
        temperature: 0,
        target_temperature: 50,
        speed: 100,
        state: "closed",
      }),
    ]);
    expect(missing.temperature).toBeNull();
    expect(invalid).toMatchObject({
      temperature: null,
      targetTemperature: null,
      speed: null,
      valveOpen: null,
    });
    expect(measured).toMatchObject({
      temperature: 0,
      targetTemperature: 50,
      speed: 100,
      running: null,
      valveOpen: false,
    });
    expect(
      projectSimulationDevices([
        device("open", { state: "open", running: true }),
      ])[0],
    ).toMatchObject({ valveOpen: true, running: true });
  });

  it("matches Three.js XYZ Euler and Matrix4 rigid composition including gimbal lock", () => {
    const localPoses = new Map<
      string,
      {
        position: [number, number, number];
        rotation: [number, number, number];
        parent: string | null;
      }
    >([
      [
        "root",
        {
          position: [1.5, -0.75, 2.25],
          rotation: [0.35, -0.82, 1.14],
          parent: null,
        },
      ],
      [
        "arm",
        {
          position: [-0.4, 0.9, 0.3],
          rotation: [-1.1, 0.45, -0.6],
          parent: "root",
        },
      ],
      [
        "tip",
        {
          position: [0.2, -0.15, 0.55],
          rotation: [0.7, 0.25, -1.3],
          parent: "arm",
        },
      ],
      [
        "gimbalPos",
        {
          position: [0.1, 0.2, 0.3],
          rotation: [0.4, Math.PI / 2, -0.7],
          parent: null,
        },
      ],
      [
        "gimbalNeg",
        {
          position: [-0.2, 0.4, -0.6],
          rotation: [-0.5, -Math.PI / 2, 0.9],
          parent: null,
        },
      ],
    ]);

    const resolved = resolveWorldPoses(localPoses);
    const threeWorld = (id: string): Matrix4 => {
      const pose = localPoses.get(id)!;
      const matrix = new Matrix4().makeRotationFromEuler(
        new Euler(...pose.rotation),
      );
      matrix.setPosition(...pose.position);
      if (pose.parent !== null) {
        matrix.premultiply(threeWorld(pose.parent));
      }
      return matrix;
    };

    for (const id of localPoses.keys()) {
      const actual = resolved(id)!;
      const expectedMatrix = threeWorld(id);
      const expectedPosition = new Vector3().setFromMatrixPosition(
        expectedMatrix,
      );
      const expectedRotation = new Euler().setFromRotationMatrix(
        expectedMatrix,
      );
      expect(actual.position[0]).toBeCloseTo(expectedPosition.x, 10);
      expect(actual.position[1]).toBeCloseTo(expectedPosition.y, 10);
      expect(actual.position[2]).toBeCloseTo(expectedPosition.z, 10);
      expect(actual.rotation[0]).toBeCloseTo(expectedRotation.x, 10);
      expect(actual.rotation[1]).toBeCloseTo(expectedRotation.y, 10);
      expect(actual.rotation[2]).toBeCloseTo(expectedRotation.z, 10);
    }
  });
});
