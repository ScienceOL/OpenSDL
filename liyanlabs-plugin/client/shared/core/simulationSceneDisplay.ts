import type { ModelState } from "@opensdl/instrument-model/contract";
export const SIMULATION_SCENE_MAX_ENTITIES = 64;
import {
  localInstrumentId,
  resolveWorldPoses,
  type SimulationEntity,
  type SimulationEntityKind,
} from "./simulationWorld";
import type { SceneInstrument, SimulationEnvironment } from "./sceneEdits";
export interface SimulationDisplayEntity {
  id: string;
  label: string;
  kind: SimulationEntityKind;
  position: [number, number, number];
  rotation: [number, number, number];
  parent: string | null;
  online: boolean;
  running: boolean | null;
  temperature: number | null;
  targetTemperature: number | null;
  speed: number | null;
  valveOpen: boolean | null;
}
export function instrumentName(
  t: import("i18next").TFunction,
  entity: Pick<SimulationDisplayEntity, "id" | "label">,
) {
  const name = entity.id.split(":").pop()?.replace(/-\d+$/, "");
  return t("capsule.simulation.instruments." + name, {
    defaultValue: entity.label,
  });
}
export type ChannelTransition = Record<string, Transition>;
export type Transition =
  | { kind: "instant" }
  | { kind: "linear"; duration_s: number }
  | { kind: "continuous"; speed_per_s: number; stop_at: number | null };
export interface SimulationSceneEntity extends SimulationDisplayEntity {
  conditions: string[];
  modelState: ModelState | null;
  transition: ChannelTransition | null;
  asset: { identity: string; digest: string; url?: string } | null;
}
export const SIMULATION_CAMERA_VIEWS = [
  "overview",
  "workbench",
  "front",
  "top",
  "focus",
] as const;
export type SimulationCameraView = (typeof SIMULATION_CAMERA_VIEWS)[number];

/** The mobile frame receives display fields only. The projection itself is shared with Desktop. */
export function projectSimulationScene(
  entities: SimulationEntity[],
  editing?: SimulationEnvironment | null,
): SimulationSceneEntity[] {
  const edits = editing && new Map(editing.instruments.map((i) => [i.id, i]));
  return entities.flatMap(
    ({ device: _device, runtime: _runtime, ...scene }) => {
      if (!edits) return [scene];
      const item = edits.get(localInstrumentId(scene.id));
      if (!item) return [];
      return [
        item.parent
          ? scene
          : { ...scene, position: item.position, rotation: item.rotation },
      ];
    },
  );
}

/** Saved geometry has no live device authority or measurements. */
export function projectSavedSimulationScene(
  instruments: SceneInstrument[],
  previews?: Record<string, string>,
  draftPreviews?: Record<string, { digest?: string; url?: string }>,
): SimulationSceneEntity[] {
  const worldPose = resolveWorldPoses(
    new Map(instruments.map((item) => [item.id, item])),
  );
  return instruments.flatMap((item) => {
    const pose = worldPose(item.id);
    if (!pose) return [];
    const identity = item.asset.slice(item.asset.lastIndexOf("@") + 1);
    const draftPreview = draftPreviews?.[identity];
    const runnerDigest = previews?.[identity];
    const asset =
      draftPreview?.digest && draftPreview?.url
        ? { identity, digest: draftPreview.digest, url: draftPreview.url }
        : runnerDigest
          ? { identity, digest: runnerDigest }
          : draftPreview?.digest
            ? { identity, digest: draftPreview.digest }
            : null;
    return [
      {
        ...pose,
        id: item.id,
        label: item.id,
        kind: "generic",
        asset,
        online: false,
        running: null,
        temperature: null,
        targetTemperature: null,
        speed: null,
        valveOpen: null,
        conditions: [],
        modelState: null,
        transition: null,
      },
    ];
  });
}
