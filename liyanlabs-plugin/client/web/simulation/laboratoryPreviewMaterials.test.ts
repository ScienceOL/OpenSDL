import "../__fixtures__/assetIO";
import { describe, expect, it } from "vitest";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "three";
import { applyLaboratoryPreviewMaterials } from "./laboratoryPreviewMaterials";

function model(meshCount = 3) {
  const root = new Group();
  for (let index = 0; index < meshCount; index++)
    root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
  return root;
}

describe("laboratory preview materials", () => {
  it("dresses geometry-only previews with deterministic device materials", () => {
    const root = model();

    applyLaboratoryPreviewMaterials(
      root,
      "scienceol/centrifuge-01-ef9e2050ec@1.0.0",
      0,
    );

    const materials = root.children.map((child) => (child as Mesh).material);
    expect(
      materials.every((material) => material instanceof MeshStandardMaterial),
    ).toBe(true);
    expect((materials[0] as MeshStandardMaterial).color.getHexString()).toBe(
      "252b30",
    );
    expect((materials[1] as MeshStandardMaterial).color.getHexString()).toBe(
      "c9ced1",
    );
    expect((materials[2] as MeshStandardMaterial).metalness).toBeGreaterThan(
      0.6,
    );
  });

  it("leaves authored GLTF materials untouched", () => {
    const root = model(1);
    const material = (root.children[0] as Mesh)
      .material as MeshStandardMaterial;
    material.color.set("#e84855");

    applyLaboratoryPreviewMaterials(
      root,
      "scienceol/heater-8f40a52e45@1.0.0",
      1,
    );

    expect((root.children[0] as Mesh).material).toBe(material);
    expect(material.color.getHexString()).toBe("e84855");
  });

  it("assigns a safe body finish to unknown geometry-only devices", () => {
    const root = model(1);

    applyLaboratoryPreviewMaterials(root, "scienceol/unknown@1.0.0", 0);

    const material = (root.children[0] as Mesh)
      .material as MeshStandardMaterial;
    expect(material.color.getHexString()).toBe("c9ced1");
    expect(material.roughness).toBeCloseTo(0.42);
  });
});
