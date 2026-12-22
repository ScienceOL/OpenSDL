import {
  AgXToneMapping,
  SRGBColorSpace,
  type ColorSpace,
  type ToneMapping,
} from "three";
import {
  studio516Room,
  type RoomLayout,
} from "../../../shared/core/environmentAsset";

export type StudioPreset = "cycles" | "clean_lab" | "dark_showcase";
export type RenderQuality = "high" | "balanced" | "performance";

export type Vec3Tuple = [number, number, number];

export interface StudioBounds {
  min: Vec3Tuple;
  max: Vec3Tuple;
}

export interface StudioToneMappingConfig {
  toneMapping: ToneMapping;
  exposure: number;
  outputColorSpace: ColorSpace;
  environmentIntensity: number;
}

export interface StudioBackdropPalette {
  zenith: string;
  horizon: string;
  floor: string;
  floorRoughness: number;
  floorMetalness: number;
  background: string;
}

export interface StudioEnvironmentDomePalette {
  readonly ceiling: string;
  readonly horizon: string;
  readonly floorBounce: string;
}

export interface StudioSoftboxSpec {
  readonly id: string;
  readonly color: string;
  readonly intensity: number;
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly size: readonly [number, number];
  readonly shape: "radial" | "rect" | "strip";
  readonly feather: number;
}

export interface StudioLightSpec {
  color: string;
  intensity: number;
  direction: Vec3Tuple;
}

export interface StudioLightingRecipe {
  key: StudioLightSpec;
  fill: StudioLightSpec;
  rim: StudioLightSpec;
  hemisphere: {
    skyColor: string;
    groundColor: string;
    intensity: number;
  };
  shadowBias: number;
  shadowNormalBias: number;
  shadowRadius: number;
}

export interface StudioPresetConfig {
  preset: StudioPreset;
  dark: boolean;
  toneMapping: StudioToneMappingConfig;
  backdrop: StudioBackdropPalette;
  environmentDome: StudioEnvironmentDomePalette;
  softboxes: readonly StudioSoftboxSpec[];
  lighting: StudioLightingRecipe;
}

export interface FittedShadowFrustum {
  target: Vec3Tuple;
  keyPosition: Vec3Tuple;
  fillPosition: Vec3Tuple;
  rimPosition: Vec3Tuple;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
  spanRadius: number;
}

export interface CreviceGtaoBudget {
  readonly radius: number;
  readonly thickness: number;
  readonly samples: number;
  readonly pdSamples: number;
  readonly blendIntensity: number;
  readonly msaaSamples: number;
}

export interface QualityBudget {
  shadowMapSize: number;
  contactShadowResolution: number;
  contactShadowBlurScale: number;
  maxAnisotropy: number;
  envMapSize: number;
  creviceGtao: CreviceGtaoBudget | null;
}

export const DEFAULT_STUDIO_BOUNDS: StudioBounds = {
  min: [...studio516Room.layout.bounds.min],
  max: [...studio516Room.layout.bounds.max],
};

const STUDIO_TONE_MAPPING_BASE = {
  toneMapping: AgXToneMapping,
  outputColorSpace: SRGBColorSpace,
} as const;

const STUDIO_SHADOW_TUNING = {
  shadowBias: -0.0002,
  shadowNormalBias: 0.005,
  shadowRadius: 2.2,
} as const;

const HIGH_CREVICE_GTAO_BUDGET: CreviceGtaoBudget = {
  radius: 0.095,
  thickness: 0.045,
  samples: 12,
  pdSamples: 12,
  blendIntensity: 0.42,
  msaaSamples: 4,
};

const STUDIO_ENVIRONMENT_DOME_PALETTES: Readonly<
  Record<"light" | "dark", StudioEnvironmentDomePalette>
> = {
  light: {
    ceiling: "#98a4b2",
    horizon: "#7c8692",
    floorBounce: "#5b5955",
  },
  dark: {
    ceiling: "#475261",
    horizon: "#333c48",
    floorBounce: "#292a2c",
  },
};

const BASE_CYCLES_SOFTBOXES = [
  {
    id: "overhead_canopy",
    color: "#fffcf7",
    intensity: 2.1,
    position: [0.0, 9.8, -0.4],
    target: [0.0, 0.85, -0.65],
    size: [9.0, 5.6],
    shape: "radial",
    feather: 0.46,
  },
  {
    id: "overhead_spec_strip",
    color: "#ffffff",
    intensity: 4.8,
    position: [-0.8, 9.2, 2.2],
    target: [0.0, 0.9, -0.6],
    size: [11.0, 1.05],
    shape: "strip",
    feather: 0.22,
  },
  {
    id: "left_front_key",
    color: "#f8faff",
    intensity: 2.6,
    position: [-7.6, 5.2, 6.2],
    target: [0.0, 0.85, -0.55],
    size: [6.0, 4.0],
    shape: "rect",
    feather: 0.32,
  },
  {
    id: "right_rear_rim_strip",
    color: "#d6e9ff",
    intensity: 3.6,
    position: [7.8, 4.4, -6.6],
    target: [0.0, 0.9, -0.6],
    size: [9.2, 1.35],
    shape: "strip",
    feather: 0.24,
  },
  {
    id: "negative_fill_left",
    color: "#10151d",
    intensity: 1.0,
    position: [-9.2, 1.1, -1.8],
    target: [0.0, 0.9, -0.6],
    size: [7.5, 4.6],
    shape: "rect",
    feather: 0.28,
  },
  {
    id: "negative_fill_right",
    color: "#10151d",
    intensity: 1.0,
    position: [9.2, 1.2, 2.4],
    target: [0.0, 0.9, -0.6],
    size: [7.5, 4.6],
    shape: "rect",
    feather: 0.28,
  },
  {
    id: "floor_bounce_card",
    color: "#4a5058",
    intensity: 0.45,
    position: [0.0, -5.2, 0.4],
    target: [0.0, 0.85, -0.65],
    size: [14.0, 10.0],
    shape: "radial",
    feather: 0.5,
  },
] as const satisfies readonly StudioSoftboxSpec[];

export type StudioSoftboxId = (typeof BASE_CYCLES_SOFTBOXES)[number]["id"];

function scaleSoftboxes(
  multipliers: Readonly<Partial<Record<StudioSoftboxId, number>>>,
  colorOverrides?: Readonly<Partial<Record<StudioSoftboxId, string>>>,
): readonly StudioSoftboxSpec[] {
  return BASE_CYCLES_SOFTBOXES.map((softbox) => ({
    ...softbox,
    color: colorOverrides?.[softbox.id] ?? softbox.color,
    intensity: softbox.intensity * (multipliers[softbox.id] ?? 1),
  }));
}

export function resolveStudioPresetConfig(
  preset: StudioPreset,
  dark: boolean,
): StudioPresetConfig {
  const environmentDome = dark
    ? STUDIO_ENVIRONMENT_DOME_PALETTES.dark
    : STUDIO_ENVIRONMENT_DOME_PALETTES.light;
  switch (preset) {
    case "clean_lab":
      return {
        preset,
        dark,
        toneMapping: {
          ...STUDIO_TONE_MAPPING_BASE,
          exposure: dark ? 1.02 : 1.05,
          environmentIntensity: dark ? 1.04 : 1.12,
        },
        backdrop: dark
          ? {
              zenith: "#161c24",
              horizon: "#29323d",
              floor: "#212832",
              floorRoughness: 0.86,
              floorMetalness: 0.04,
              background: "#1c222b",
            }
          : {
              zenith: "#d8e0e7",
              horizon: "#f1f4f7",
              floor: "#e8ecf0",
              floorRoughness: 0.88,
              floorMetalness: 0.02,
              background: "#e4e9ee",
            },
        environmentDome,
        softboxes: scaleSoftboxes(
          {
            overhead_canopy: dark ? 1.05 : 1.15,
            overhead_spec_strip: dark ? 0.96 : 1.04,
            left_front_key: dark ? 0.98 : 1.06,
            right_rear_rim_strip: dark ? 1.02 : 0.94,
            floor_bounce_card: dark ? 0.9 : 1.15,
          },
          {
            overhead_canopy: "#fdfeff",
            left_front_key: "#f7fbff",
          },
        ),
        lighting: {
          key: {
            color: "#ffffff",
            intensity: dark ? 2.25 : 2.45,
            direction: [-0.62, 1.08, 0.72],
          },
          fill: {
            color: "#e6f0ff",
            intensity: dark ? 0.62 : 0.78,
            direction: [0.85, 0.56, 0.62],
          },
          rim: {
            color: "#dcebff",
            intensity: dark ? 1.12 : 0.96,
            direction: [0.74, 0.68, -0.92],
          },
          hemisphere: {
            skyColor: dark ? "#a8bdd6" : "#f4f7fb",
            groundColor: dark ? "#2a3038" : "#c7cfd6",
            intensity: dark ? 0.38 : 0.54,
          },
          ...STUDIO_SHADOW_TUNING,
        },
      };

    case "dark_showcase":
      return {
        preset,
        dark,
        toneMapping: {
          ...STUDIO_TONE_MAPPING_BASE,
          exposure: dark ? 0.99 : 0.98,
          environmentIntensity: dark ? 0.96 : 1.0,
        },
        backdrop: dark
          ? {
              zenith: "#0c0f14",
              horizon: "#1c2129",
              floor: "#151920",
              floorRoughness: 0.78,
              floorMetalness: 0.08,
              background: "#11151b",
            }
          : {
              zenith: "#1a2029",
              horizon: "#313946",
              floor: "#262c36",
              floorRoughness: 0.8,
              floorMetalness: 0.06,
              background: "#202630",
            },
        environmentDome,
        softboxes: scaleSoftboxes(
          {
            overhead_canopy: 0.82,
            overhead_spec_strip: 1.14,
            left_front_key: 1.06,
            right_rear_rim_strip: 1.22,
            floor_bounce_card: 0.75,
          },
          {
            right_rear_rim_strip: "#cfe4ff",
          },
        ),
        lighting: {
          key: {
            color: "#fffaf2",
            intensity: 2.55,
            direction: [-0.74, 0.96, 0.68],
          },
          fill: {
            color: "#c8dcfa",
            intensity: 0.42,
            direction: [0.88, 0.48, 0.58],
          },
          rim: {
            color: "#c9e2ff",
            intensity: 1.55,
            direction: [0.82, 0.62, -0.96],
          },
          hemisphere: {
            skyColor: "#8ca4c4",
            groundColor: "#1b1f25",
            intensity: 0.3,
          },
          ...STUDIO_SHADOW_TUNING,
        },
      };

    case "cycles":
    default:
      return {
        preset: "cycles",
        dark,
        toneMapping: {
          ...STUDIO_TONE_MAPPING_BASE,
          exposure: dark ? 1.0 : 1.02,
          environmentIntensity: dark ? 1.02 : 1.08,
        },
        backdrop: dark
          ? {
              zenith: "#11151b",
              horizon: "#242a33",
              floor: "#1c2128",
              floorRoughness: 0.84,
              floorMetalness: 0.05,
              background: "#171c23",
            }
          : {
              zenith: "#c7d0d9",
              horizon: "#e6ebef",
              floor: "#dde2e7",
              floorRoughness: 0.88,
              floorMetalness: 0.03,
              background: "#d5dde4",
            },
        environmentDome,
        softboxes: BASE_CYCLES_SOFTBOXES,
        lighting: {
          key: {
            color: "#fffcf7",
            intensity: dark ? 2.35 : 2.5,
            direction: [-0.68, 1.04, 0.74],
          },
          fill: {
            color: "#dceaff",
            intensity: dark ? 0.52 : 0.64,
            direction: [0.86, 0.54, 0.6],
          },
          rim: {
            color: "#d4e7ff",
            intensity: dark ? 1.38 : 1.18,
            direction: [0.78, 0.66, -0.94],
          },
          hemisphere: {
            skyColor: dark ? "#9ab0ca" : "#eef3f8",
            groundColor: dark ? "#1f242c" : "#aeb7c0",
            intensity: dark ? 0.34 : 0.44,
          },
          ...STUDIO_SHADOW_TUNING,
        },
      };
  }
}

export function resolveQualityBudget(quality: RenderQuality): QualityBudget {
  switch (quality) {
    case "performance":
      return {
        shadowMapSize: 1024,
        contactShadowResolution: 256,
        contactShadowBlurScale: 1.5,
        maxAnisotropy: 2,
        envMapSize: 128,
        creviceGtao: null,
      };
    case "balanced":
      return {
        shadowMapSize: 2048,
        contactShadowResolution: 384,
        contactShadowBlurScale: 1.9,
        maxAnisotropy: 4,
        envMapSize: 256,
        creviceGtao: null,
      };
    case "high":
    default:
      return {
        shadowMapSize: 2048,
        contactShadowResolution: 512,
        contactShadowBlurScale: 2.2,
        maxAnisotropy: 8,
        envMapSize: 256,
        creviceGtao: HIGH_CREVICE_GTAO_BUDGET,
      };
  }
}

export function computeBoundsFromRoom(
  room?: Pick<RoomLayout, "bounds"> | null,
): StudioBounds {
  if (!room) {
    return {
      min: [...DEFAULT_STUDIO_BOUNDS.min],
      max: [...DEFAULT_STUDIO_BOUNDS.max],
    };
  }
  return {
    min: [
      Math.min(room.bounds.min[0], room.bounds.max[0]),
      Math.min(room.bounds.min[1], room.bounds.max[1]),
      Math.min(room.bounds.min[2], room.bounds.max[2]),
    ],
    max: [
      Math.max(room.bounds.min[0], room.bounds.max[0]),
      Math.max(room.bounds.min[1], room.bounds.max[1]),
      Math.max(room.bounds.min[2], room.bounds.max[2]),
    ],
  };
}

function normalizeDirection(direction: Vec3Tuple): Vec3Tuple {
  const magnitude = Math.hypot(direction[0], direction[1], direction[2]);
  if (magnitude <= 1e-6) {
    return [0, 1, 0];
  }
  return [
    direction[0] / magnitude,
    direction[1] / magnitude,
    direction[2] / magnitude,
  ];
}

function crossProduct(leftVec: Vec3Tuple, rightVec: Vec3Tuple): Vec3Tuple {
  return [
    leftVec[1] * rightVec[2] - leftVec[2] * rightVec[1],
    leftVec[2] * rightVec[0] - leftVec[0] * rightVec[2],
    leftVec[0] * rightVec[1] - leftVec[1] * rightVec[0],
  ];
}

export function computeShadowFrustum(
  bounds: StudioBounds,
  keyDirection: Vec3Tuple,
  fillDirection: Vec3Tuple,
  rimDirection: Vec3Tuple,
  margin = 0.45,
): FittedShadowFrustum {
  const safeMargin = Math.max(0.05, margin);
  const minX = Math.min(bounds.min[0], bounds.max[0]);
  const maxX = Math.max(bounds.min[0], bounds.max[0]);
  const minY = Math.min(bounds.min[1], bounds.max[1]);
  const maxY = Math.max(bounds.min[1], bounds.max[1]);
  const minZ = Math.min(bounds.min[2], bounds.max[2]);
  const maxZ = Math.max(bounds.min[2], bounds.max[2]);

  const target: Vec3Tuple = [
    (minX + maxX) * 0.5,
    (minY + maxY) * 0.5,
    (minZ + maxZ) * 0.5,
  ];

  const halfX = Math.max(0.25, (maxX - minX) * 0.5);
  const halfY = Math.max(0.25, (maxY - minY) * 0.5);
  const halfZ = Math.max(0.25, (maxZ - minZ) * 0.5);
  const spanRadius = Math.hypot(halfX, halfY, halfZ);

  const unitKey = normalizeDirection(keyDirection);
  const unitFill = normalizeDirection(fillDirection);
  const unitRim = normalizeDirection(rimDirection);

  const upHint: Vec3Tuple = Math.abs(unitKey[1]) > 0.96 ? [0, 0, 1] : [0, 1, 0];
  const rightAxis = normalizeDirection(crossProduct(upHint, unitKey));
  const upAxis = normalizeDirection(crossProduct(unitKey, rightAxis));

  const extentX =
    halfX * Math.abs(rightAxis[0]) +
    halfY * Math.abs(rightAxis[1]) +
    halfZ * Math.abs(rightAxis[2]);
  const extentY =
    halfX * Math.abs(upAxis[0]) +
    halfY * Math.abs(upAxis[1]) +
    halfZ * Math.abs(upAxis[2]);
  const extentZ =
    halfX * Math.abs(unitKey[0]) +
    halfY * Math.abs(unitKey[1]) +
    halfZ * Math.abs(unitKey[2]);

  const frustumHalfWidth = extentX + safeMargin;
  const frustumHalfHeight = extentY + safeMargin;
  const keyDistance = extentZ + safeMargin + Math.max(2.6, spanRadius * 0.8);
  const auxiliaryDistance = Math.max(5.0, spanRadius * 2.1);

  const near = Math.max(0.25, keyDistance - extentZ - safeMargin);
  const far = keyDistance + extentZ + safeMargin + 1.0;

  return {
    target,
    keyPosition: [
      target[0] + unitKey[0] * keyDistance,
      target[1] + unitKey[1] * keyDistance,
      target[2] + unitKey[2] * keyDistance,
    ],
    fillPosition: [
      target[0] + unitFill[0] * auxiliaryDistance,
      target[1] + unitFill[1] * auxiliaryDistance,
      target[2] + unitFill[2] * auxiliaryDistance,
    ],
    rimPosition: [
      target[0] + unitRim[0] * auxiliaryDistance,
      target[1] + unitRim[1] * auxiliaryDistance,
      target[2] + unitRim[2] * auxiliaryDistance,
    ],
    left: -frustumHalfWidth,
    right: frustumHalfWidth,
    top: frustumHalfHeight,
    bottom: -frustumHalfHeight,
    near,
    far,
    spanRadius,
  };
}
