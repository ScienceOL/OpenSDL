import { studio516Room } from "../../../shared/core/environmentAsset";
import type { StudioBounds, Vec3Tuple } from "./studioConfig";

export const STUDIO_516_DIMENSIONS = {
  width: 5.55,
  depth: 1.5,
  surfaceY: 0.86,
  countertopThickness: 0.032,
  plinthHeight: 0.095,
  bayCount: 10,
  min: [-2.775, 0, -1.5] as Vec3Tuple,
  max: [2.775, 0.86, 0] as Vec3Tuple,
  center: [0, 0.43, -0.75] as Vec3Tuple,
  breadboard: {
    center: [1.675, 0.867, -0.33] as Vec3Tuple,
    size: [0.8, 0.014, 0.65] as Vec3Tuple,
    topY: 0.874,
    pitchMm: 25,
  },
  teachPendant: {
    position: [1.31, 0.874, -0.14] as Vec3Tuple,
  },
  rearRailZ: -1.46,
  dripChannelProudHeight: 0.0006,
} as const;

export const STUDIO_516_ROOM_BOUNDS: StudioBounds = {
  min: [...studio516Room.layout.bounds.min],
  max: [...studio516Room.layout.bounds.max],
};
