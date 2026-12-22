import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
} from "three";

export interface PbrMapTriple {
  map: DataTexture;
  roughnessMap: DataTexture;
  normalMap: DataTexture;
}

export function clampAnisotropy(maxAnisotropy: number): number {
  return Math.min(8, Math.max(1, maxAnisotropy));
}

export function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function toByte(unitValue: number): number {
  return Math.round(clampUnit(unitValue) * 255);
}

export function writeGrayscalePixel(
  buffer: Uint8Array,
  offset: number,
  luminance: number,
): void {
  const clamped = Math.max(0, Math.min(255, Math.round(luminance)));
  buffer[offset] = clamped;
  buffer[offset + 1] = clamped;
  buffer[offset + 2] = clamped;
  buffer[offset + 3] = 255;
}

export function parseHexSrgb(hex: string): [number, number, number] {
  const cleaned = hex.startsWith("#") ? hex.slice(1) : hex;
  const parsed = Number.parseInt(cleaned, 16);
  return [
    ((parsed >> 16) & 255) / 255,
    ((parsed >> 8) & 255) / 255,
    (parsed & 255) / 255,
  ];
}

export function hashGrid2D(cellX: number, cellY: number, seed: number): number {
  const mixed =
    Math.imul(cellX, 374761393) ^
    Math.imul(cellY, 668265263) ^
    Math.imul(seed, 1442695041);
  const scrambled = Math.imul(mixed ^ (mixed >>> 13), 1274126177);
  return ((scrambled ^ (scrambled >>> 16)) >>> 0) / 4294967295;
}

export function smoothTileableNoise(
  coordU: number,
  coordV: number,
  periodU: number,
  seed: number,
  periodV = periodU,
): number {
  const scaledU = coordU * periodU;
  const scaledV = coordV * periodV;
  const baseX = Math.floor(scaledU);
  const baseY = Math.floor(scaledV);
  const fracX = scaledU - baseX;
  const fracY = scaledV - baseY;
  const blendX = fracX * fracX * (3 - 2 * fracX);
  const blendY = fracY * fracY * (3 - 2 * fracY);

  const wrapX0 = ((baseX % periodU) + periodU) % periodU;
  const wrapY0 = ((baseY % periodV) + periodV) % periodV;
  const wrapX1 = (wrapX0 + 1) % periodU;
  const wrapY1 = (wrapY0 + 1) % periodV;

  const sample00 = hashGrid2D(wrapX0, wrapY0, seed);
  const sample10 = hashGrid2D(wrapX1, wrapY0, seed);
  const sample01 = hashGrid2D(wrapX0, wrapY1, seed);
  const sample11 = hashGrid2D(wrapX1, wrapY1, seed);

  const lower = sample00 + (sample10 - sample00) * blendX;
  const upper = sample01 + (sample11 - sample01) * blendX;
  return lower + (upper - lower) * blendY;
}

export function configureDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  colorSpace: typeof SRGBColorSpace | typeof NoColorSpace,
  anisotropy: number,
  repeat: [number, number],
): DataTexture {
  const texture = new DataTexture(
    data,
    width,
    height,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.colorSpace = colorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = clampAnisotropy(anisotropy);
  texture.repeat.set(repeat[0], repeat[1]);
  texture.needsUpdate = true;
  return texture;
}

function buildNormalTextureFromHeight(
  heightField: Float32Array,
  size: number,
  strength: number,
  anisotropy: number,
  repeat: [number, number],
): DataTexture {
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    const prevRow = (row - 1 + size) % size;
    const nextRow = (row + 1) % size;
    for (let col = 0; col < size; col += 1) {
      const prevCol = (col - 1 + size) % size;
      const nextCol = (col + 1) % size;

      const deltaX =
        (heightField[row * size + nextCol] -
          heightField[row * size + prevCol]) *
        strength;
      const deltaY =
        (heightField[nextRow * size + col] -
          heightField[prevRow * size + col]) *
        strength;

      const normalX = -deltaX;
      const normalY = -deltaY;
      const normalZ = 1.0;
      const invLen = 1 / Math.hypot(normalX, normalY, normalZ);

      const offset = (row * size + col) * 4;
      pixels[offset] = toByte(normalX * invLen * 0.5 + 0.5);
      pixels[offset + 1] = toByte(normalY * invLen * 0.5 + 0.5);
      pixels[offset + 2] = toByte(normalZ * invLen * 0.5 + 0.5);
      pixels[offset + 3] = 255;
    }
  }
  return configureDataTexture(
    pixels,
    size,
    size,
    NoColorSpace,
    anisotropy,
    repeat,
  );
}

function buildPbrMapTriple(
  albedoPixels: Uint8Array,
  roughnessPixels: Uint8Array,
  heightField: Float32Array,
  size: number,
  normalStrength: number,
  anisotropy: number,
  repeat: [number, number],
): PbrMapTriple {
  return {
    map: configureDataTexture(
      albedoPixels,
      size,
      size,
      SRGBColorSpace,
      anisotropy,
      repeat,
    ),
    roughnessMap: configureDataTexture(
      roughnessPixels,
      size,
      size,
      NoColorSpace,
      anisotropy,
      repeat,
    ),
    normalMap: buildNormalTextureFromHeight(
      heightField,
      size,
      normalStrength,
      anisotropy,
      repeat,
    ),
  };
}

export function createMicroSpeckleMaps(options: {
  size: number;
  seed: number;
  baseHex: string;
  albedoVariance: number;
  roughnessMinRatio: number;
  roughnessMaxRatio: number;
  normalStrength: number;
  anisotropy: number;
  repeat: [number, number];
}): PbrMapTriple {
  const {
    size,
    seed,
    baseHex,
    albedoVariance,
    roughnessMinRatio,
    roughnessMaxRatio,
    normalStrength,
    anisotropy,
    repeat,
  } = options;
  const [baseRed, baseGreen, baseBlue] = parseHexSrgb(baseHex);
  const albedoPixels = new Uint8Array(size * size * 4);
  const roughnessPixels = new Uint8Array(size * size * 4);
  const heightField = new Float32Array(size * size);

  for (let row = 0; row < size; row += 1) {
    const coordV = row / size;
    for (let col = 0; col < size; col += 1) {
      const coordU = col / size;
      const coarse = smoothTileableNoise(coordU, coordV, 8, seed + 11);
      const medium = smoothTileableNoise(coordU, coordV, 24, seed + 29);
      const fine = hashGrid2D(col, row, seed + 53);
      const grain = coarse * 0.35 + medium * 0.35 + fine * 0.3;

      heightField[row * size + col] = grain;

      const shade = 1 + (grain - 0.5) * 2 * albedoVariance;
      const offset = (row * size + col) * 4;
      albedoPixels[offset] = toByte(baseRed * shade);
      albedoPixels[offset + 1] = toByte(baseGreen * shade);
      albedoPixels[offset + 2] = toByte(baseBlue * shade);
      albedoPixels[offset + 3] = 255;

      const roughRatio =
        roughnessMinRatio + (roughnessMaxRatio - roughnessMinRatio) * grain;
      writeGrayscalePixel(roughnessPixels, offset, toByte(roughRatio));
    }
  }

  return buildPbrMapTriple(
    albedoPixels,
    roughnessPixels,
    heightField,
    size,
    normalStrength,
    anisotropy,
    repeat,
  );
}

export function createBrushedMetalMaps(options: {
  size: number;
  seed: number;
  baseHex: string;
  roughnessMinRatio: number;
  roughnessMaxRatio: number;
  anisotropy: number;
  repeat: [number, number];
}): PbrMapTriple {
  const {
    size,
    seed,
    baseHex,
    roughnessMinRatio,
    roughnessMaxRatio,
    anisotropy,
    repeat,
  } = options;
  const [baseRed, baseGreen, baseBlue] = parseHexSrgb(baseHex);
  const albedoPixels = new Uint8Array(size * size * 4);
  const roughnessPixels = new Uint8Array(size * size * 4);
  const heightField = new Float32Array(size * size);

  for (let row = 0; row < size; row += 1) {
    const coordV = row / size;
    const streakBand = smoothTileableNoise(0.25, coordV, 64, seed + 17);
    const fineStreak = hashGrid2D(3, row, seed + 71);
    for (let col = 0; col < size; col += 1) {
      const coordU = col / size;
      const longitudinal = smoothTileableNoise(coordU, coordV, 6, seed + 37);
      const brushed =
        streakBand * 0.5 + fineStreak * 0.35 + longitudinal * 0.15;

      heightField[row * size + col] = brushed;

      const shade = 0.94 + brushed * 0.11;
      const offset = (row * size + col) * 4;
      albedoPixels[offset] = toByte(baseRed * shade);
      albedoPixels[offset + 1] = toByte(baseGreen * shade);
      albedoPixels[offset + 2] = toByte(baseBlue * shade);
      albedoPixels[offset + 3] = 255;

      writeGrayscalePixel(
        roughnessPixels,
        offset,
        toByte(
          roughnessMinRatio +
            (roughnessMaxRatio - roughnessMinRatio) * (1 - brushed),
        ),
      );
    }
  }

  return buildPbrMapTriple(
    albedoPixels,
    roughnessPixels,
    heightField,
    size,
    0.55,
    anisotropy,
    repeat,
  );
}

export function createPendantScreenTexture(anisotropy: number): DataTexture {
  const width = 128;
  const height = 96;
  const pixels = new Uint8Array(width * height * 4);

  for (let row = 0; row < height; row += 1) {
    const coordV = row / height;
    for (let col = 0; col < width; col += 1) {
      const coordU = col / width;
      const offset = (row * width + col) * 4;

      let red = 0.055;
      let green = 0.075;
      let blue = 0.105;

      if (coordV > 0.84) {
        red = 0.09;
        green = 0.14;
        blue = 0.21;
      } else if (
        coordU > 0.08 &&
        coordU < 0.42 &&
        coordV > 0.18 &&
        coordV < 0.72
      ) {
        red += 0.024;
        green += 0.036;
        blue += 0.048;
      } else if (
        coordU > 0.5 &&
        coordU < 0.9 &&
        coordV > 0.52 &&
        coordV < 0.72
      ) {
        red = 0.07;
        green = 0.18;
        blue = 0.16;
      } else if (
        coordU > 0.5 &&
        coordU < 0.9 &&
        coordV > 0.2 &&
        coordV < 0.44
      ) {
        red = 0.08;
        green = 0.11;
        blue = 0.16;
      }

      if (coordU > 0.1 && coordU < 0.16 && coordV > 0.88 && coordV < 0.94) {
        red = 0.18;
        green = 0.68;
        blue = 0.42;
      }

      pixels[offset] = toByte(red);
      pixels[offset + 1] = toByte(green);
      pixels[offset + 2] = toByte(blue);
      pixels[offset + 3] = 255;
    }
  }

  return configureDataTexture(
    pixels,
    width,
    height,
    SRGBColorSpace,
    anisotropy,
    [1, 1],
  );
}
