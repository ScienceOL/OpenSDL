import { NoColorSpace, SRGBColorSpace, type DataTexture } from "three";
import {
  configureDataTexture,
  hashGrid2D,
  parseHexSrgb,
  smoothTileableNoise,
  toByte,
  type PbrMapTriple,
} from "./studioTextures";

export interface OpticalBreadboardMaps extends PbrMapTriple {
  aoMap: DataTexture;
}

export function createOpticalBreadboardMaps(
  anisotropy: number,
  repeat: [number, number],
): OpticalBreadboardMaps {
  const size = 128;
  const [landRed, landGreen, landBlue] = parseHexSrgb("#2b2f35");
  const [bevelRed, bevelGreen, bevelBlue] = parseHexSrgb("#4f5762");
  const [boreDarkRed, boreDarkGreen, boreDarkBlue] = parseHexSrgb("#0a0c10");
  const [boreThreadRed, boreThreadGreen, boreThreadBlue] =
    parseHexSrgb("#1d2229");

  const albedoPixels = new Uint8Array(size * size * 4);
  const roughnessPixels = new Uint8Array(size * size * 4);
  const aoPixels = new Uint8Array(size * size * 4);
  const normalPixels = new Uint8Array(size * size * 4);

  const boreRadius = 0.12;
  const bevelOuterRadius = 0.156;
  const transitionRadius = 0.172;

  for (let row = 0; row < size; row += 1) {
    const coordV = (row + 0.5) / size;
    const localY = coordV - 0.5;
    const brushStreak =
      smoothTileableNoise(0.2, coordV, 48, 907) * 0.6 +
      hashGrid2D(9, row, 919) * 0.4;
    for (let col = 0; col < size; col += 1) {
      const coordU = (col + 0.5) / size;
      const localX = coordU - 0.5;
      const distance = Math.hypot(localX, localY);
      const offset = (row * size + col) * 4;

      let red = landRed;
      let green = landGreen;
      let blue = landBlue;
      let roughness = 0.44;
      let occlusion = 1.0;
      let normalX = 0.0;
      let normalY = 0.0;
      let normalZ = 1.0;

      if (distance < boreRadius) {
        const radialNorm = distance / boreRadius;
        const threadWave = 0.5 + 0.5 * Math.sin(radialNorm * Math.PI * 7.5);
        const depthFade = 0.35 + 0.65 * radialNorm;
        const mixFactor = threadWave * depthFade;
        red = boreDarkRed + (boreThreadRed - boreDarkRed) * mixFactor;
        green = boreDarkGreen + (boreThreadGreen - boreDarkGreen) * mixFactor;
        blue = boreDarkBlue + (boreThreadBlue - boreDarkBlue) * mixFactor;
        roughness = 0.84 - threadWave * 0.16;
        occlusion = 0.14 + 0.24 * radialNorm;

        if (distance > 1e-4) {
          const threadSlope = Math.cos(radialNorm * Math.PI * 7.5) * 0.45;
          normalX = (localX / distance) * threadSlope;
          normalY = (localY / distance) * threadSlope;
          normalZ = 0.88;
        }
      } else if (distance < bevelOuterRadius) {
        const bevelProgress =
          (distance - boreRadius) / (bevelOuterRadius - boreRadius);
        const highlightCurve = Math.sin(bevelProgress * Math.PI);
        const glintMix = 0.52 + 0.48 * highlightCurve;
        red = landRed + (bevelRed - landRed) * glintMix;
        green = landGreen + (bevelGreen - landGreen) * glintMix;
        blue = landBlue + (bevelBlue - landBlue) * glintMix;
        roughness = 0.24 + (1 - highlightCurve) * 0.14;
        occlusion = 0.62 + 0.36 * bevelProgress;

        const dirX = localX / distance;
        const dirY = localY / distance;
        normalX = -dirX * 0.68;
        normalY = -dirY * 0.68;
        normalZ = 0.73;
      } else {
        const fineGrain = smoothTileableNoise(coordU, coordV, 16, 941);
        const landShade = 0.94 + brushStreak * 0.08 + (fineGrain - 0.5) * 0.04;
        red = landRed * landShade;
        green = landGreen * landShade;
        blue = landBlue * landShade;
        roughness = 0.41 + (1 - brushStreak) * 0.07;

        if (distance < transitionRadius) {
          const halo =
            (distance - bevelOuterRadius) /
            (transitionRadius - bevelOuterRadius);
          occlusion = 0.92 + 0.08 * halo;
        }
        normalY = (brushStreak - 0.5) * 0.08;
      }

      const invLen = 1 / Math.hypot(normalX, normalY, normalZ);
      albedoPixels[offset] = toByte(red);
      albedoPixels[offset + 1] = toByte(green);
      albedoPixels[offset + 2] = toByte(blue);
      albedoPixels[offset + 3] = 255;

      const roughByte = toByte(roughness);
      roughnessPixels[offset] = roughByte;
      roughnessPixels[offset + 1] = roughByte;
      roughnessPixels[offset + 2] = roughByte;
      roughnessPixels[offset + 3] = 255;

      const aoByte = toByte(occlusion);
      aoPixels[offset] = aoByte;
      aoPixels[offset + 1] = aoByte;
      aoPixels[offset + 2] = aoByte;
      aoPixels[offset + 3] = 255;

      normalPixels[offset] = toByte(normalX * invLen * 0.5 + 0.5);
      normalPixels[offset + 1] = toByte(normalY * invLen * 0.5 + 0.5);
      normalPixels[offset + 2] = toByte(normalZ * invLen * 0.5 + 0.5);
      normalPixels[offset + 3] = 255;
    }
  }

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
    aoMap: configureDataTexture(
      aoPixels,
      size,
      size,
      NoColorSpace,
      anisotropy,
      repeat,
    ),
    normalMap: configureDataTexture(
      normalPixels,
      size,
      size,
      NoColorSpace,
      anisotropy,
      repeat,
    ),
  };
}
