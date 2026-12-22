import { useMemo, useState } from "react";
import type {
  ResourceSnapshot,
  ResourceSource,
} from "@liyanlabs/plugin-sdk";
import {
  deviceAddress,
  simulationAddress,
  useOpenSDL,
  useResource,
  refreshDevices,
  observeCommand,
} from "../../runtime";
import type {
  OsdlDevicesResponse,
  OsdlSendCommandRequest,
  OsdlSendCommandResult,
} from "../../contract";
import { callOpenSDLAction } from "../../core/opensdlClient";
import { laboratoryAccessDenied } from "../../core/laboratoryAuthority";
import { useSurfacePaneVisible } from "../../core/viewActive";

const stoppedInventory: ResourceSnapshot<OsdlDevicesResponse> = {
  status: "live",
  value: { devices: [] },
  failure: undefined,
};
const stoppedSource: ResourceSource<OsdlDevicesResponse> = {
  subscribe: () => () => {},
  getSnapshot: () => stoppedInventory,
};

const inactiveInventory: ResourceSnapshot<OsdlDevicesResponse> = {
  status: "loading",
  value: undefined,
  failure: undefined,
};

interface RetainedDeviceSources {
  readonly activeSource: ResourceSource<OsdlDevicesResponse>;
  readonly pausedSource: ResourceSource<OsdlDevicesResponse>;
}

function reuseEquivalentSnapshot(
  previous: ResourceSnapshot<OsdlDevicesResponse>,
  next: ResourceSnapshot<OsdlDevicesResponse>,
): ResourceSnapshot<OsdlDevicesResponse> {
  if (
    previous.status === next.status &&
    previous.value === next.value &&
    previous.failure === next.failure
  ) {
    return previous;
  }
  return next;
}

function createRetainedDeviceSources(
  innerSource: ResourceSource<OsdlDevicesResponse>,
  simulation: boolean,
): RetainedDeviceSources {
  let retainedValue: OsdlDevicesResponse | undefined;
  let lastInnerSnapshot: ResourceSnapshot<OsdlDevicesResponse> | undefined;
  let cachedActiveSnapshot: ResourceSnapshot<OsdlDevicesResponse> =
    inactiveInventory;

  const readActiveSnapshot = (): ResourceSnapshot<OsdlDevicesResponse> => {
    const current = innerSource.getSnapshot();
    if (current === lastInnerSnapshot) {
      return cachedActiveSnapshot;
    }
    lastInnerSnapshot = current;

    if (current.status === "live" && current.value !== undefined) {
      retainedValue = current.value;
      cachedActiveSnapshot = current;
      return current;
    }

    if (current.status === "failed") {
      if (simulation || laboratoryAccessDenied(current.failure)) {
        retainedValue = undefined;
        cachedActiveSnapshot = reuseEquivalentSnapshot(cachedActiveSnapshot, {
          status: "failed",
          value: undefined,
          failure: current.failure,
        });
        return cachedActiveSnapshot;
      }
      if (current.value === undefined && retainedValue !== undefined) {
        cachedActiveSnapshot = reuseEquivalentSnapshot(cachedActiveSnapshot, {
          status: "failed",
          value: retainedValue,
          failure: current.failure,
        });
        return cachedActiveSnapshot;
      }
      cachedActiveSnapshot = reuseEquivalentSnapshot(
        cachedActiveSnapshot,
        current,
      );
      return cachedActiveSnapshot;
    }

    if (current.status === "loading" && retainedValue !== undefined) {
      cachedActiveSnapshot = reuseEquivalentSnapshot(cachedActiveSnapshot, {
        status: "loading",
        value: retainedValue,
        failure: undefined,
      });
      return cachedActiveSnapshot;
    }

    cachedActiveSnapshot = reuseEquivalentSnapshot(
      cachedActiveSnapshot,
      current,
    );
    return cachedActiveSnapshot;
  };

  return {
    activeSource: {
      subscribe: (listener) =>
        innerSource.subscribe(() => {
          const previous = cachedActiveSnapshot;
          if (readActiveSnapshot() !== previous) {
            listener();
          }
        }),
      getSnapshot: readActiveSnapshot,
    },
    pausedSource: {
      subscribe: () => () => {},
      getSnapshot: () => cachedActiveSnapshot,
    },
  };
}

export function useOsdlDevices(
  simulation = false,
  stopped = false,
  profileId?: string,
) {
  const address = simulation ? simulationAddress : deviceAddress;
  const context = useOpenSDL();
  const paneVisible = useSurfacePaneVisible();
  const subscribed = !stopped && paneVisible;

  const sources = useMemo<RetainedDeviceSources | null>(() => {
    if (stopped) return null;
    return createRetainedDeviceSources(
      context.resources.source<OsdlDevicesResponse>(address),
      simulation,
    );
  }, [context, address, stopped, simulation]);

  const source =
    sources === null
      ? stoppedSource
      : paneVisible
        ? sources.activeSource
        : sources.pausedSource;

  const liveSnapshot = useResource<OsdlDevicesResponse>(source);
  const accessDenied =
    liveSnapshot.status === "failed" &&
    laboratoryAccessDenied(liveSnapshot.failure);

  const hasLiveData =
    liveSnapshot.status === "live" ||
    (liveSnapshot.status === "loading" && liveSnapshot.value !== undefined);
  const pendingProfile =
    profileId !== undefined && liveSnapshot.value?.profile_id !== profileId;
  const loading =
    (!hasLiveData && liveSnapshot.status === "loading") ||
    (pendingProfile && liveSnapshot.status !== "failed");
  return {
    data:
      !pendingProfile && !accessDenied && (!simulation || hasLiveData)
        ? liveSnapshot.value
        : undefined,
    accessDenied,
    isSuccess: !pendingProfile && hasLiveData,
    isPending: loading,
    isLoading: loading,
    isError: liveSnapshot.status === "failed",
    isFetching: subscribed && liveSnapshot.status === "loading",
    refetch: () => refreshDevices(context, address),
  };
}
export function useSendOsdlCommand(simulation = false) {
  const context = useOpenSDL(),
    [isPending, setPending] = useState(false);
  return {
    isPending,
    async mutateAsync(payload: OsdlSendCommandRequest) {
      setPending(true);
      try {
        const result = await callOpenSDLAction<OsdlSendCommandResult>(
          context,
          simulation ? "simulation.command" : "device.command",
          payload,
        );
        observeCommand(
          context,
          result,
          simulation ? simulationAddress : deviceAddress,
        );
        return result;
      } finally {
        setPending(false);
      }
    },
  };
}
