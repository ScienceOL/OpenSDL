import { INSTRUMENT_SLOT_SIZE } from "../../shared/core/simulationWorkstation";
import {
  Box3,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  Line,
  Points,
  SkinnedMesh,
  type Skeleton,
  Texture,
  Vector3,
  type Object3D,
  type Material,
  type BufferGeometry,
} from "three";

export function isMaterialTranslucent(material: Material): boolean {
  if (material instanceof MeshPhysicalMaterial && material.transmission > 0) {
    return true;
  }
  return material.transparent && material.opacity < 1;
}

export function fitAssetToSlot(model: Object3D): Group {
  const bounds = new Box3().setFromObject(model);
  const size = bounds.getSize(new Vector3());
  if (
    bounds.isEmpty() ||
    ![size.x, size.y, size.z].every(Number.isFinite) ||
    Math.max(size.x, size.y, size.z) <= 0
  )
    throw new Error("Empty model");
  const center = bounds.getCenter(new Vector3());
  const scale = Math.min(
    INSTRUMENT_SLOT_SIZE / Math.max(size.x, 0.001),
    0.6 / Math.max(size.y, 0.001),
    INSTRUMENT_SLOT_SIZE / Math.max(size.z, 0.001),
  );
  const wrapper = new Group();
  wrapper.add(model);
  wrapper.scale.setScalar(scale);
  wrapper.position.set(
    -center.x * scale,
    -bounds.min.y * scale,
    -center.z * scale,
  );
  return wrapper;
}

export function configureAssetShadows(model: Object3D): void {
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    const hasOpaqueMaterial = materials.some(
      (material) => !isMaterialTranslucent(material),
    );
    object.castShadow = hasOpaqueMaterial;
    object.receiveShadow = true;
    if (materials.length > 0 && !hasOpaqueMaterial) {
      object.userData.excludeFromContactShadows = true;
    }
  });
}

export function disposeAsset(...models: Object3D[]): void {
  const geometries = new Set<BufferGeometry>(),
    materials = new Set<Material>(),
    textures = new Set<Texture>(),
    skeletons = new Set<Skeleton>(),
    bitmaps = new Set<ImageBitmap>();
  for (const model of models)
    model.traverse((object) => {
      if (
        !(
          object instanceof Mesh ||
          object instanceof Line ||
          object instanceof Points
        )
      )
        return;
      geometries.add(object.geometry);
      if (object instanceof SkinnedMesh) skeletons.add(object.skeleton);
      for (const material of Array.isArray(object.material)
        ? object.material
        : [object.material]) {
        if (!material) continue;
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof Texture) {
            textures.add(value);
          }
        }
      }
    });
  skeletons.forEach((skeleton) => skeleton.dispose());
  for (const texture of textures) {
    const image: unknown = texture.source.data;
    if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap)
      bitmaps.add(image);
    texture.dispose();
  }
  bitmaps.forEach((bitmap) => bitmap.close());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}
