export type SharedLaboratoryViewState =
  | "running"
  | "offline"
  | "disconnected"
  | "connecting";

export interface SharedLaboratoryRuntimeSignal {
  readonly state: string;
  readonly inspected: boolean;
  readonly hasFailure: boolean;
}

export function resolveSharedLaboratoryViewState(
  access: { readonly deviceOnline?: boolean },
  runtime: SharedLaboratoryRuntimeSignal,
): SharedLaboratoryViewState {
  if (access.deviceOnline === false) {
    return "offline";
  }
  if (runtime.state === "running") {
    return "running";
  }
  if (
    runtime.inspected ||
    runtime.hasFailure ||
    (runtime.state !== "" && runtime.state !== "starting")
  ) {
    return "disconnected";
  }
  return "connecting";
}

export interface SharedLaboratoryWaitingInput {
  readonly reason: "offline" | "disconnected";
  readonly ownerName?: string;
  readonly deviceName?: string;
  readonly teamName?: string;
  readonly shareName?: string;
}

export interface SharedLaboratoryWaitingViewModel {
  readonly title: string;
  readonly statusLabel: string;
  readonly description: string;
  readonly ownerName: string;
  readonly deviceName: string;
  readonly teamName: string;
  readonly shareName: string;
  readonly hasMetadata: boolean;
  readonly ownerLabel: string;
  readonly deviceLabel: string;
  readonly teamLabel: string;
  readonly refreshLabel: string;
}

export function resolveSharedLaboratoryWaitingViewModel(
  input: SharedLaboratoryWaitingInput,
  translate: (key: string, options?: Record<string, string>) => string,
): SharedLaboratoryWaitingViewModel {
  const ownerName = input.ownerName?.trim() || "";
  const deviceName = input.deviceName?.trim() || "";
  const teamName = input.teamName?.trim() || "";
  const shareName = input.shareName?.trim() || "";
  const hasOwnerAndDevice = Boolean(ownerName && deviceName);
  const description =
    input.reason === "offline"
      ? hasOwnerAndDevice
        ? translate("laboratories.shared.offlineDescription", {
            owner: ownerName,
            device: deviceName,
          })
        : translate("laboratories.shared.offlineDescriptionUnnamed")
      : hasOwnerAndDevice
        ? translate("laboratories.shared.disconnectedDescription", {
            owner: ownerName,
            device: deviceName,
          })
        : translate("laboratories.shared.disconnectedDescriptionUnnamed");
  const statusLabel = translate(
    input.reason === "offline"
      ? "laboratories.shared.statusOffline"
      : "laboratories.shared.statusDisconnected",
  );
  return {
    title: translate("laboratories.shared.waitingTitle"),
    statusLabel,
    description,
    ownerName,
    deviceName,
    teamName,
    shareName,
    hasMetadata: Boolean(ownerName || deviceName || teamName),
    ownerLabel: translate("laboratories.shared.ownerLabel"),
    deviceLabel: translate("laboratories.shared.deviceLabel"),
    teamLabel: translate("laboratories.shared.teamLabel"),
    refreshLabel: translate("laboratories.shared.refresh"),
  };
}
