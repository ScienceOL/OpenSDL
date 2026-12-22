import { Mesh, Texture, type Material, type Object3D } from "three";
import { clampAnisotropy } from "./studioTextures";

function applyAnisotropyToMaterial(
  material: Material,
  targetAnisotropy: number,
): void {
  if (material.userData.studioEnhanced === true) {
    return;
  }

  for (const value of Object.values(material)) {
    if (value instanceof Texture && value.anisotropy < targetAnisotropy) {
      value.anisotropy = targetAnisotropy;
      value.needsUpdate = true;
    }
  }

  material.userData.studioEnhanced = true;
}

export function enhanceGltfMaterials(
  root: Object3D,
  maxAnisotropy?: number,
): void {
  if (root.userData.studioEnhanced === true) {
    return;
  }

  const targetAnisotropy = clampAnisotropy(maxAnisotropy ?? 4);

  root.traverse((node) => {
    if (!(node instanceof Mesh)) {
      return;
    }
    const materials = Array.isArray(node.material)
      ? node.material
      : [node.material];

    for (const material of materials) {
      if (material) {
        applyAnisotropyToMaterial(material, targetAnisotropy);
      }
    }
  });

  root.userData.studioEnhanced = true;
}
