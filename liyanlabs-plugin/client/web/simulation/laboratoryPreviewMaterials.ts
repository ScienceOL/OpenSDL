import {
  Mesh,
  MeshStandardMaterial,
  type Material,
  type Object3D,
} from "three";

type MaterialSpec = {
  color: string;
  metalness: number;
  roughness: number;
};

const BODY: MaterialSpec = {
  color: "#c9ced1",
  metalness: 0.08,
  roughness: 0.42,
};
const DARK_PANEL: MaterialSpec = {
  color: "#252b30",
  metalness: 0.16,
  roughness: 0.28,
};
const BRUSHED_METAL: MaterialSpec = {
  color: "#83909a",
  metalness: 0.78,
  roughness: 0.26,
};
const BLUE_ACCENT: MaterialSpec = {
  color: "#407a96",
  metalness: 0.38,
  roughness: 0.3,
};

const DEFAULT_PALETTE = [BODY];
const DEVICE_PALETTES: Record<string, readonly MaterialSpec[]> = {
  centrifuge: [DARK_PANEL, BODY, BRUSHED_METAL, BLUE_ACCENT],
  heatingplate: [BODY, DARK_PANEL, BRUSHED_METAL, BLUE_ACCENT],
  "gc-ms": [BODY, DARK_PANEL, BRUSHED_METAL],
  "icp-ms": [BODY, DARK_PANEL, BRUSHED_METAL],
  heater: [BODY, DARK_PANEL, BRUSHED_METAL],
  electronicscale: [DARK_PANEL, BODY, BRUSHED_METAL],
  mufflefurnace: [BODY, DARK_PANEL, BRUSHED_METAL],
  vacuumsterilizer: [BODY, DARK_PANEL, BRUSHED_METAL],
};

function paletteFor(identity: string): readonly MaterialSpec[] {
  const normalized = identity.toLowerCase();
  const entry = Object.entries(DEVICE_PALETTES).find(([name]) =>
    normalized.includes(name),
  );
  return entry?.[1] ?? DEFAULT_PALETTE;
}

function materialFromSpec(spec: MaterialSpec): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: spec.color,
    metalness: spec.metalness,
    roughness: spec.roughness,
    envMapIntensity: 0.9,
  });
}

function disposeMaterial(material: Material): void {
  material.dispose();
}

/**
 * GLB previews in the Hub can be geometry-only. Give those previews a stable
 * device finish while leaving authored GLTF materials completely untouched.
 */
export function applyLaboratoryPreviewMaterials(
  model: Object3D,
  identity: string,
  authoredMaterialCount: number,
): void {
  if (authoredMaterialCount > 0) return;
  const palette = paletteFor(identity);
  let meshIndex = 0;
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const index = meshIndex++;
    const previous = Array.isArray(object.material)
      ? object.material
      : [object.material];
    previous.forEach(disposeMaterial);
    const specs = Array.isArray(object.material)
      ? object.material.map(
          (_, groupIndex) => palette[(index + groupIndex) % palette.length],
        )
      : [palette[index % palette.length]];
    object.material = specs.map(materialFromSpec);
    if (object.material.length === 1) object.material = object.material[0];
  });
}
