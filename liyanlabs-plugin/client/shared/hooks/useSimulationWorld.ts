import {
  isSimulationAssetAction,
  simulationInspectorActions,
} from "../core/osdlSimulation";
import { useMemo, useRef, useState } from "react";
import { projectSimulationDevices } from "../core/simulationWorld";
import {
  validateActionParams,
  type ActionIssue,
} from "../core/actionParameters";
import type { OsdlDevice, OsdlDeviceAction } from "../contract";
import { requireCommandAcknowledgement } from "../commandResult";
import { isOperationCancelled } from "../cancellation";

import { useOpenSDL } from "../runtime";
import { useOpenSDLAccess } from "./useOpenSDLAccess";
import {
  useOsdlDevices,
  useSendOsdlCommand,
} from "./queries/useOsdlDevicesQuery";

export interface SimulationOperationTarget {
  installationId: string;
  deviceId: string | null;
  action: string;
}
export type SimulationOperationFeedback =
  | { status: "idle" }
  | {
      status: "pending" | "accepted" | "success";
      target: SimulationOperationTarget;
    }
  | {
      status: "error";
      target: SimulationOperationTarget;
      code:
        | "unavailable"
        | "undeclared-action"
        | "invalid-params"
        | "command-failed";
      message?: string;
      issues?: ActionIssue[];
    };

const NO_DEVICES: OsdlDevice[] = [];

/** Own selection and safe command orchestration; the installation resource owns world snapshots. */
export function useSimulationWorld(
  simulationOnly = true,
  stopped = false,
  profileId?: string,
) {
  const { identity } = useOpenSDL();
  const access = useOpenSDLAccess();
  const installationId = identity;
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const devicesQuery = useOsdlDevices(simulationOnly, stopped, profileId);
  const available = devicesQuery.isSuccess && !devicesQuery.isError;
  const snapshotDevices = devicesQuery.data?.devices ?? NO_DEVICES;
  const devices = useMemo(
    () =>
      simulationOnly
        ? snapshotDevices.filter((device) =>
            device.device_id.startsWith("sim:"),
          )
        : snapshotDevices,
    [snapshotDevices, simulationOnly],
  );
  const entities = useMemo(() => projectSimulationDevices(devices), [devices]);
  const selectedDevice = devices.find(
    (device) => device.device_id === selectedDeviceId,
  );
  const selectedEntity =
    entities.find((entity) => entity.id === selectedDeviceId) ?? null;
  const [actionChoice, setActionChoice] = useState<{
    installationId: string;
    deviceId: string;
    name: string;
  } | null>(null);
  const declaredActions = selectedDevice?.actions ?? [];
  const actions = simulationOnly
    ? simulationInspectorActions(declaredActions)
    : declaredActions.filter((action) => !isSimulationAssetAction(action.name));
  const selectedActionName =
    actionChoice?.installationId === installationId &&
    actionChoice.deviceId === selectedDevice?.device_id &&
    actions.some((action) => action.name === actionChoice.name)
      ? actionChoice.name
      : (actions[0]?.name ?? "");
  function selectAction(name: string) {
    if (selectedDevice && actions.some((action) => action.name === name))
      setActionChoice({
        installationId,
        deviceId: selectedDevice.device_id,
        name,
      });
  }
  const command = useSendOsdlCommand(simulationOnly);
  const inFlight = useRef(false);
  const selectionRevision = useRef(0);
  const revision = selectionRevision.current;
  const [operation, setOperation] = useState<{
    revision: number;
    feedback: SimulationOperationFeedback;
  }>({ revision: 0, feedback: { status: "idle" } });
  const feedback: SimulationOperationFeedback =
    operation.revision === revision &&
    (operation.feedback.status === "idle" ||
      (operation.feedback.target.installationId === installationId &&
        operation.feedback.target.deviceId ===
          (selectedDevice?.device_id ?? null)))
      ? operation.feedback
      : { status: "idle" };

  function selectDevice(id: string | null) {
    if (
      id !== null &&
      !devices.some((device) => device.device_id === id) &&
      (simulationOnly ||
        !devicesQuery.data?.cameras?.some((camera) => camera.id === id))
    )
      return;
    if (id === selectedDeviceId) return;
    selectionRevision.current += 1;
    setSelectedDeviceId(id);
  }

  async function dispatchAction(
    action: OsdlDeviceAction | string,
    params: unknown,
  ): Promise<boolean> {
    if (
      !access.canOperate ||
      inFlight.current ||
      command.isPending ||
      selectionRevision.current !== revision
    )
      return false;
    const target = {
      installationId,
      deviceId: selectedDevice?.device_id ?? null,
      action: typeof action === "string" ? action : action.name,
    };
    const report = (next: SimulationOperationFeedback) => {
      if (selectionRevision.current === revision)
        setOperation({ revision, feedback: next });
    };
    if (
      !available ||
      !devicesQuery.isSuccess ||
      devicesQuery.isError ||
      !selectedDevice?.online
    ) {
      report({ status: "error", target, code: "unavailable" });
      return false;
    }
    const declared = selectedDevice.actions.find(
      (candidate) => candidate.name === target.action,
    );
    if (!declared) {
      report({ status: "error", target, code: "undeclared-action" });
      return false;
    }
    const validation = validateActionParams(declared, params);
    if (!validation.ok) {
      report({
        status: "error",
        target,
        code: "invalid-params",
        issues: validation.issues,
      });
      return false;
    }
    selectAction(declared.name);
    inFlight.current = true;
    report({ status: "pending", target });
    try {
      const result = await command.mutateAsync({
        device_id: selectedDevice.device_id,
        action: declared.name,
        params: validation.params,
      });
      const status = requireCommandAcknowledgement(result);
      report({
        status: status === "accepted" ? "accepted" : "success",
        target,
      });
      return true;
    } catch (error) {
      if (isOperationCancelled(error)) {
        report({ status: "idle" });
        return false;
      }
      report({
        status: "error",
        target,
        code: "command-failed",
        message: error instanceof Error ? error.message : undefined,
      });
      return false;
    } finally {
      inFlight.current = false;
    }
  }

  return {
    installationId,
    available,
    devicesQuery,
    devices,
    entities,
    selectedDeviceId,
    selectedEntity,
    selectedDevice,
    selectDevice,
    selectedActionName,
    selectAction,
    dispatchAction,
    command: { isPending: command.isPending },
    feedback,
  };
}
