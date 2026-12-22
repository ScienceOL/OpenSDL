import { describe, expect, it, vi } from "vitest";
import { Box3, Mesh, Vector3, type BufferGeometry } from "three";
import { studio516Room } from "../../../shared/core/environmentAsset";
import { createStudioMaterialSet } from "./studio516Materials";
import {
  STUDIO_516_DIMENSIONS,
  STUDIO_516_ROOM_BOUNDS,
  buildStudio516BenchGroup,
} from "./Studio516Bench";

describe("buildStudio516BenchGroup", () => {
  it("matches exact Lab 516 bench dimensions, non-coplanar drip rim, room bounds, and optical breadboard top at 0.874m", () => {
    const materials = createStudioMaterialSet({ maxAnisotropy: 4 });
    const bench = buildStudio516BenchGroup(materials);

    expect(STUDIO_516_ROOM_BOUNDS.min).toEqual(studio516Room.layout.bounds.min);
    expect(STUDIO_516_ROOM_BOUNDS.max).toEqual(studio516Room.layout.bounds.max);

    const structure = bench.getObjectByName("studio516_bench_structure");
    expect(structure).toBeDefined();

    const structureBounds = new Box3().setFromObject(structure!);
    const structureSize = new Vector3();
    structureBounds.getSize(structureSize);

    expect(structureBounds.min.x).toBeCloseTo(-2.775, 4);
    expect(structureBounds.max.x).toBeCloseTo(2.775, 4);
    expect(structureBounds.min.y).toBeCloseTo(0, 4);
    expect(structureBounds.max.y).toBeCloseTo(
      STUDIO_516_DIMENSIONS.surfaceY +
        STUDIO_516_DIMENSIONS.dripChannelProudHeight,
      4,
    );
    expect(structureBounds.min.z).toBeCloseTo(-1.5, 4);
    expect(structureBounds.max.z).toBeCloseTo(0, 4);
    expect(structureSize.x).toBeCloseTo(5.55, 4);
    expect(structureSize.z).toBeCloseTo(1.5, 4);

    const epoxySlab = bench.getObjectByName("studio516_epoxy_slab");
    expect(epoxySlab).toBeDefined();
    const slabBounds = new Box3().setFromObject(epoxySlab!);
    expect(slabBounds.min.y).toBeCloseTo(0.828, 4);
    expect(slabBounds.max.y).toBeCloseTo(0.86, 4);

    const dripChannels = bench.getObjectByName("studio516_drip_channels");
    expect(dripChannels).toBeInstanceOf(Mesh);
    const dripBounds = new Box3().setFromObject(dripChannels!);
    expect(dripBounds.max.y).toBeGreaterThan(slabBounds.max.y + 0.0004);
    expect(dripBounds.max.y).toBeLessThan(0.8608);

    const plinth = bench.getObjectByName("studio516_plinth");
    expect(plinth).toBeDefined();
    const plinthBounds = new Box3().setFromObject(plinth!);
    expect(plinthBounds.min.y).toBeCloseTo(0.006, 4);
    expect(plinthBounds.max.y).toBeCloseTo(0.095, 4);

    const levelingFeet = bench.getObjectByName("studio516_leveling_feet");
    expect(levelingFeet).toBeInstanceOf(Mesh);
    const feetBounds = new Box3().setFromObject(levelingFeet!);
    expect(feetBounds.min.y).toBeCloseTo(0, 4);

    const cabinetSteel = bench.getObjectByName("studio516_cabinet_steel");
    expect(cabinetSteel).toBeInstanceOf(Mesh);

    const breadboard = bench.getObjectByName("studio516_optical_breadboard");
    expect(breadboard).toBeInstanceOf(Mesh);
    const breadboardBounds = new Box3().setFromObject(breadboard!);
    const breadboardSize = new Vector3();
    const breadboardCenter = new Vector3();
    breadboardBounds.getSize(breadboardSize);
    breadboardBounds.getCenter(breadboardCenter);

    expect(breadboardSize.x).toBeCloseTo(0.8, 4);
    expect(breadboardSize.y).toBeCloseTo(0.014, 4);
    expect(breadboardSize.z).toBeCloseTo(0.65, 4);
    expect(breadboardCenter.x).toBeCloseTo(1.675, 4);
    expect(breadboardCenter.y).toBeCloseTo(0.867, 4);
    expect(breadboardCenter.z).toBeCloseTo(-0.33, 4);
    expect(breadboardBounds.min.y).toBeCloseTo(0.86, 4);
    expect(breadboardBounds.max.y).toBeCloseTo(
      STUDIO_516_DIMENSIONS.breadboard.topY,
      4,
    );
    expect(breadboardBounds.max.y).toBeCloseTo(0.874, 4);

    const breadboardMesh = breadboard as Mesh;
    expect(Array.isArray(breadboardMesh.material)).toBe(true);
    const faceMaterials = breadboardMesh.material as unknown[];
    expect(faceMaterials[0]).toBe(materials.opticalBreadboardEdge);
    expect(faceMaterials[1]).toBe(materials.opticalBreadboard);
    expect(breadboardMesh.geometry.groups).toHaveLength(2);

    const pendantHousing = bench.getObjectByName("studio516_pendant_housing");
    expect(pendantHousing).toBeInstanceOf(Mesh);
    const pendantBounds = new Box3().setFromObject(pendantHousing!);
    expect(pendantBounds.min.y).toBeGreaterThanOrEqual(0.8739);
    expect(bench.getObjectByName("studio516_pendant_screen")).toBeInstanceOf(
      Mesh,
    );
    expect(bench.getObjectByName("studio516_pendant_keys")).toBeInstanceOf(
      Mesh,
    );
    expect(bench.getObjectByName("studio516_estop_red")).toBeInstanceOf(Mesh);
    expect(bench.getObjectByName("studio516_estop_yellow")).toBeInstanceOf(
      Mesh,
    );
    expect(bench.getObjectByName("studio516_power_outlets")).toBeInstanceOf(
      Mesh,
    );

    bench.dispose();
    materials.dispose();
  });

  it("batches bench geometry into under 20 draw calls, disables micro-trim shadows, and disposes cleanly", () => {
    const materials = createStudioMaterialSet();
    const bench = buildStudio516BenchGroup(materials);

    const microTrimNames = new Set([
      "studio516_drip_channels",
      "studio516_power_outlets",
      "studio516_pendant_keys",
      "studio516_pendant_screen",
    ]);
    const uniqueGeometries = new Set<BufferGeometry>();
    let meshCount = 0;
    let drawCallCount = 0;
    bench.traverse((node) => {
      if (node instanceof Mesh) {
        meshCount += 1;
        drawCallCount += Math.max(1, node.geometry.groups.length);
        expect(node.castShadow).toBe(!microTrimNames.has(node.name));
        expect(node.receiveShadow).toBe(true);
        uniqueGeometries.add(node.geometry);
      }
    });

    expect(meshCount).toBe(18);
    expect(drawCallCount).toBe(19);
    const geometrySpies = [...uniqueGeometries].map((geometry) =>
      vi.spyOn(geometry, "dispose"),
    );
    const benchtopMaterialSpy = vi.spyOn(materials.benchtop, "dispose");

    bench.dispose();
    bench.dispose();

    for (const spy of geometrySpies) {
      expect(spy).toHaveBeenCalledOnce();
    }
    expect(benchtopMaterialSpy).not.toHaveBeenCalled();

    materials.dispose();
    expect(benchtopMaterialSpy).toHaveBeenCalledOnce();
  });
});
