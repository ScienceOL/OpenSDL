import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ClientModuleAccessContext,
  ClientModuleAccessSnapshot,
  ClientModuleRole,
} from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createTestClientModuleHarness,
  personalScopeId,
  sharedScopeId,
} from "../__fixtures__/clientModuleContextFixture";
import type { SceneArchiveSummary } from "../contract";
import { defaultRoom } from "../core/environmentAsset";
import type { SimulationEnvironment } from "../core/sceneEdits";
import { OpenSDLProvider, type OpenSDLContext } from "../runtime";
import { useSimulationDraft } from "./useSimulationDraft";
import type {
  SimulationMutationRequest,
  SimulationRuntimeStatus,
} from "./useSimulationEnvironment";
import {
  useSimulationLifecycleController,
  type SimulationLifecycleEnvironment,
  type SimulationLifecycleScenes,
  type SimulationTranslate,
} from "./useSimulationLifecycleController";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const INSTALLATION_ID = "11111111-1111-4111-8111-111111111111";
const SHARE_ID = "55555555-5555-4555-8555-555555555555";

const translate: SimulationTranslate = (key) => key;

const activeDisposers: Array<() => Promise<void>> = [];

function buildSharedSnapshot(
  role: ClientModuleRole,
  deviceOnline = true,
): ClientModuleAccessSnapshot {
  return {
    mode: "shared",
    role,
    isOwner: false,
    canOperate: role === "operator" || role === "manager",
    canManage: role === "manager",
    teamId: "team-1",
    teamName: "Chem Team",
    shareId: SHARE_ID,
    shareName: "Shared Bench",
    ownerUserId: "owner-1",
    ownerName: "Dr. Lin",
    deviceName: "Lab Mac",
    deviceOnline,
  };
}

function createProviderContext(
  access?: ClientModuleAccessContext,
): OpenSDLContext {
  const harness = createTestClientModuleHarness({
    installationId: INSTALLATION_ID,
    ...(access
      ? {
          access,
          scopeId: access.shareId
            ? sharedScopeId(access.shareId)
            : personalScopeId(INSTALLATION_ID),
        }
      : {}),
  });
  activeDisposers.push(() => harness.owner.dispose());
  return harness.context;
}

const savedSceneFixture: SimulationEnvironment = {
  revision: 3,
  name: "Saved Lab",
  room: defaultRoom.ref,
  instruments: [
    {
      id: "balance-1",
      asset: "official/balance-a",
      version: "1.0.0",
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      parent: null,
    },
  ],
};

const sceneA: SceneArchiveSummary = {
  id: "scene-a",
  name: "Scene A",
  description: "",
  room: defaultRoom.ref,
  revision: 3,
  instrument_count: 1,
  created_at_unix: 1700000000,
  updated_at_unix: 1700000000,
};

const sceneB: SceneArchiveSummary = {
  id: "scene-b",
  name: "Scene B",
  description: "",
  room: defaultRoom.ref,
  revision: 1,
  instrument_count: 1,
  created_at_unix: 1700000010,
  updated_at_unix: 1700000010,
};

const sceneC: SceneArchiveSummary = {
  id: "scene-c",
  name: "Scene C",
  description: "",
  room: defaultRoom.ref,
  revision: 2,
  instrument_count: 1,
  created_at_unix: 1700000020,
  updated_at_unix: 1700000020,
};

type HarnessProps = {
  context?: OpenSDLContext;
  hasPhysical?: boolean;
  activeSceneId: string | null;
  activeScene?: SceneArchiveSummary | null;
  statusSceneId?: string | null;
  statusState?: SimulationRuntimeStatus["state"];
  runningSceneId?: string | null;
  scenesList?: SceneArchiveSummary[];
  savedScene?: SimulationEnvironment;
  mutationPending?: boolean;
  mutationSuccess?: boolean;
  mutationError?: unknown;
  mutationVariables?: SimulationMutationRequest;
  stopSimulation?: (targetSceneId?: string | null) => Promise<unknown>;
  resetSimulation?: () => Promise<unknown>;
  switchAndStartSimulation?: () => Promise<unknown>;
  saveScene?: (nextScene: SimulationEnvironment) => Promise<unknown>;
  startSimulation?: () => Promise<unknown>;
  readCachedScene?: (
    targetSceneId?: string | null,
  ) => SimulationEnvironment | undefined;
  onOpenHub?: () => void;
  onCloseHub?: () => void;
  onSceneChanged?: () => void;
};

let latest: {
  draft: ReturnType<typeof useSimulationDraft>;
  controller: ReturnType<typeof useSimulationLifecycleController>;
} | null = null;

function Harness(props: HarnessProps) {
  return (
    <OpenSDLProvider context={props.context ?? defaultContext}>
      <HarnessBody {...props} />
    </OpenSDLProvider>
  );
}

function HarnessBody(props: HarnessProps) {
  const draft = useSimulationDraft(props.activeSceneId);
  const list = props.scenesList ?? [sceneA, sceneB, sceneC];
  const resolvedScene =
    props.activeScene !== undefined
      ? props.activeScene
      : (list.find((item) => item.id === props.activeSceneId) ?? null);
  const runningScene =
    props.runningSceneId
      ? (list.find((item) => item.id === props.runningSceneId) ?? null)
      : null;
  const scenes: SimulationLifecycleScenes = {
    scenes: list,
    activeScene: resolvedScene,
    runningSceneId: props.runningSceneId ?? null,
    runningScene,
  };

  const environment: SimulationLifecycleEnvironment = {
    room: { data: defaultRoom },
    environment: {
      data: props.savedScene ?? savedSceneFixture,
      isError: false,
      refetch: vi
        .fn()
        .mockResolvedValue({ data: props.savedScene ?? savedSceneFixture }),
    },
    status: {
      data: {
        state: props.statusState ?? "stopped",
        active_scene_id: props.statusSceneId ?? props.activeSceneId ?? "",
        running_scene_id: props.runningSceneId ?? null,
        scene_revision: (props.savedScene ?? savedSceneFixture).revision,
        device_count: 1,
        error_message: "",
        last_error: null,
      },
      isError: false,
    },
    mutation: {
      reset: vi.fn(),
      isPending: props.mutationPending ?? false,
      isSuccess: props.mutationSuccess ?? false,
      isError: props.mutationError !== undefined,
      error: props.mutationError ?? null,
      variables: props.mutationVariables,
    },
    saveScene: props.saveScene ?? vi.fn().mockResolvedValue({}),
    startSimulation: props.startSimulation ?? vi.fn().mockResolvedValue({}),
    stopSimulation: props.stopSimulation ?? vi.fn().mockResolvedValue({}),
    resetSimulation: props.resetSimulation ?? vi.fn().mockResolvedValue({}),
    switchAndStartSimulation:
      props.switchAndStartSimulation ?? vi.fn().mockResolvedValue({}),
    readCachedScene:
      props.readCachedScene ?? vi.fn().mockReturnValue(undefined),
  };

  const controller = useSimulationLifecycleController({
    hasPhysical: props.hasPhysical ?? false,
    scenes,
    draft,
    environment,
    translate,
    onOpenHub: props.onOpenHub ?? vi.fn(),
    onCloseHub: props.onCloseHub ?? vi.fn(),
    onSceneChanged: props.onSceneChanged,
  });
  latest = { draft, controller };
  return null;
}

let root: ReturnType<typeof createRoot> | undefined;
let defaultContext!: OpenSDLContext;

beforeEach(() => {
  defaultContext = createProviderContext();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
    for (const dispose of activeDisposers.splice(0)) {
      await dispose();
    }
  });
  root = undefined;
  latest = null;
});

describe("useSimulationLifecycleController", () => {
  it("exits layout cleanly after null-scene edit, supports reset when running, and handles stop-to-edit", async () => {
    const container = document.createElement("div");
    root = createRoot(container);
    const stopSimulation = vi.fn().mockResolvedValue({ state: "stopped" });
    const resetSimulation = vi.fn().mockResolvedValue({ state: "running" });
    const onCloseHub = vi.fn();

    await act(() =>
      root!.render(
        <Harness
          hasPhysical={true}
          activeSceneId={null}
          statusSceneId="scene-fallback"
          statusState="running"
          stopSimulation={stopSimulation}
          resetSimulation={resetSimulation}
          onCloseHub={onCloseHub}
        />,
      ),
    );
    expect(latest!.controller.allowLiveTwins).toBe(true);
    expect(latest!.controller.canReset).toBe(true);
    await act(() => latest!.controller.resetSimulation());
    expect(resetSimulation).toHaveBeenCalledTimes(1);

    await act(() => latest!.controller.requestStopToEdit());
    expect(latest!.controller.confirmDialog).toEqual({ kind: "stop-to-edit" });

    await act(async () => {
      await latest!.controller.executeConfirmDialog();
    });
    expect(stopSimulation).toHaveBeenCalledTimes(1);
    expect(latest!.draft.editing).toBe(true);

    await act(() => latest!.draft.rotateInstrument("balance-1", Math.PI / 2));
    expect(latest!.draft.dirty).toBe(true);

    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-fallback"
          statusSceneId="scene-fallback"
          statusState="stopped"
          stopSimulation={stopSimulation}
          onCloseHub={onCloseHub}
        />,
      ),
    );
    expect(latest!.draft.editing).toBe(true);
    expect(latest!.draft.dirty).toBe(true);

    await act(() =>
      root!.render(
        <Harness
          activeSceneId={null}
          statusSceneId="scene-fallback"
          statusState="stopped"
          stopSimulation={stopSimulation}
          onCloseHub={onCloseHub}
        />,
      ),
    );
    expect(latest!.draft.editing).toBe(false);

    await act(() => latest!.controller.enterLayoutMode());

    await act(() => latest!.draft.rotateInstrument("balance-1", Math.PI / 2));
    expect(latest!.draft.dirty).toBe(true);

    await act(() => latest!.controller.requestDiscardLayout());
    expect(latest!.controller.confirmDialog).toEqual({
      kind: "discard",
    });

    await act(async () => {
      await latest!.controller.executeConfirmDialog();
    });
    expect(latest!.draft.editing).toBe(false);
    expect(latest!.draft.dirty).toBe(false);
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(onCloseHub).toHaveBeenCalled();
  });

  it("binds explicit activeScene and confirms dirty layout discard", async () => {
    const container = document.createElement("div");
    root = createRoot(container);
    const onCloseHub = vi.fn();

    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          activeScene={sceneB}
          onCloseHub={onCloseHub}
        />,
      ),
    );

    expect(latest!.controller.activeSceneId).toBe("scene-b");
    expect(latest!.controller.activeSceneSummary?.id).toBe("scene-b");
    expect(latest!.controller.allowLiveTwins).toBe(false);

    await act(() => latest!.controller.enterLayoutMode());
    await act(() => latest!.draft.rotateInstrument("balance-1", Math.PI / 2));
    await act(() => latest!.controller.requestDiscardLayout());
    expect(latest!.controller.confirmDialog?.kind).toBe("discard");

    await act(async () => {
      await latest!.controller.executeConfirmDialog();
    });
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(latest!.draft.editing).toBe(false);
    expect(onCloseHub).toHaveBeenCalled();
  });

  it("auto-dismisses switch-running dialog when the other scene stops while idle", async () => {
    const container = document.createElement("div");
    root = createRoot(container);

    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          statusState="running"
          runningSceneId="scene-b"
        />,
      ),
    );

    await act(() => latest!.controller.requestStart());
    expect(latest!.controller.confirmDialog?.kind).toBe("switch-running");

    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          statusState="stopped"
          runningSceneId={null}
        />,
      ),
    );
    expect(latest!.controller.confirmDialog).toBeNull();
  });

  it("keeps revisionConflict false during an in-flight simulation.save even after savedScene.revision advances", async () => {
    const container = document.createElement("div");
    root = createRoot(container);
    const onSceneChanged = vi.fn();

    await act(() =>
      root!.render(
        <Harness activeSceneId="scene-a" onSceneChanged={onSceneChanged} />,
      ),
    );
    expect(onSceneChanged).not.toHaveBeenCalled();

    await act(() => latest!.controller.enterLayoutMode());
    await act(() => latest!.draft.rename("Edited Name"));
    expect(latest!.controller.revisionConflict).toBe(false);

    const advancedScene: SimulationEnvironment = {
      ...savedSceneFixture,
      revision: savedSceneFixture.revision + 1,
      name: "Edited Name",
    };
    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          savedScene={advancedScene}
          mutationPending={true}
          mutationVariables={{
            operation: "simulation.save",
            environment: latest!.draft.draftScene,
            sceneId: "scene-a",
          }}
          onSceneChanged={onSceneChanged}
        />,
      ),
    );
    expect(latest!.controller.revisionConflict).toBe(false);

    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          savedScene={advancedScene}
          mutationPending={false}
          mutationSuccess={false}
          onSceneChanged={onSceneChanged}
        />,
      ),
    );
    expect(latest!.controller.revisionConflict).toBe(true);

    await act(() =>
      root!.render(
        <Harness activeSceneId="scene-b" onSceneChanged={onSceneChanged} />,
      ),
    );
    expect(onSceneChanged).toHaveBeenCalledTimes(1);
  });

  it("dismisses stale stop-to-edit dialogs when activeSceneId switches elsewhere mid-flight on both resolve and reject", async () => {
    const container = document.createElement("div");
    root = createRoot(container);

    let resolveStop!: () => void;
    const stopSimulation = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        }),
    );
    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          statusState="running"
          stopSimulation={stopSimulation}
        />,
      ),
    );
    await act(() => latest!.controller.requestStopToEdit());
    expect(latest!.controller.confirmDialog?.kind).toBe("stop-to-edit");

    let pendingStopConfirm!: Promise<void>;
    await act(() => {
      pendingStopConfirm = latest!.controller.executeConfirmDialog();
    });
    expect(latest!.controller.confirmBusy).toBe(true);

    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-c"
          statusState="stopped"
          stopSimulation={stopSimulation}
        />,
      ),
    );

    await act(async () => {
      resolveStop();
      await pendingStopConfirm;
    });
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(latest!.controller.confirmError).toBe("");
    expect(latest!.draft.editing).toBe(false);

    let rejectStop!: (error: Error) => void;
    const failingStop = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectStop = reject;
        }),
    );
    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-a"
          statusState="running"
          stopSimulation={failingStop}
        />,
      ),
    );
    await act(() => latest!.controller.requestStopToEdit());

    let pendingFailingStop!: Promise<void>;
    await act(() => {
      pendingFailingStop = latest!.controller.executeConfirmDialog();
    });
    await act(() =>
      root!.render(
        <Harness
          activeSceneId="scene-c"
          statusState="stopped"
          stopSimulation={failingStop}
        />,
      ),
    );
    await act(async () => {
      rejectStop(new Error("stop failed"));
      await pendingFailingStop;
    });
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(latest!.controller.confirmError).toBe("");
  });

  it("cancels an open stop-to-edit dialog and blocks execution on live manager-to-operator demotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("manager"));
    const sharedContext = createProviderContext(store.context);
    const stopSimulation = vi.fn().mockResolvedValue({ state: "stopped" });
    root = createRoot(document.createElement("div"));

    await act(() =>
      root!.render(
        <Harness
          context={sharedContext}
          activeSceneId="scene-a"
          statusState="running"
          stopSimulation={stopSimulation}
        />,
      ),
    );

    await act(() => latest!.controller.requestStopToEdit());
    expect(latest!.controller.confirmDialog).toEqual({ kind: "stop-to-edit" });
    const executeBeforeDemotion = latest!.controller.executeConfirmDialog;

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
      await Promise.resolve();
    });
    expect(latest!.controller.confirmDialog).toBeNull();

    await act(async () => {
      await executeBeforeDemotion();
      await latest!.controller.executeConfirmDialog();
    });
    expect(stopSimulation).not.toHaveBeenCalled();
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(latest!.draft.editing).toBe(false);
  });

  it("exits layout mode cleanly, cancels an open discard dialog, and blocks execution on live manager-to-operator demotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("manager"));
    const sharedContext = createProviderContext(store.context);
    const onCloseHub = vi.fn();
    root = createRoot(document.createElement("div"));

    await act(() =>
      root!.render(
        <Harness
          context={sharedContext}
          activeSceneId="scene-a"
          onCloseHub={onCloseHub}
        />,
      ),
    );

    await act(() => latest!.controller.enterLayoutMode());
    await act(() => latest!.draft.rotateInstrument("balance-1", Math.PI / 2));
    expect(latest!.draft.editing).toBe(true);
    expect(latest!.draft.dirty).toBe(true);

    await act(() => latest!.controller.requestDiscardLayout());
    expect(latest!.controller.confirmDialog).toEqual({ kind: "discard" });
    const executeBeforeDemotion = latest!.controller.executeConfirmDialog;

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
      await Promise.resolve();
    });
    expect(latest!.draft.editing).toBe(false);
    expect(latest!.controller.editing).toBe(false);
    expect(latest!.draft.dirty).toBe(false);
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(onCloseHub).toHaveBeenCalledTimes(1);

    onCloseHub.mockClear();
    await act(async () => {
      await executeBeforeDemotion();
      await latest!.controller.executeConfirmDialog();
    });
    expect(onCloseHub).not.toHaveBeenCalled();
    expect(latest!.controller.confirmDialog).toBeNull();
    expect(latest!.draft.editing).toBe(false);
  });

  it("cancels an open switch-running dialog and blocks switchAndStartSimulation on live operator-to-viewer demotion", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("operator"));
    const sharedContext = createProviderContext(store.context);
    const switchAndStartSimulation = vi
      .fn()
      .mockResolvedValue({ state: "running" });
    root = createRoot(document.createElement("div"));

    await act(() =>
      root!.render(
        <Harness
          context={sharedContext}
          activeSceneId="scene-a"
          statusState="running"
          runningSceneId="scene-b"
          switchAndStartSimulation={switchAndStartSimulation}
        />,
      ),
    );

    await act(() => latest!.controller.requestStart());
    expect(latest!.controller.confirmDialog?.kind).toBe("switch-running");
    const executeBeforeDemotion = latest!.controller.executeConfirmDialog;

    await act(async () => {
      store.update(buildSharedSnapshot("viewer"));
      await Promise.resolve();
    });
    expect(latest!.controller.confirmDialog).toBeNull();

    await act(async () => {
      await executeBeforeDemotion();
      await latest!.controller.executeConfirmDialog();
    });
    expect(switchAndStartSimulation).not.toHaveBeenCalled();
    expect(latest!.controller.confirmDialog).toBeNull();
  });
});
