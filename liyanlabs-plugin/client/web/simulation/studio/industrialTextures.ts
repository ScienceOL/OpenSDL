import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  Source,
  UnsignedByteType,
  type DataTextureImageData,
} from "three";
import {
  clampAnisotropy,
  clampUnit,
  hashGrid2D,
  smoothTileableNoise,
  toByte,
  writeGrayscalePixel,
} from "./studioTextures";

export type IndustrialFinish =
  | "powderCoat"
  | "brushedMetal"
  | "beadBlast"
  | "polymer";

export type IndustrialTextureChannel = "roughness" | "bump";

export interface IndustrialTexturePair {
  readonly roughness: DataTexture;
  readonly bump: DataTexture;
}

interface IndustrialSourceEntry {
  readonly roughness: Source<DataTextureImageData>;
  readonly bump: Source<DataTextureImageData>;
  readonly repeat: number;
}

const TEXTURE_SIZE = 256;

const cachedSources: Partial<Record<IndustrialFinish, IndustrialSourceEntry>> =
  {};

function createImmutableSource(
  pixels: Uint8Array,
): Source<DataTextureImageData> {
  const source = new Source<DataTextureImageData>({
    data: pixels,
    width: TEXTURE_SIZE,
    height: TEXTURE_SIZE,
  });
  source.version = 1;
  return source;
}

function buildScalarSources(
  repeat: number,
  samplePixel: (
    coordU: number,
    coordV: number,
    col: number,
    row: number,
  ) => readonly [number, number],
): IndustrialSourceEntry {
  const roughnessPixels = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 4);
  const bumpPixels = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 4);
  for (let row = 0; row < TEXTURE_SIZE; row += 1) {
    const coordV = row / TEXTURE_SIZE;
    for (let col = 0; col < TEXTURE_SIZE; col += 1) {
      const coordU = col / TEXTURE_SIZE;
      const [roughnessLuminance, bumpLuminance] = samplePixel(
        coordU,
        coordV,
        col,
        row,
      );
      const offset = (row * TEXTURE_SIZE + col) * 4;
      writeGrayscalePixel(roughnessPixels, offset, roughnessLuminance);
      writeGrayscalePixel(bumpPixels, offset, bumpLuminance);
    }
  }
  return {
    roughness: createImmutableSource(roughnessPixels),
    bump: createImmutableSource(bumpPixels),
    repeat,
  };
}

const FINISH_BUILDERS: Readonly<
  Record<IndustrialFinish, () => IndustrialSourceEntry>
> = {
  powderCoat: () =>
    buildScalarSources(5, (coordU, coordV, col, row) => {
      const orangePeel = smoothTileableNoise(coordU, coordV, 8, 712);
      const stippleMid = smoothTileableNoise(coordU, coordV, 24, 730);
      const stippleFine = smoothTileableNoise(coordU, coordV, 56, 754);
      const microSpeck = hashGrid2D(col, row, 790);
      const blended =
        orangePeel * 0.4 +
        stippleMid * 0.34 +
        stippleFine * 0.18 +
        microSpeck * 0.08;
      const normalized = clampUnit((blended - 0.16) / 0.68);
      return [toByte(0.78 + normalized * 0.22), 128 + (normalized - 0.5) * 56];
    }),
  brushedMetal: () =>
    buildScalarSources(4, (coordU, coordV, _col, row) => {
      const primaryBand = smoothTileableNoise(0.25, coordV, 64, 836);
      const fineRowGrain = hashGrid2D(7, row, 870);
      const longStreak = smoothTileableNoise(coordU, coordV, 2, 894, 96);
      const crispHairline = smoothTileableNoise(coordU, coordV, 4, 932, 128);
      const streakSignal =
        primaryBand * 0.32 +
        fineRowGrain * 0.26 +
        longStreak * 0.26 +
        crispHairline * 0.16;
      const normalized = clampUnit((streakSignal - 0.15) / 0.7);
      return [
        toByte(0.72 + (1 - normalized) * 0.28),
        128 + (normalized - 0.5) * 68,
      ];
    }),
  beadBlast: () =>
    buildScalarSources(6, (coordU, coordV, col, row) => {
      const baseGrit = smoothTileableNoise(coordU, coordV, 24, 958);
      const fineGrit = smoothTileableNoise(coordU, coordV, 64, 984);
      const microSparkle = hashGrid2D(col, row, 1024);
      const sparkleGlint =
        microSparkle > 0.88 ? (microSparkle - 0.88) * 1.4 : 0;
      const grit = baseGrit * 0.28 + fineGrit * 0.36 + microSparkle * 0.36;
      const normalized = clampUnit((grit - 0.14) / 0.72);
      return [
        toByte(clampUnit(0.76 + normalized * 0.24 - sparkleGlint)),
        128 + (normalized - 0.5) * 64,
      ];
    }),
  polymer: () =>
    buildScalarSources(7, (coordU, coordV, col, row) => {
      const moldDrift = smoothTileableNoise(coordU, coordV, 16, 1082);
      const edmCell = smoothTileableNoise(coordU, coordV, 48, 1122);
      const finePore = hashGrid2D(col, row, 1160);
      const stipple = moldDrift * 0.24 + edmCell * 0.44 + finePore * 0.32;
      const normalized = clampUnit((stipple - 0.15) / 0.7);
      return [toByte(0.82 + normalized * 0.18), 128 + (normalized - 0.5) * 60];
    }),
};

function getIndustrialSources(finish: IndustrialFinish): IndustrialSourceEntry {
  const existing = cachedSources[finish];
  if (existing) {
    return existing;
  }
  const created = FINISH_BUILDERS[finish]();
  cachedSources[finish] = created;
  return created;
}

function createTextureFromSharedSource(
  source: Source<DataTextureImageData>,
  repeat: number,
  maxAnisotropy: number,
): DataTexture {
  const texture = new DataTexture(
    null,
    TEXTURE_SIZE,
    TEXTURE_SIZE,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.source = source;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(repeat, repeat);
  texture.colorSpace = NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = clampAnisotropy(maxAnisotropy);
  texture.version = 1;
  return texture;
}

export function createIndustrialTexture(
  finish: IndustrialFinish,
  channel: IndustrialTextureChannel,
  maxAnisotropy = 4,
): DataTexture {
  const entry = getIndustrialSources(finish);
  return createTextureFromSharedSource(
    entry[channel],
    entry.repeat,
    maxAnisotropy,
  );
}

export function createIndustrialTexturePair(
  finish: IndustrialFinish,
  maxAnisotropy = 4,
): IndustrialTexturePair {
  const entry = getIndustrialSources(finish);
  return {
    roughness: createTextureFromSharedSource(
      entry.roughness,
      entry.repeat,
      maxAnisotropy,
    ),
    bump: createTextureFromSharedSource(
      entry.bump,
      entry.repeat,
      maxAnisotropy,
    ),
  };
}
