import {
  Box3,
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
  type Object3D,
} from "three";
/** A small front-facing plane owns UV0, unlike the kit's packed screen atlas. */
export function createInstrumentDisplay(slot: Object3D) {
  const bounds = new Box3().setFromObject(slot),
    size = bounds.getSize(new Vector3());
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 192;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Instrument display canvas unavailable");
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(
    new PlaneGeometry(size.x * 0.94, size.y * 0.88),
    new MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
  mesh.name = "telemetry_display";
  mesh.position.copy(bounds.getCenter(new Vector3()));
  mesh.position.z = bounds.max.z + 0.0006;
  let previous = "",
    disposed = false;
  return {
    mesh,
    texture,
    update(value: number | null, unit: string, online: boolean) {
      const reading = value === null ? "—" : value.toFixed(0);
      const key = `${reading}:${unit}:${online}`;
      if (key === previous) return;
      previous = key;
      context.fillStyle = "#132321";
      context.fillRect(0, 0, 512, 192);
      context.fillStyle = online ? "#b5d2c4" : "#83958e";
      context.font = "500 92px monospace";
      context.textAlign = "left";
      context.fillText(reading, 24, 126);
      context.font = "40px monospace";
      context.textAlign = "right";
      context.fillText(unit, 488, 124);
      texture.needsUpdate = true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      texture.dispose();
    },
  };
}
