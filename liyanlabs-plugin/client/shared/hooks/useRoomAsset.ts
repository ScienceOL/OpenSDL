import { useQuery } from "@tanstack/react-query";
import { callOpenSDLTool } from "../core/opensdlClient";
import { useOpenSDL } from "../runtime";
import {
  defaultRoom,
  resolveBuiltinRoom,
  type ResolvedEnvironment,
  type RoomLayout,
} from "../core/environmentAsset";

export interface SimulationRoomRpcResponse {
  room_ref: string;
  manifest_digest: string;
  preview_digest: string;
  layout: RoomLayout;
}

export function roomAssetRootQueryKey(identity: string) {
  return ["opensdl-room", identity] as const;
}

export function roomAssetQueryKey(
  identity: string,
  roomRef = defaultRoom.ref,
) {
  return [...roomAssetRootQueryKey(identity), roomRef] as const;
}

export function useRoomAsset(ref = defaultRoom.ref, enabled = true) {
  const context = useOpenSDL();
  const builtin = resolveBuiltinRoom(ref);
  return useQuery({
    queryKey: roomAssetQueryKey(context.identity, ref),
    enabled: Boolean(builtin) || enabled,
    staleTime: Infinity,
    initialData: builtin ?? undefined,
    queryFn: async ({ signal }): Promise<ResolvedEnvironment> => {
      if (builtin) return builtin;
      const response = await callOpenSDLTool<SimulationRoomRpcResponse>(
        context,
        "simulation.room",
        { room: ref },
        { signal },
      );
      if (response.room_ref !== ref) throw new Error("Scene room changed");
      return {
        ref: response.room_ref,
        digest: response.preview_digest,
        manifestDigest: response.manifest_digest,
        layout: response.layout,
      };
    },
    retry: false,
  });
}
