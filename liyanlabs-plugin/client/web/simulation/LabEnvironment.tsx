import { useLayoutEffect, useMemo, useState } from "react";
import type { SimulationDisplayEntity } from "../../shared/core/simulationSceneDisplay";
import { AGV_ROUTE } from "../../shared/core/simulationWorkstation";
import type { LaboratoryPartInstance } from "./laboratoryMaterialPolicy";
import { LabIsland } from "./LabIsland";
import { useLaboratoryKit } from "./LaboratoryKit";
import { laboratoryRoomFor } from "./laboratoryRoom";

const authoredRoom = laboratoryRoomFor([]);
const authoredWidth = authoredRoom.bounds.max[0] - authoredRoom.bounds.min[0];
const authoredDepth = authoredRoom.bounds.max[2] - authoredRoom.bounds.min[2];

export function LabEnvironment({
  entities,
  roomType,
  dark,
  showGrid,
}: {
  entities: SimulationDisplayEntity[];
  roomType?: import("../../shared/core/simulationWorkstation").LaboratoryRoom;
  dark: boolean;
  showGrid: boolean;
}) {
  const kit = useLaboratoryKit();
  const {
    islands,
    floorY,
    wallHeight,
    luminaires,
    staticLighting,
    ceilingY,
    bounds: { min, max },
  } = laboratoryRoomFor(entities, roomType);
  const width = max[0] - min[0],
    depth = max[2] - min[2];
  const centerX = (min[0] + max[0]) / 2,
    centerZ = (min[2] + max[2]) / 2;
  const [room, setRoom] = useState<Record<
    "floor" | "rear" | "side" | "structure" | "exterior",
    LaboratoryPartInstance
  > | null>(null);
  useLayoutEffect(() => {
    const owned = {
      floor: kit.clonePart("floor", staticLighting),
      rear: kit.clonePart("rear_wall", staticLighting),
      side: kit.clonePart("side_wall", staticLighting),
      structure: kit.clonePart("ceiling_structure", staticLighting),
      exterior: kit.clonePart("exterior"),
    };
    setRoom(owned);
    return () => Object.values(owned).forEach((part) => part.dispose());
  }, [kit, staticLighting]);
  const ceiling = useMemo(
    () =>
      Array.from({ length: luminaires.length }, () =>
        kit.clonePart("ceiling_panel"),
      ),
    [kit, luminaires.length],
  );
  if (!room) return null;
  return (
    <group>
      <primitive
        object={room.floor}
        position={[centerX, floorY, centerZ]}
        scale={[width / authoredWidth, 1, depth / authoredDepth]}
      />
      <primitive
        object={room.rear}
        position={[centerX, floorY, min[2]]}
        scale={[width / authoredWidth, wallHeight / 3.6, 1]}
      />
      <primitive
        object={room.side}
        position={[min[0], floorY, centerZ]}
        scale={[1, wallHeight / 3.6, depth / authoredDepth]}
      />
      <primitive
        object={room.structure}
        position={[centerX, ceilingY, centerZ]}
        scale={[width / authoredWidth, 1, depth / authoredDepth]}
      />
      <primitive
        object={room.exterior}
        position={[centerX, floorY, min[2]]}
        scale={[width / authoredWidth, wallHeight / authoredRoom.wallHeight, 1]}
      />
      {islands.map((island, index) => (
        <LabIsland
          key={island.id}
          island={island}
          dark={dark}
          decorated={index < 4}
          floorY={floorY}
          lightingPolicy={staticLighting}
        />
      ))}
      {ceiling.map((panel, index) => (
        <primitive
          key={index}
          object={panel}
          position={luminaires[index].fixturePosition}
        />
      ))}
      {AGV_ROUTE.slice(1).map(([x, z], index) => {
        const [ax, az] = AGV_ROUTE[index];
        return (
          <mesh
            key={index}
            position={[(x + ax) / 2, floorY + 0.002, (z + az) / 2]}
            rotation={[-Math.PI / 2, 0, -Math.atan2(x - ax, z - az)]}
            dispose={undefined}
          >
            <planeGeometry args={[0.018, Math.hypot(x - ax, z - az)]} />
            <meshStandardMaterial
              color="#b2aa8c"
              roughness={0.8}
              transparent
              opacity={0.35}
              depthWrite={false}
            />
          </mesh>
        );
      })}
      {showGrid && (
        <gridHelper
          args={[
            Math.max(width, depth),
            Math.min(80, Math.max(2, Math.ceil(Math.max(width, depth) * 2))),
            "#a8afaa",
            "#b8bfbb",
          ]}
          position={[centerX, floorY + 0.003, centerZ]}
          dispose={undefined}
        />
      )}
    </group>
  );
}
