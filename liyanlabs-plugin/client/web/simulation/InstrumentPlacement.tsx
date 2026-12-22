import { BenchPointer } from "./benchPlacement";
import { useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import {
  Box3,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type Object3D,
} from "three";
import { type RoomLayout } from "../../shared/core/environmentAsset";
import type { SceneVector } from "../../shared/hooks/useSimulationEnvironment";
import type { SimulationSceneEntity } from "../../shared/core/simulationSceneDisplay";
import type { LiveTwinSceneEntity } from "../../shared/core/liveLabSimulation";
import type { SimulationEntitySource } from "../../shared/core/simulationSelection";
import { CONTACT_SHADOW_EXCLUDED_USER_DATA } from "./studio";

const FLAT_ROTATION: [number, number, number] = [-Math.PI / 2, 0, 0];
const CROSSHAIR_DIMENSIONS: readonly [number, number, number][] = [
  [0.72, 0.0015, 0.0045],
  [0.0045, 0.0015, 0.72],
];
const POSITION_EPSILON = 1e-4;

type MoveCallbackResult = void | boolean | Promise<void | boolean>;

interface DragChildGroup {
  group: Group;
  offset: Vector3;
}

interface PendingDropRecord {
  key: string;
  id: string;
  source: SimulationEntitySource;
  group: Group;
  start: Vector3;
  destination: Vector3;
  children: DragChildGroup[];
}

interface PlaceableItem {
  key: string;
  id: string;
  position: SceneVector;
  parent: string | null;
  source: SimulationEntitySource;
  expectedDigest: string | null;
  movable: boolean;
}

function placementKey(source: SimulationEntitySource, id: string): string {
  return `${source}:${id}`;
}

function placementSourceOf(group: Group): SimulationEntitySource {
  return group.userData.placementSource === "live-twin"
    ? "live-twin"
    : "simulation";
}

function groupPlacementKey(group: Group): string {
  return placementKey(
    placementSourceOf(group),
    group.userData.placementId as string,
  );
}

export interface InstrumentPlacementProps {
  room: RoomLayout;
  revision: number;
  entities: SimulationSceneEntity[];
  liveTwins?: readonly LiveTwinSceneEntity[];
  onMove?: (
    id: string,
    position: SceneVector,
    revision: number,
  ) => MoveCallbackResult;
  onMoveLiveTwin?: (id: string, position: SceneVector) => MoveCallbackResult;
  onSelect: (id: string, source?: SimulationEntitySource) => void;
  onOverlap?: (value: boolean) => void;
}

export function computePhysicalBounds(root: Object3D): Box3 {
  root.updateWorldMatrix(true, true);
  const bounds = new Box3();
  const scratchBox = new Box3();
  const stack: Object3D[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!node.visible || node.userData.excludeFromContactShadows === true) {
      continue;
    }
    if (node instanceof InstancedMesh) {
      if (!node.boundingBox) {
        node.computeBoundingBox();
      }
      if (node.boundingBox) {
        scratchBox.copy(node.boundingBox).applyMatrix4(node.matrixWorld);
        bounds.union(scratchBox);
      }
    } else if (node instanceof Mesh && node.geometry) {
      if (!node.geometry.boundingBox) {
        node.geometry.computeBoundingBox();
      }
      if (node.geometry.boundingBox) {
        scratchBox
          .copy(node.geometry.boundingBox)
          .applyMatrix4(node.matrixWorld);
        bounds.union(scratchBox);
      }
    }
    for (const child of node.children) {
      stack.push(child);
    }
  }
  return bounds;
}

function applyGroupPosition(
  root: Group,
  children: readonly DragChildGroup[],
  position: Vector3,
  liftY = 0,
): void {
  root.position.set(position.x, position.y + liftY, position.z);
  root.updateMatrixWorld(true);
  for (const child of children) {
    child.group.position.copy(root.position).add(child.offset);
    child.group.updateMatrixWorld(true);
  }
}

function groupMatchesTuple(group: Group, expected: SceneVector): boolean {
  return (
    Math.abs(group.position.x - expected[0]) <= POSITION_EPSILON &&
    Math.abs(group.position.y - expected[1]) <= POSITION_EPSILON &&
    Math.abs(group.position.z - expected[2]) <= POSITION_EPSILON
  );
}

function vectorMatchesTuple(vector: Vector3, expected: SceneVector): boolean {
  return (
    Math.abs(vector.x - expected[0]) <= POSITION_EPSILON &&
    Math.abs(vector.y - expected[1]) <= POSITION_EPSILON &&
    Math.abs(vector.z - expected[2]) <= POSITION_EPSILON
  );
}

function isPromiseLike(
  value: MoveCallbackResult,
): value is Promise<void | boolean> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}

function buildPlaceableItems(
  entities: readonly SimulationSceneEntity[],
  liveTwins: readonly LiveTwinSceneEntity[],
  canMoveSimulation: boolean,
  canMoveLiveTwin: boolean,
): PlaceableItem[] {
  const items: PlaceableItem[] = [];
  for (const entity of entities) {
    items.push({
      key: placementKey("simulation", entity.id),
      id: entity.id,
      position: entity.position,
      parent: entity.parent,
      source: "simulation",
      expectedDigest: entity.asset?.digest ?? null,
      movable: canMoveSimulation,
    });
  }
  for (const twin of liveTwins) {
    items.push({
      key: placementKey("live-twin", twin.id),
      id: twin.id,
      position: twin.position,
      parent: twin.parent,
      source: "live-twin",
      expectedDigest: `twin:${twin.hardwareModelId}`,
      movable: canMoveLiveTwin,
    });
  }
  return items;
}

function isHitGroupReady(group: Group, item: PlaceableItem): boolean {
  if (!item.expectedDigest) return true;
  return group.children.some(
    (child) => child.userData.previewDigest === item.expectedDigest,
  );
}

export function InstrumentPlacement({
  room,
  revision,
  entities,
  liveTwins = [],
  onMove,
  onMoveLiveTwin,
  onSelect,
  onOverlap,
}: InstrumentPlacementProps) {
  const { gl, scene, camera, invalidate } = useThree();
  const guides = useRef<Group>(null);
  const marker = useRef<MeshBasicMaterial>(null);
  const reticleAccent = useRef<MeshBasicMaterial>(null);
  const activeDragKeysRef = useRef<Set<string>>(new Set());
  const pendingDropsRef = useRef<Map<string, PendingDropRecord>>(new Map());
  const latest = useRef({
    revision,
    entities,
    liveTwins,
    onMove,
    onMoveLiveTwin,
    onSelect,
    onOverlap,
  });
  latest.current = {
    revision,
    entities,
    liveTwins,
    onMove,
    onMoveLiveTwin,
    onSelect,
    onOverlap,
  };

  useEffect(() => {
    const items = buildPlaceableItems(
      entities,
      liveTwins,
      Boolean(onMove),
      Boolean(onMoveLiveTwin),
    );
    const itemsByKey = new Map(items.map((item) => [item.key, item]));
    let changed = false;

    for (const [pendingKey, pending] of Array.from(
      pendingDropsRef.current.entries(),
    )) {
      if (activeDragKeysRef.current.has(pendingKey)) {
        continue;
      }
      const authoritative = itemsByKey.get(pendingKey);
      if (!authoritative) {
        pendingDropsRef.current.delete(pendingKey);
        continue;
      }
      const mutationInFlight = pending.source === "simulation" && !onMove;
      if (
        mutationInFlight &&
        !vectorMatchesTuple(pending.destination, authoritative.position)
      ) {
        continue;
      }
      pendingDropsRef.current.delete(pendingKey);
      const authoritativePosition = new Vector3(...authoritative.position);
      if (!groupMatchesTuple(pending.group, authoritative.position)) {
        applyGroupPosition(
          pending.group,
          pending.children,
          authoritativePosition,
        );
        changed = true;
      }
    }

    for (const object of scene.children) {
      if (!(object instanceof Group) || !object.userData.placementId) {
        continue;
      }
      const itemKey = groupPlacementKey(object);
      if (
        activeDragKeysRef.current.has(itemKey) ||
        pendingDropsRef.current.has(itemKey)
      ) {
        continue;
      }
      const authoritative = itemsByKey.get(itemKey);
      if (!authoritative || groupMatchesTuple(object, authoritative.position)) {
        continue;
      }
      object.position.set(...authoritative.position);
      object.updateMatrixWorld(true);
      changed = true;
    }

    if (changed) {
      invalidate();
    }
  }, [
    entities,
    liveTwins,
    revision,
    onMove,
    onMoveLiveTwin,
    scene,
    invalidate,
  ]);

  useEffect(() => {
    const canvas = gl.domElement;
    const pointer = new BenchPointer(canvas, camera);
    let drag: {
      tap: (() => boolean) | undefined;
      pointer: number;
      revision: number;
      key: string;
      source: SimulationEntitySource;
      group: Group;
      id: string;
      start: Vector3;
      destination: Vector3;
      bounds: Box3;
      obstacles: Box3[];
      offset: Vector3;
      clientX: number;
      clientY: number;
      moved: boolean;
      valid: boolean;
      peers: SceneVector[];
      children: DragChildGroup[];
    } | null = null;

    function syncGroupsToAuthoritative(groups: readonly Group[]) {
      const items = buildPlaceableItems(
        latest.current.entities,
        latest.current.liveTwins,
        Boolean(latest.current.onMove),
        Boolean(latest.current.onMoveLiveTwin),
      );
      const itemsByKey = new Map(items.map((item) => [item.key, item]));
      for (const group of groups) {
        const item = itemsByKey.get(groupPlacementKey(group));
        if (item) {
          group.position.set(...item.position);
          group.updateMatrixWorld(true);
        }
      }
    }

    function revertPendingDrop(record: PendingDropRecord) {
      if (pendingDropsRef.current.get(record.key) !== record) {
        return;
      }
      pendingDropsRef.current.delete(record.key);
      if (activeDragKeysRef.current.has(record.key)) {
        return;
      }
      const items = buildPlaceableItems(
        latest.current.entities,
        latest.current.liveTwins,
        Boolean(latest.current.onMove),
        Boolean(latest.current.onMoveLiveTwin),
      );
      const authoritative = items.find((item) => item.key === record.key);
      const targetPosition = authoritative
        ? new Vector3(...authoritative.position)
        : record.start;
      applyGroupPosition(record.group, record.children, targetPosition);
      invalidate();
    }

    function down(event: PointerEvent) {
      if (drag) {
        event.stopImmediatePropagation();
        return;
      }
      if (event.button !== 0 || !event.isPrimary) return;
      pointer.project(event);
      const groups = scene.children.flatMap((object) =>
        object instanceof Group && object.userData.placementId ? [object] : [],
      );
      const items = buildPlaceableItems(
        latest.current.entities,
        latest.current.liveTwins,
        Boolean(latest.current.onMove),
        Boolean(latest.current.onMoveLiveTwin),
      );
      const itemsByKey = new Map(items.map((item) => [item.key, item]));
      for (const hit of pointer.ray.intersectObjects(groups, true)) {
        let object = hit.object;
        let tap: (() => boolean) | undefined;
        while (object.parent && !object.userData.placementId) {
          if (object.userData.tapControl) {
            const model = object;
            tap = () =>
              model.userData.tapControl?.(hit.object, event.shiftKey) ?? false;
          }
          object = object.parent;
        }
        if (!(object instanceof Group) || !object.userData.placementId)
          continue;
        const id = object.userData.placementId as string;
        const source = placementSourceOf(object);
        const key = placementKey(source, id);
        const item = itemsByKey.get(key);
        if (!item || !item.movable || !isHitGroupReady(object, item)) continue;
        const point = pointer.atHeight(object.position.y);
        if (!point) return;
        const parents = new Map(
          items
            .filter((entry) => entry.source === source)
            .map((entry) => [entry.id, entry.parent]),
        );
        const children = groups
          .filter((candidateGroup) => {
            if (placementSourceOf(candidateGroup) !== source) {
              return false;
            }
            let parent = parents.get(candidateGroup.userData.placementId);
            while (parent && parent !== id) parent = parents.get(parent);
            return parent === id;
          })
          .map((group) => ({
            group,
            offset: group.position.clone().sub(object.position),
          }));
        const bounds = computePhysicalBounds(object);
        for (const child of children) {
          bounds.union(computePhysicalBounds(child.group));
        }
        const moving = new Set([
          object,
          ...children.map((child) => child.group),
        ]);
        pendingDropsRef.current.delete(key);
        activeDragKeysRef.current.clear();
        activeDragKeysRef.current.add(key);
        for (const child of children) {
          activeDragKeysRef.current.add(groupPlacementKey(child.group));
        }
        latest.current.onOverlap?.(false);
        drag = {
          bounds: bounds.translate(object.position.clone().negate()),
          obstacles: groups
            .filter((candidateGroup) => !moving.has(candidateGroup))
            .map((candidateGroup) => computePhysicalBounds(candidateGroup)),
          destination: object.position.clone(),
          tap,
          children,
          pointer: event.pointerId,
          revision: latest.current.revision,
          key,
          source: item.source,
          group: object,
          id,
          start: object.position.clone(),
          offset: object.position.clone().sub(point),
          clientX: event.clientX,
          clientY: event.clientY,
          moved: false,
          valid: false,
          peers: items
            .filter((entry) => entry.key !== key && !entry.parent)
            .map((entry) => entry.position),
        };
        event.stopImmediatePropagation();
        canvas.setPointerCapture(event.pointerId);
        break;
      }
    }
    function move(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.pointer) return;
      event.stopImmediatePropagation();
      if (
        drag.source === "simulation" &&
        drag.revision !== latest.current.revision
      ) {
        end();
        return;
      }
      if (
        !drag.moved &&
        Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) <
          4
      )
        return;
      drag.moved = true;
      invalidate();
      const position = pointer.placement(event, room, drag.peers, drag.offset);
      drag.valid = !!position;
      if (guides.current) guides.current.visible = !!position;
      if (position) {
        const destination = drag.destination.set(...position);
        const footprint = drag.bounds.clone().translate(destination);
        const overlap = drag.obstacles.some((box) =>
          footprint.intersectsBox(box),
        );
        latest.current.onOverlap?.(overlap);
        drag.valid = !overlap;
        const accentHex = overlap ? "#e11d48" : "#14b8a6";
        marker.current?.color.set(accentHex);
        reticleAccent.current?.color.set(accentHex);
        applyGroupPosition(drag.group, drag.children, destination, 0.09);
        guides.current?.position.set(
          position[0],
          position[1] + 0.004,
          position[2],
        );
      } else {
        latest.current.onOverlap?.(false);
        applyGroupPosition(drag.group, drag.children, drag.start);
      }
    }
    function end(event?: PointerEvent) {
      if (!drag || (event && drag.pointer !== event.pointerId)) return;
      const active = drag;
      const current =
        active.source === "live-twin" ||
        active.revision === latest.current.revision;
      if (current && event?.type === "pointerup") move(event);
      invalidate();
      drag = null;
      activeDragKeysRef.current.clear();
      event?.stopImmediatePropagation();
      if (guides.current) guides.current.visible = false;
      if (canvas.hasPointerCapture(active.pointer))
        canvas.releasePointerCapture(active.pointer);
      if (!current) {
        syncGroupsToAuthoritative([
          active.group,
          ...active.children.map((child) => child.group),
        ]);
        latest.current.onOverlap?.(false);
        return;
      }
      if (event?.type === "pointerup") {
        if (!active.moved) {
          applyGroupPosition(active.group, active.children, active.start);
          if (!active.tap?.())
            latest.current.onSelect(active.id, active.source);
          return;
        }
        if (active.valid) {
          applyGroupPosition(active.group, active.children, active.destination);
          latest.current.onOverlap?.(false);
          const record: PendingDropRecord = {
            key: active.key,
            id: active.id,
            source: active.source,
            group: active.group,
            start: active.start.clone(),
            destination: active.destination.clone(),
            children: active.children,
          };
          pendingDropsRef.current.set(active.key, record);
          let moveResult: MoveCallbackResult;
          try {
            if (active.source === "live-twin") {
              moveResult = latest.current.onMoveLiveTwin?.(
                active.id,
                active.destination.toArray(),
              );
            } else {
              moveResult = latest.current.onMove?.(
                active.id,
                active.destination.toArray(),
                active.revision,
              );
            }
          } catch {
            revertPendingDrop(record);
            return;
          }
          if (moveResult === false) {
            revertPendingDrop(record);
            return;
          }
          if (isPromiseLike(moveResult)) {
            void moveResult.then(
              (outcome) => {
                if (outcome === false) {
                  revertPendingDrop(record);
                }
              },
              () => {
                revertPendingDrop(record);
              },
            );
          }
          return;
        }
      }
      applyGroupPosition(active.group, active.children, active.start);
      latest.current.onOverlap?.(false);
    }
    canvas.addEventListener("pointerdown", down, true);
    canvas.addEventListener("pointermove", move, true);
    for (const type of [
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ] as const)
      canvas.addEventListener(type, end, true);
    return () => {
      end();
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", move, true);
      for (const type of [
        "pointerup",
        "pointercancel",
        "lostpointercapture",
      ] as const)
        canvas.removeEventListener(type, end, true);
    };
  }, [gl, scene, camera, room, invalidate]);
  return (
    <group
      ref={guides}
      visible={false}
      userData={CONTACT_SHADOW_EXCLUDED_USER_DATA}
    >
      <mesh rotation={FLAT_ROTATION}>
        <circleGeometry args={[0.255, 64]} />
        <meshBasicMaterial
          color="#0f172a"
          transparent
          opacity={0.14}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[0, 0.001, 0]} rotation={FLAT_ROTATION}>
        <ringGeometry args={[0.255, 0.274, 64]} />
        <meshBasicMaterial
          ref={marker}
          color="#14b8a6"
          transparent
          opacity={0.86}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh position={[0, 0.0015, 0]} rotation={FLAT_ROTATION}>
        <ringGeometry args={[0.11, 0.118, 48]} />
        <meshBasicMaterial
          ref={reticleAccent}
          color="#14b8a6"
          transparent
          opacity={0.45}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      {CROSSHAIR_DIMENSIONS.map(([axisX, axisY, axisZ]) => (
        <mesh key={axisX} position={[0, 0.0015, 0]}>
          <boxGeometry args={[axisX, axisY, axisZ]} />
          <meshBasicMaterial
            color="#2dd4bf"
            transparent
            opacity={0.38}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
}
