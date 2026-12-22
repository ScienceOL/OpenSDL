import { useCallback, useEffect, useRef, useState } from "react";
import { isOperationCancelled } from "../cancellation";
import { requireCommandAcknowledgement } from "../commandResult";
import type { OsdlSendCommandResult } from "../contract";
import { callOpenSDLAction, callOpenSDLTool } from "../core/opensdlClient";
import { useOpenSDL, type OpenSDLContext } from "../runtime";
import { useOpenSDLAccess } from "./useOpenSDLAccess";

export type CameraActionCapability = "snapshot" | "ptz_move";

export type CameraActionName =
  | "snapshot"
  | "up"
  | "down"
  | "left"
  | "right"
  | "zoom_in"
  | "zoom_out";

export type CameraActionState = "idle" | "loading" | "success" | "error";

export interface CameraActionFeedback {
  readonly action: CameraActionName;
  readonly state: Exclude<CameraActionState, "idle">;
  readonly accepted?: boolean;
}

export const CAMERA_ACTION_SPECS: readonly {
  readonly action: CameraActionName;
  readonly capability: CameraActionCapability;
}[] = [
  { action: "snapshot", capability: "snapshot" },
  { action: "up", capability: "ptz_move" },
  { action: "down", capability: "ptz_move" },
  { action: "left", capability: "ptz_move" },
  { action: "right", capability: "ptz_move" },
  { action: "zoom_in", capability: "ptz_move" },
  { action: "zoom_out", capability: "ptz_move" },
];

interface CameraActionScope {
  readonly cameraId: string;
  readonly activeSourceId: string;
  readonly tools: OpenSDLContext["tools"];
}

interface CameraActionsState {
  readonly scope: CameraActionScope;
  readonly snapshot: string | null;
  readonly failure: string;
  readonly feedback: CameraActionFeedback | null;
}

function createInitialActionsState(
  scope: CameraActionScope,
): CameraActionsState {
  return {
    scope,
    snapshot: null,
    failure: "",
    feedback: null,
  };
}

export function useCameraActions(cameraId: string, activeSourceId: string) {
  const context = useOpenSDL();
  const { tools } = context;
  const access = useOpenSDLAccess();
  const [state, setState] = useState<CameraActionsState>(() =>
    createInitialActionsState({ cameraId, activeSourceId, tools }),
  );
  const scopeRef = useRef<AbortController | null>(null);
  const activeCallRef = useRef<symbol | null>(null);

  let current = state;
  if (
    state.scope.cameraId !== cameraId ||
    state.scope.activeSourceId !== activeSourceId ||
    state.scope.tools !== tools
  ) {
    current = createInitialActionsState({ cameraId, activeSourceId, tools });
    setState(current);
  }

  useEffect(() => {
    const controller = new AbortController();
    scopeRef.current = controller;
    activeCallRef.current = null;
    return () => {
      controller.abort();
      scopeRef.current = null;
      activeCallRef.current = null;
    };
  }, [cameraId, activeSourceId, tools]);

  const run = useCallback(
    async (action: CameraActionName) => {
      const controller = scopeRef.current;
      if (!access.canOperate || activeCallRef.current || !controller) return;
      const signal = controller.signal;
      const token = Symbol(action);
      activeCallRef.current = token;
      setState((previous) => ({
        ...previous,
        failure: "",
        feedback: { action, state: "loading" },
      }));
      try {
        if (action === "snapshot") {
          const result = await callOpenSDLTool<{ data_url: string }>(
            context,
            "camera.snapshot",
            { source_id: activeSourceId },
            { signal },
          );
          if (!signal.aborted) {
            setState((previous) => ({
              ...previous,
              snapshot: result.data_url,
              feedback: { action, state: "success" },
            }));
          }
          return;
        }
        const result = await callOpenSDLAction<OsdlSendCommandResult>(
          context,
          "camera.nudge",
          { source_id: cameraId, direction: action },
          { signal },
        );
        const status = requireCommandAcknowledgement(result);
        if (!signal.aborted) {
          setState((previous) => ({
            ...previous,
            feedback: {
              action,
              state: "success",
              accepted: status === "accepted",
            },
          }));
        }
      } catch (error) {
        if (isOperationCancelled(error)) {
          if (!signal.aborted) {
            setState((previous) => ({ ...previous, feedback: null }));
          }
        } else if (!signal.aborted) {
          const message =
            error instanceof Error ? error.message : String(error);
          setState((previous) => ({
            ...previous,
            failure: message,
            feedback: { action, state: "error" },
          }));
        }
      } finally {
        if (activeCallRef.current === token) {
          activeCallRef.current = null;
        }
      }
    },
    [access.canOperate, activeSourceId, cameraId, context],
  );

  const clearSnapshot = useCallback(() => {
    setState((previous) =>
      previous.snapshot === null ? previous : { ...previous, snapshot: null },
    );
  }, []);

  return {
    snapshot: current.snapshot,
    failure: current.failure,
    feedback: current.feedback,
    pending: current.feedback?.state === "loading",
    run,
    clearSnapshot,
  };
}
