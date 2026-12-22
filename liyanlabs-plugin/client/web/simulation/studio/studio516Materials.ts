import {
  Color,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector2,
  type Material,
  type Texture,
} from "three";
import {
  clampAnisotropy,
  createBrushedMetalMaps,
  createMicroSpeckleMaps,
  createPendantScreenTexture,
  type PbrMapTriple,
} from "./studioTextures";
import { createOpticalBreadboardMaps } from "./opticalBreadboardTexture";

export interface StudioMaterialSetOptions {
  maxAnisotropy?: number;
  breadboardRepeat?: [number, number];
}

export interface StudioMaterialSet {
  benchtop: MeshPhysicalMaterial;
  benchtopEdge: MeshPhysicalMaterial;
  cabinetSteel: MeshStandardMaterial;
  cabinetGap: MeshStandardMaterial;
  toeKickPlinth: MeshStandardMaterial;
  opticalBreadboard: MeshPhysicalMaterial;
  opticalBreadboardEdge: MeshStandardMaterial;
  brushedAluminum: MeshStandardMaterial;
  stainlessTrim: MeshStandardMaterial;
  darkAnodized: MeshStandardMaterial;
  matteElastomer: MeshStandardMaterial;
  pendantHousing: MeshStandardMaterial;
  pendantScreen: MeshPhysicalMaterial;
  eStopRed: MeshPhysicalMaterial;
  eStopYellow: MeshStandardMaterial;
  powerOutletFace: MeshStandardMaterial;
  textures: readonly Texture[];
  dispose: () => void;
}

export function updateMaterialSetAnisotropy(
  materials: StudioMaterialSet,
  maxAnisotropy: number,
): boolean {
  const clamped = clampAnisotropy(maxAnisotropy);
  let updated = false;
  for (const texture of materials.textures) {
    if (texture.anisotropy !== clamped) {
      texture.anisotropy = clamped;
      texture.needsUpdate = true;
      updated = true;
    }
  }
  return updated;
}

function createMappedStandardMaterial(
  name: string,
  maps: PbrMapTriple,
  normalScale: number,
  roughness: number,
  metalness: number,
  envMapIntensity: number,
): MeshStandardMaterial {
  return new MeshStandardMaterial({
    name,
    color: new Color("#ffffff"),
    map: maps.map,
    roughnessMap: maps.roughnessMap,
    normalMap: maps.normalMap,
    normalScale: new Vector2(normalScale, normalScale),
    roughness,
    metalness,
    envMapIntensity,
  });
}

export function createStudioMaterialSet(
  options: StudioMaterialSetOptions = {},
): StudioMaterialSet {
  const anisotropy = clampAnisotropy(options.maxAnisotropy ?? 4);
  const breadboardRepeat: [number, number] = options.breadboardRepeat ?? [
    32, 26,
  ];
  const ownedTextures: Texture[] = [];
  const ownedMaterials: Material[] = [];

  const registerTexture = <TTexture extends Texture>(
    texture: TTexture,
  ): TTexture => {
    ownedTextures.push(texture);
    return texture;
  };
  const registerTriple = <TMaps extends PbrMapTriple>(maps: TMaps): TMaps => {
    ownedTextures.push(maps.map, maps.roughnessMap, maps.normalMap);
    return maps;
  };
  const registerMaterial = <TMaterial extends Material>(
    material: TMaterial,
  ): TMaterial => {
    ownedMaterials.push(material);
    return material;
  };
  const addSolidStandard = (
    name: string,
    colorHex: string,
    roughness: number,
    metalness: number,
    envMapIntensity: number,
  ) =>
    registerMaterial(
      new MeshStandardMaterial({
        name,
        color: new Color(colorHex),
        roughness,
        metalness,
        envMapIntensity,
      }),
    );
  const addBrushedMetal = (spec: {
    name: string;
    seed: number;
    baseHex: string;
    roughnessMinRatio: number;
    normalScale: number;
    roughness: number;
    metalness: number;
    envMapIntensity: number;
    repeat: [number, number];
  }) => {
    const maps = registerTriple(
      createBrushedMetalMaps({
        size: 128,
        seed: spec.seed,
        baseHex: spec.baseHex,
        roughnessMinRatio: spec.roughnessMinRatio,
        roughnessMaxRatio: 1.0,
        anisotropy,
        repeat: spec.repeat,
      }),
    );
    return registerMaterial(
      createMappedStandardMaterial(
        spec.name,
        maps,
        spec.normalScale,
        spec.roughness,
        spec.metalness,
        spec.envMapIntensity,
      ),
    );
  };

  const benchtopMaps = registerTriple(
    createMicroSpeckleMaps({
      size: 128,
      seed: 101,
      baseHex: "#25282c",
      albedoVariance: 0.035,
      roughnessMinRatio: 0.34 / 0.44,
      roughnessMaxRatio: 1.0,
      normalStrength: 0.35,
      anisotropy,
      repeat: [6, 2],
    }),
  );

  const benchtop = registerMaterial(
    new MeshPhysicalMaterial({
      name: "studio_phenolic_benchtop",
      color: new Color("#ffffff"),
      map: benchtopMaps.map,
      roughnessMap: benchtopMaps.roughnessMap,
      normalMap: benchtopMaps.normalMap,
      normalScale: new Vector2(0.12, 0.12),
      roughness: 0.44,
      metalness: 0.05,
      clearcoat: 0.16,
      clearcoatRoughness: 0.38,
      envMapIntensity: 0.95,
    }),
  );

  const benchtopEdge = registerMaterial(
    new MeshPhysicalMaterial({
      name: "studio_phenolic_edge",
      color: new Color("#1e2125"),
      roughness: 0.34,
      metalness: 0.06,
      clearcoat: 0.2,
      clearcoatRoughness: 0.32,
      envMapIntensity: 0.98,
    }),
  );

  const cabinetMaps = registerTriple(
    createMicroSpeckleMaps({
      size: 128,
      seed: 211,
      baseHex: "#eaedf0",
      albedoVariance: 0.014,
      roughnessMinRatio: 0.58 / 0.66,
      roughnessMaxRatio: 1.0,
      normalStrength: 0.22,
      anisotropy,
      repeat: [3, 3],
    }),
  );

  const cabinetSteel = registerMaterial(
    createMappedStandardMaterial(
      "studio_powder_coated_steel",
      cabinetMaps,
      0.08,
      0.66,
      0.06,
      0.78,
    ),
  );

  const cabinetGap = addSolidStandard(
    "studio_cabinet_shadow_gap",
    "#181b1f",
    0.88,
    0.05,
    0.35,
  );
  const toeKickPlinth = addSolidStandard(
    "studio_toe_kick_plinth",
    "#3c4148",
    0.72,
    0.14,
    0.6,
  );

  const breadboardMaps = registerTriple(
    createOpticalBreadboardMaps(anisotropy, breadboardRepeat),
  );
  registerTexture(breadboardMaps.aoMap);

  const opticalBreadboard = registerMaterial(
    new MeshPhysicalMaterial({
      name: "studio_optical_breadboard_m6",
      color: new Color("#ffffff"),
      map: breadboardMaps.map,
      roughnessMap: breadboardMaps.roughnessMap,
      aoMap: breadboardMaps.aoMap,
      aoMapIntensity: 0.9,
      normalMap: breadboardMaps.normalMap,
      normalScale: new Vector2(0.75, 0.75),
      roughness: 1.0,
      metalness: 0.68,
      clearcoat: 0.08,
      clearcoatRoughness: 0.42,
      envMapIntensity: 1.08,
    }),
  );

  const opticalBreadboardEdge = addBrushedMetal({
    name: "studio_optical_breadboard_edge",
    seed: 313,
    baseHex: "#272b31",
    roughnessMinRatio: 0.32 / 0.42,
    normalScale: 0.25,
    roughness: 0.42,
    metalness: 0.72,
    envMapIntensity: 1.08,
    repeat: [2, 1],
  });

  const brushedAluminum = addBrushedMetal({
    name: "studio_brushed_aluminum",
    seed: 419,
    baseHex: "#c9d0d8",
    roughnessMinRatio: 0.24 / 0.34,
    normalScale: 0.2,
    roughness: 0.34,
    metalness: 0.86,
    envMapIntensity: 1.18,
    repeat: [2, 1],
  });

  const stainlessTrim = addBrushedMetal({
    name: "studio_stainless_trim",
    seed: 523,
    baseHex: "#d5dbe0",
    roughnessMinRatio: 0.2 / 0.28,
    normalScale: 0.16,
    roughness: 0.28,
    metalness: 0.92,
    envMapIntensity: 1.22,
    repeat: [4, 1],
  });

  const darkAnodized = addSolidStandard(
    "studio_dark_anodized",
    "#23272d",
    0.38,
    0.78,
    1.12,
  );
  const matteElastomer = addSolidStandard(
    "studio_matte_elastomer",
    "#1a1d21",
    0.84,
    0.02,
    0.45,
  );
  const pendantHousing = addSolidStandard(
    "studio_pendant_housing",
    "#2c323b",
    0.54,
    0.08,
    0.84,
  );

  const pendantScreenMap = registerTexture(
    createPendantScreenTexture(anisotropy),
  );
  const pendantScreen = registerMaterial(
    new MeshPhysicalMaterial({
      name: "studio_pendant_screen",
      color: new Color("#ffffff"),
      map: pendantScreenMap,
      emissive: new Color("#1c2d40"),
      emissiveMap: pendantScreenMap,
      emissiveIntensity: 0.45,
      roughness: 0.14,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.22,
    }),
  );

  const eStopRed = registerMaterial(
    new MeshPhysicalMaterial({
      name: "studio_estop_red",
      color: new Color("#cf232a"),
      roughness: 0.32,
      metalness: 0.04,
      clearcoat: 0.36,
      clearcoatRoughness: 0.24,
      envMapIntensity: 0.96,
    }),
  );

  const eStopYellow = addSolidStandard(
    "studio_estop_yellow",
    "#e6ba19",
    0.42,
    0.04,
    0.86,
  );
  const powerOutletFace = addSolidStandard(
    "studio_power_outlet_face",
    "#2e333a",
    0.64,
    0.05,
    0.72,
  );

  let disposed = false;
  return {
    benchtop,
    benchtopEdge,
    cabinetSteel,
    cabinetGap,
    toeKickPlinth,
    opticalBreadboard,
    opticalBreadboardEdge,
    brushedAluminum,
    stainlessTrim,
    darkAnodized,
    matteElastomer,
    pendantHousing,
    pendantScreen,
    eStopRed,
    eStopYellow,
    powerOutletFace,
    textures: ownedTextures,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const material of ownedMaterials) {
        material.dispose();
      }
      for (const texture of ownedTextures) {
        texture.dispose();
      }
    },
  };
}
