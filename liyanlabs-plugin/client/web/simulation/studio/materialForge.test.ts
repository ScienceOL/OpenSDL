import { describe, expect, it, vi } from "vitest";
import {
  BoxGeometry,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from "three";
import {
  createStudioMaterialSet,
  updateMaterialSetAnisotropy,
} from "./studio516Materials";
import { enhanceGltfMaterials } from "./gltfMaterialCalibration";
import {
  createIndustrialTexture,
  createIndustrialTexturePair,
  type IndustrialFinish,
} from "./industrialTextures";
import { disposeAsset } from "../simulationAssetResources";

describe("createStudioMaterialSet", () => {
  it("builds physically calibrated studio PBR materials with deterministic procedural maps", () => {
    const firstSet = createStudioMaterialSet({ maxAnisotropy: 16 });
    const secondSet = createStudioMaterialSet({ maxAnisotropy: 16 });

    expect(firstSet.benchtop).toBeInstanceOf(MeshPhysicalMaterial);
    expect(firstSet.benchtop.roughness).toBeCloseTo(0.44, 4);
    expect(firstSet.benchtop.metalness).toBeCloseTo(0.05, 4);
    expect(firstSet.benchtop.clearcoat).toBeCloseTo(0.16, 4);
    expect(firstSet.benchtop.clearcoatRoughness).toBeCloseTo(0.38, 4);
    expect(firstSet.benchtop.envMapIntensity).toBeCloseTo(0.95, 4);
    expect(firstSet.benchtop.map).toBeInstanceOf(DataTexture);
    expect(firstSet.benchtop.map?.colorSpace).toBe(SRGBColorSpace);
    expect(firstSet.benchtop.map?.anisotropy).toBe(8);
    expect(firstSet.benchtop.roughnessMap?.colorSpace).toBe(NoColorSpace);
    expect(firstSet.benchtop.normalMap?.colorSpace).toBe(NoColorSpace);

    const benchtopImage = firstSet.benchtop.map!.image as {
      data: Uint8Array;
      width: number;
      height: number;
    };
    const secondBenchtopImage = secondSet.benchtop.map!.image as {
      data: Uint8Array;
    };
    expect(benchtopImage.data[0]).toBe(secondBenchtopImage.data[0]);
    expect(benchtopImage.data[0]).toBeGreaterThanOrEqual(30);
    expect(benchtopImage.data[0]).toBeLessThanOrEqual(45);

    expect(firstSet.cabinetSteel.roughness).toBeCloseTo(0.66, 4);
    expect(firstSet.cabinetSteel.metalness).toBeCloseTo(0.06, 4);
    expect(firstSet.cabinetSteel.envMapIntensity).toBeCloseTo(0.78, 4);
    const cabinetImage = firstSet.cabinetSteel.map!.image as {
      data: Uint8Array;
    };
    expect(cabinetImage.data[0]).toBeGreaterThan(220);

    expect(firstSet.opticalBreadboard).toBeInstanceOf(MeshPhysicalMaterial);
    expect(firstSet.opticalBreadboard.map?.repeat.x).toBe(32);
    expect(firstSet.opticalBreadboard.map?.repeat.y).toBe(26);
    expect(firstSet.opticalBreadboard.aoMap).toBeInstanceOf(DataTexture);
    expect(firstSet.opticalBreadboard.normalMap).toBeInstanceOf(DataTexture);

    const breadboardImage = firstSet.opticalBreadboard.map!.image as {
      data: Uint8Array;
      width: number;
      height: number;
    };
    const centerIndex =
      (Math.floor(breadboardImage.height / 2) * breadboardImage.width +
        Math.floor(breadboardImage.width / 2)) *
      4;
    const bevelRow = Math.floor(breadboardImage.height / 2);
    const bevelCol = Math.floor(breadboardImage.width * (0.5 + 0.138));
    const bevelIndex = (bevelRow * breadboardImage.width + bevelCol) * 4;
    expect(breadboardImage.data[bevelIndex]).toBeGreaterThan(
      breadboardImage.data[centerIndex] + 25,
    );

    firstSet.dispose();
    secondSet.dispose();
  });

  it("updates texture anisotropy in place without recreating textures", () => {
    const materialSet = createStudioMaterialSet({ maxAnisotropy: 2 });
    const originalTextures = [...materialSet.textures];
    expect(materialSet.benchtop.map?.anisotropy).toBe(2);

    updateMaterialSetAnisotropy(materialSet, 16);
    expect(materialSet.textures).toEqual(originalTextures);
    for (const texture of materialSet.textures) {
      expect(texture.anisotropy).toBe(8);
    }

    updateMaterialSetAnisotropy(materialSet, 4);
    for (const texture of materialSet.textures) {
      expect(texture.anisotropy).toBe(4);
    }

    materialSet.dispose();
  });

  it("disposes every owned material and texture idempotently", () => {
    const materialSet = createStudioMaterialSet({ maxAnisotropy: 4 });
    const materialSpies = [
      materialSet.benchtop,
      materialSet.benchtopEdge,
      materialSet.cabinetSteel,
      materialSet.cabinetGap,
      materialSet.toeKickPlinth,
      materialSet.opticalBreadboard,
      materialSet.opticalBreadboardEdge,
      materialSet.brushedAluminum,
      materialSet.stainlessTrim,
      materialSet.darkAnodized,
      materialSet.matteElastomer,
      materialSet.pendantHousing,
      materialSet.pendantScreen,
      materialSet.eStopRed,
      materialSet.eStopYellow,
      materialSet.powerOutletFace,
    ].map((material) => vi.spyOn(material, "dispose"));
    const textureSpies = materialSet.textures.map((texture) =>
      vi.spyOn(texture, "dispose"),
    );

    expect(textureSpies.length).toBeGreaterThanOrEqual(16);
    materialSet.dispose();
    materialSet.dispose();

    for (const spy of materialSpies) {
      expect(spy).toHaveBeenCalledOnce();
    }
    for (const spy of textureSpies) {
      expect(spy).toHaveBeenCalledOnce();
    }
  });
});

describe("createIndustrialTexture & createIndustrialTexturePair", () => {
  it("shares immutable CPU Sources across disposable DataTexture wrappers without anisotropy ratchet", () => {
    const finishes: readonly IndustrialFinish[] = [
      "powderCoat",
      "brushedMetal",
      "beadBlast",
      "polymer",
    ];
    const highPairs = Object.fromEntries(
      finishes.map((finish) => [
        finish,
        createIndustrialTexturePair(finish, 16),
      ]),
    ) as Record<
      IndustrialFinish,
      ReturnType<typeof createIndustrialTexturePair>
    >;
    const lowPairs = Object.fromEntries(
      finishes.map((finish) => [
        finish,
        createIndustrialTexturePair(finish, 2),
      ]),
    ) as Record<
      IndustrialFinish,
      ReturnType<typeof createIndustrialTexturePair>
    >;
    const singleRoughness = createIndustrialTexture(
      "powderCoat",
      "roughness",
      4,
    );
    const singleBump = createIndustrialTexture("powderCoat", "bump", 4);

    for (const finish of finishes) {
      const highPair = highPairs[finish];
      const lowPair = lowPairs[finish];
      expect(highPair.roughness).not.toBe(lowPair.roughness);
      expect(highPair.bump).not.toBe(lowPair.bump);
      expect(highPair.roughness.source).toBe(lowPair.roughness.source);
      expect(highPair.bump.source).toBe(lowPair.bump.source);
      expect(highPair.roughness.source.version).toBe(1);
      expect(highPair.bump.source.version).toBe(1);
      expect(highPair.roughness.version).toBe(1);
      expect(lowPair.roughness.version).toBe(1);
      expect(highPair.roughness.anisotropy).toBe(8);
      expect(lowPair.roughness.anisotropy).toBe(2);
    }

    expect(singleRoughness.source).toBe(highPairs.powderCoat.roughness.source);
    expect(singleBump.source).toBe(highPairs.powderCoat.bump.source);
    expect(singleRoughness.anisotropy).toBe(4);
    expect(singleBump.anisotropy).toBe(4);

    const disposeListener = vi.fn();
    singleRoughness.addEventListener("dispose", disposeListener);
    singleRoughness.dispose();
    singleBump.dispose();
    expect(disposeListener).toHaveBeenCalledOnce();
    expect(highPairs.powderCoat.roughness.source.version).toBe(1);
    expect(highPairs.powderCoat.bump.source.version).toBe(1);

    const allHighTextures = finishes.flatMap((finish) => [
      highPairs[finish].roughness,
      highPairs[finish].bump,
    ]);

    for (const texture of allHighTextures) {
      expect(texture).toBeInstanceOf(DataTexture);
      expect(texture.colorSpace).toBe(NoColorSpace);
      expect(texture.wrapS).toBe(RepeatWrapping);
      expect(texture.wrapT).toBe(RepeatWrapping);
      expect(texture.generateMipmaps).toBe(true);
      expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
      expect(texture.magFilter).toBe(LinearFilter);
      expect(texture.anisotropy).toBe(8);
      const image = texture.image as {
        data: Uint8Array;
        width: number;
        height: number;
      };
      expect(image.width).toBe(256);
      expect(image.height).toBe(256);
    }

    expect(highPairs.powderCoat.roughness.repeat.x).toBe(5);
    expect(highPairs.powderCoat.bump.repeat.y).toBe(5);
    expect(highPairs.brushedMetal.roughness.repeat.x).toBe(4);
    expect(highPairs.beadBlast.roughness.repeat.x).toBe(6);
    expect(highPairs.polymer.roughness.repeat.x).toBe(7);

    const powderBumpData = (
      highPairs.powderCoat.bump.image as { data: Uint8Array }
    ).data;
    let minPowderBump = 255;
    let maxPowderBump = 0;
    for (let offset = 0; offset < powderBumpData.length; offset += 4) {
      const sample = powderBumpData[offset];
      if (sample < minPowderBump) minPowderBump = sample;
      if (sample > maxPowderBump) maxPowderBump = sample;
    }
    expect(minPowderBump).toBeGreaterThanOrEqual(100);
    expect(maxPowderBump).toBeLessThanOrEqual(156);
    expect(maxPowderBump - minPowderBump).toBeGreaterThan(20);

    const powderRoughData = (
      highPairs.powderCoat.roughness.image as { data: Uint8Array }
    ).data;
    let minPowderRough = 255;
    let maxPowderRough = 0;
    for (let offset = 0; offset < powderRoughData.length; offset += 4) {
      const sample = powderRoughData[offset];
      if (sample < minPowderRough) minPowderRough = sample;
      if (sample > maxPowderRough) maxPowderRough = sample;
    }
    expect(minPowderRough).toBeGreaterThanOrEqual(195);
    expect(maxPowderRough).toBeLessThanOrEqual(255);
    expect(maxPowderRough - minPowderRough).toBeGreaterThan(25);

    const brushedData = (
      highPairs.brushedMetal.roughness.image as { data: Uint8Array }
    ).data;
    let horizontalDiffSum = 0;
    let verticalDiffSum = 0;
    for (let row = 0; row < 255; row += 1) {
      for (let col = 0; col < 255; col += 1) {
        const current = brushedData[(row * 256 + col) * 4];
        const nextCol = brushedData[(row * 256 + col + 1) * 4];
        const nextRow = brushedData[((row + 1) * 256 + col) * 4];
        horizontalDiffSum += Math.abs(nextCol - current);
        verticalDiffSum += Math.abs(nextRow - current);
      }
    }
    expect(verticalDiffSum).toBeGreaterThan(horizontalDiffSum * 2);

    for (const finish of finishes) {
      highPairs[finish].roughness.dispose();
      highPairs[finish].bump.dispose();
      lowPairs[finish].roughness.dispose();
      lowPairs[finish].bump.dispose();
    }
  });
});

describe("enhanceGltfMaterials", () => {
  it("upgrades anisotropy on existing textures without mutating authored PBR material properties and stays idempotent", () => {
    const geometry = new BoxGeometry(0.1, 0.1, 0.1);
    const clearcoatAlbedo = new Texture();
    const clearcoatRoughnessMap = new Texture();
    const clearcoatNormal = new Texture();
    const clearcoatAo = new Texture();
    const clearcoatMicroNormal = new Texture();
    const preTunedTexture = new Texture();
    preTunedTexture.anisotropy = 12;

    const clearcoatedMetal = new MeshPhysicalMaterial({
      metalness: 0.82,
      roughness: 0.24,
      clearcoat: 0.55,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.0,
      map: clearcoatAlbedo,
      roughnessMap: clearcoatRoughnessMap,
      normalMap: clearcoatNormal,
      aoMap: clearcoatAo,
      clearcoatNormalMap: clearcoatMicroNormal,
    });

    const whiteEnamel = new MeshStandardMaterial({
      color: "#eef1f6",
      metalness: 0.04,
      roughness: 0.34,
      envMapIntensity: 1.0,
    });

    const rawPhysicalEnamel = new MeshPhysicalMaterial({
      metalness: 0.08,
      roughness: 0.32,
      clearcoat: 0,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.9,
    });

    const chalkyPolymer = new MeshStandardMaterial({
      metalness: 0.05,
      roughness: 0.99,
      envMapIntensity: 1.0,
    });

    const chromeMirror = new MeshStandardMaterial({
      metalness: 0.98,
      roughness: 0.01,
      envMapIntensity: 1.0,
    });

    const glassMaterial = new MeshPhysicalMaterial({
      transmission: 0.9,
      roughness: 0.08,
      metalness: 0,
      clearcoat: 0.25,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.0,
      transparent: true,
      opacity: 0.35,
    });

    const basicLabel = new MeshBasicMaterial({
      map: preTunedTexture,
    });

    const root = new Group();
    const clearcoatedMesh = new Mesh(geometry, clearcoatedMetal);
    const whiteEnamelMesh = new Mesh(geometry, whiteEnamel);
    const rawPhysicalMesh = new Mesh(geometry, rawPhysicalEnamel);
    const chalkyMesh = new Mesh(geometry, chalkyPolymer);
    const mirrorMesh = new Mesh(geometry, chromeMirror);
    const glassMesh = new Mesh(geometry, glassMaterial);
    const basicMesh = new Mesh(geometry, basicLabel);
    glassMesh.castShadow = false;
    glassMesh.receiveShadow = false;
    clearcoatedMesh.castShadow = false;
    clearcoatedMesh.receiveShadow = false;
    root.add(
      clearcoatedMesh,
      whiteEnamelMesh,
      rawPhysicalMesh,
      chalkyMesh,
      mirrorMesh,
      glassMesh,
      basicMesh,
    );

    enhanceGltfMaterials(root, 12);

    expect(root.userData.studioEnhanced).toBe(true);
    expect(clearcoatedMesh.castShadow).toBe(false);
    expect(clearcoatedMesh.receiveShadow).toBe(false);
    expect(clearcoatAlbedo.anisotropy).toBe(8);
    expect(clearcoatRoughnessMap.anisotropy).toBe(8);
    expect(clearcoatNormal.anisotropy).toBe(8);
    expect(clearcoatAo.anisotropy).toBe(8);
    expect(clearcoatMicroNormal.anisotropy).toBe(8);
    expect(clearcoatedMetal.roughness).toBeCloseTo(0.24, 4);
    expect(clearcoatedMetal.metalness).toBeCloseTo(0.82, 4);
    expect(clearcoatedMetal.clearcoat).toBeCloseTo(0.55, 4);
    expect(clearcoatedMetal.clearcoatRoughness).toBeCloseTo(0.14, 4);
    expect(clearcoatedMetal.envMapIntensity).toBeCloseTo(1.0, 4);
    expect(clearcoatedMetal.roughnessMap).toBe(clearcoatRoughnessMap);
    expect(clearcoatedMetal.bumpMap).toBeNull();
    expect(clearcoatedMetal.normalMap).toBe(clearcoatNormal);
    expect(clearcoatedMetal.aoMap).toBe(clearcoatAo);
    expect(clearcoatedMetal.userData.studioEnhanced).toBe(true);

    expect(whiteEnamel.roughness).toBeCloseTo(0.34, 4);
    expect(whiteEnamel.metalness).toBeCloseTo(0.04, 4);
    expect(whiteEnamel.envMapIntensity).toBeCloseTo(1.0, 4);
    expect(whiteEnamel.roughnessMap).toBeNull();
    expect(whiteEnamel.bumpMap).toBeNull();
    expect(whiteEnamel.normalMap).toBeNull();
    expect(whiteEnamel.aoMap).toBeNull();
    expect(whiteEnamel.userData.studioEnhanced).toBe(true);

    expect(rawPhysicalEnamel.roughness).toBeCloseTo(0.32, 4);
    expect(rawPhysicalEnamel.metalness).toBeCloseTo(0.08, 4);
    expect(rawPhysicalEnamel.clearcoat).toBe(0);
    expect(rawPhysicalEnamel.clearcoatRoughness).toBeCloseTo(0.22, 4);
    expect(rawPhysicalEnamel.envMapIntensity).toBeCloseTo(0.9, 4);
    expect(rawPhysicalEnamel.roughnessMap).toBeNull();
    expect(rawPhysicalEnamel.bumpMap).toBeNull();
    expect(rawPhysicalEnamel.normalMap).toBeNull();
    expect(rawPhysicalEnamel.aoMap).toBeNull();

    expect(chalkyPolymer.roughness).toBeCloseTo(0.99, 4);
    expect(chalkyPolymer.metalness).toBeCloseTo(0.05, 4);
    expect(chalkyPolymer.envMapIntensity).toBeCloseTo(1.0, 4);
    expect(chalkyPolymer.roughnessMap).toBeNull();
    expect(chalkyPolymer.bumpMap).toBeNull();

    expect(chromeMirror.metalness).toBeCloseTo(0.98, 4);
    expect(chromeMirror.roughness).toBeCloseTo(0.01, 4);
    expect(chromeMirror.envMapIntensity).toBeCloseTo(1.0, 4);
    expect(chromeMirror.roughnessMap).toBeNull();
    expect(chromeMirror.bumpMap).toBeNull();

    expect(glassMesh.receiveShadow).toBe(false);
    expect(glassMesh.castShadow).toBe(false);
    expect(glassMaterial.roughness).toBeCloseTo(0.08, 4);
    expect(glassMaterial.metalness).toBe(0);
    expect(glassMaterial.clearcoat).toBeCloseTo(0.25, 4);
    expect(glassMaterial.clearcoatRoughness).toBeCloseTo(0.05, 4);
    expect(glassMaterial.envMapIntensity).toBeCloseTo(1.0, 4);
    expect(glassMaterial.roughnessMap).toBeNull();
    expect(glassMaterial.bumpMap).toBeNull();

    expect(preTunedTexture.anisotropy).toBe(12);
    expect(basicLabel.userData.studioEnhanced).toBe(true);

    const traverseSpy = vi.spyOn(root, "traverse");
    chalkyPolymer.roughness = 0.55;
    chalkyPolymer.envMapIntensity = 0.77;
    enhanceGltfMaterials(root, 4);
    expect(traverseSpy).not.toHaveBeenCalled();
    expect(chalkyPolymer.roughness).toBeCloseTo(0.55, 4);
    expect(chalkyPolymer.envMapIntensity).toBeCloseTo(0.77, 4);
    traverseSpy.mockRestore();

    const secondaryRoot = new Group();
    const sharedMaterialTexture = new Texture();
    const freshMaterial = new MeshStandardMaterial({
      map: sharedMaterialTexture,
    });
    const secondaryMesh = new Mesh(geometry, [clearcoatedMetal, freshMaterial]);
    secondaryRoot.add(secondaryMesh);
    clearcoatAlbedo.anisotropy = 2;

    enhanceGltfMaterials(secondaryRoot);

    expect(clearcoatAlbedo.anisotropy).toBe(2);
    expect(sharedMaterialTexture.anisotropy).toBe(4);
    expect(freshMaterial.userData.studioEnhanced).toBe(true);
    expect(secondaryRoot.userData.studioEnhanced).toBe(true);

    disposeAsset(root);
    disposeAsset(secondaryRoot);
  });

  it("keeps authored textures intact and disposes them cleanly via disposeAsset without injecting extra maps", () => {
    const ownedAlbedo = new Texture();
    const material = new MeshStandardMaterial({
      metalness: 0.1,
      roughness: 0.35,
      map: ownedAlbedo,
    });
    const mesh = new Mesh(new BoxGeometry(0.2, 0.2, 0.2), material);
    const root = new Group();
    root.add(mesh);

    enhanceGltfMaterials(root, 4);
    expect(ownedAlbedo.anisotropy).toBe(4);
    expect(material.roughnessMap).toBeNull();
    expect(material.bumpMap).toBeNull();

    const ownedDisposeSpy = vi.spyOn(ownedAlbedo, "dispose");

    disposeAsset(root);

    expect(ownedDisposeSpy).toHaveBeenCalledOnce();
  });
});
