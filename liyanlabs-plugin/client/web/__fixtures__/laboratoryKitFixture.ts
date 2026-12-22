import {
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  Object3D,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
} from "three";
import manifest from "../../assets/laboratory/photoreal/manifest.json";

/** Synthetic geometry at loader IO; the real resource validator/boundary still run. */
export function laboratoryKitSource() {
  const scene = new Group();
  for (const name of manifest.groups) {
    const part = new Object3D();
    part.name = name;
    for (const entry of manifest.lightmaps.filter((item) =>
      item.material.startsWith(`${name}__`),
    )) {
      const geometry = new BoxGeometry();
      geometry.setAttribute(
        "uv1",
        new Float32BufferAttribute(new Float32Array(48), 2),
      );
      const material = new MeshStandardMaterial();
      material.name = entry.material;
      const mesh = new Mesh(geometry, material);
      mesh.name = "display_surface_3";
      mesh.userData = { name: "display_surface", lighting: "static" };
      part.add(mesh);
    }
    if (!part.children.length) {
      const moving = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
      moving.userData.lighting = "realtime";
      part.add(moving);
    }
    if (name === "rear_wall") {
      const glass = new Mesh(
        new BoxGeometry(),
        new MeshPhysicalMaterial({ transmission: 1 }),
      );
      glass.userData.lighting = "static";
      glass.name = "Window glazing";
      part.add(glass);
    }
    if (name === "instrument_stirrer" || name === "instrument_valve") {
      const moving = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
      moving.name =
        name === "instrument_stirrer" ? "stirring_bar" : "valve_handle";
      moving.userData = { lighting: "realtime", name: moving.name };
      part.add(moving);
    }
    scene.add(part);
  }
  return { scene, scenes: [scene] };
}
