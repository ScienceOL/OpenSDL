import { Children, isValidElement, type ReactElement } from "react";
import { Box3, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  BenchSelectionRing,
  computeFootprintRadius,
} from "./BenchSelectionRing";
import { CONTACT_SHADOW_EXCLUDED_USER_DATA } from "./studio";

function collectElements(
  node: ReactElement,
  predicate: (element: ReactElement) => boolean,
): ReactElement[] {
  const matches: ReactElement[] = [];
  const visit = (current: unknown) => {
    if (!isValidElement(current)) {
      return;
    }
    if (predicate(current)) {
      matches.push(current);
    }
    const props = current.props as { children?: unknown };
    Children.forEach(props.children as React.ReactNode, visit);
  };
  visit(node);
  return matches;
}

describe("BenchSelectionRing", () => {
  it("renders an open double-ring selection reticle with excluded shadow metadata and no interior disc", () => {
    const radius = 0.28;
    const tree = BenchSelectionRing({ radius });
    expect(tree.type).toBe("group");
    const groupProps = tree.props as {
      userData: typeof CONTACT_SHADOW_EXCLUDED_USER_DATA;
    };
    expect(groupProps.userData).toBe(CONTACT_SHADOW_EXCLUDED_USER_DATA);

    const circles = collectElements(
      tree,
      (element) => element.type === "circleGeometry",
    );
    expect(circles).toHaveLength(0);

    const meshes = collectElements(tree, (element) => element.type === "mesh");
    expect(meshes).toHaveLength(2);
    for (const meshElement of meshes) {
      const meshProps = meshElement.props as {
        renderOrder: number;
        userData?: unknown;
      };
      expect(meshProps.renderOrder).toBe(2);
      expect(meshProps.userData).toBeUndefined();
    }

    const ringGeometries = collectElements(
      tree,
      (element) => element.type === "ringGeometry",
    );
    expect(ringGeometries).toHaveLength(2);
    const primaryArgs = (
      ringGeometries[0].props as { args: [number, number, number] }
    ).args;
    const haloArgs = (
      ringGeometries[1].props as { args: [number, number, number] }
    ).args;
    expect(primaryArgs[0]).toBeCloseTo(radius - 0.006, 6);
    expect(primaryArgs[1]).toBeCloseTo(radius + 0.003, 6);
    expect(primaryArgs[2]).toBe(72);
    expect(haloArgs[0]).toBeCloseTo(radius + 0.003, 6);
    expect(haloArgs[1]).toBeCloseTo(radius + 0.015, 6);
    expect(haloArgs[2]).toBe(72);

    const materials = collectElements(
      tree,
      (element) => element.type === "meshBasicMaterial",
    );
    expect(materials).toHaveLength(2);
    expect(materials[0].props).toMatchObject({
      color: "#14b8a6",
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false,
    });
    expect(materials[1].props).toMatchObject({
      color: "#14b8a6",
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      toneMapped: false,
    });
  });

  it("clamps inner ring radius to 0.12 m for compact instruments and computes bounded footprint radii", () => {
    const compactTree = BenchSelectionRing({ radius: 0.12 });
    const ringGeometries = collectElements(
      compactTree,
      (element) => element.type === "ringGeometry",
    );
    const primaryArgs = (
      ringGeometries[0].props as { args: [number, number, number] }
    ).args;
    expect(primaryArgs[0]).toBe(0.12);
    expect(primaryArgs[1]).toBeCloseTo(0.123, 6);

    expect(computeFootprintRadius(new Box3())).toBe(0.24);
    const standardBounds = new Box3(
      new Vector3(-0.15, 0, -0.2),
      new Vector3(0.15, 0.4, 0.2),
    );
    expect(computeFootprintRadius(standardBounds)).toBeCloseTo(0.285, 6);
  });
});
