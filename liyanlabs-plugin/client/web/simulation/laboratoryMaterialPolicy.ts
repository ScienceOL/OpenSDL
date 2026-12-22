import {
  Group,
  Mesh,
  MeshStandardMaterial,
  ShaderChunk,
  type Object3D,
} from "three";

export type LaboratoryLightingPolicy = "baked" | "realtime";

/** Three 0.184: IBL diffuse is accumulated by RE_IndirectSpecular_Physical.
 * Preserve its radiance and multiscattering terms, suppress only diffuse when
 * a placement atlas already owns the receiver's indirect diffuse illumination.
 */
export function bindBakedIndirectPolicy(material: MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    const source = ShaderChunk.lights_physical_pars_fragment;
    const anchor = "reflectedLight.indirectDiffuse += indirectDiffuse;";
    if (source.split(anchor).length !== 2)
      throw new Error("Unsupported Three indirect lighting shader");
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_physical_pars_fragment>",
      source.replace(anchor, `#ifndef USE_LIGHTMAP\n\t${anchor}\n\t#endif`),
    );
  };
  material.customProgramCacheKey = () => "laboratory-baked-diffuse-three-184";
}

/** Nodes belong to the placement; only realtime material overrides are local. */
export class LaboratoryPartInstance extends Group {
  private readonly ownedMaterials = new Map<
    MeshStandardMaterial,
    MeshStandardMaterial
  >();

  constructor(source: Object3D, policy: LaboratoryLightingPolicy) {
    super();
    const subtree = source.clone(true);
    subtree.traverse((node) => {
      if (typeof node.userData.name === "string")
        node.name = node.userData.name;
      if (!(node instanceof Mesh) || policy === "baked") return;
      const localMaterial = (material: MeshStandardMaterial) => {
        let owned = this.ownedMaterials.get(material);
        if (!owned) {
          owned = material.clone();
          owned.lightMap = null;
          // Material.clone does not copy onBeforeCompile; use standard realtime IBL.
          this.ownedMaterials.set(material, owned);
        }
        return owned;
      };
      node.material = Array.isArray(node.material)
        ? node.material.map(localMaterial)
        : localMaterial(node.material);
    });
    this.name = source.name;
    this.add(subtree);
  }

  dispose() {
    this.ownedMaterials.forEach((material) => material.dispose());
    this.ownedMaterials.clear();
  }
}
