// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  studio516Room,
  type RoomLayout,
} from "../../shared/core/environmentAsset";
import { buildLiveLabTwinEntities } from "../../shared/core/liveLabSimulation";
import type {
  ImportLiveLabOptions,
  ImportLiveLabResult,
} from "../../shared/hooks/useLiveLabTwins";
import type { SimulationEnvironment } from "../../shared/hooks/useSimulationEnvironment";
import {
  useSimulationSelection,
  type SimulationSelectionDraft,
  type SimulationSelectionEnvironment,
  type SimulationSelectionLiveTwins,
  type SimulationSelectionWorld,
  type UseSimulationSelectionResult,
} from "./useSimulationSelection";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en", resolvedLanguage: "en" },
  }),
}));

const sceneA: SimulationEnvironment = {
  name: "Lab A",
  revision: 2,
  room: studio516Room.ref,
  instruments: [],
};

const sceneB: SimulationEnvironment = {
  name: "Lab B",
  revision: 5,
  room: studio516Room.ref,
  instruments: [],
};

const importedInstrument = {
  id: "heater-1",
  asset: "hub.liyanlabs.com/lab/heater@sha256:" + "a".repeat(64),
  version: "1.0.0",
  position: [0.3, 0.86, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  parent: null,
};

function makeWorld(): SimulationSelectionWorld {
  return {
    available: true,
    devices: [],
    entities: [],
    selectedEntity: null,
    selectDevice: vi.fn(),
    dispatchAction: vi.fn(),
    command: { isPending: false },
    devicesQuery: { isPending: false, isSuccess: true, isError: false },
  };
}

function makeDraft(
  overrides: Partial<SimulationSelectionDraft> = {},
): SimulationSelectionDraft {
  return {
    editing: true,
    draftScene: sceneA,
    draftPreviews: {},
    moveInstrument: vi.fn(),
    addAsset: vi.fn(() => ({ ok: true as const, item: importedInstrument })),
    changeRoom: vi.fn(),
    rename: vi.fn(),
    applyScene: vi.fn(),
    rotateInstrument: vi.fn(),
    setPose: vi.fn(),
    removeInstrument: vi.fn(),
    replaceInstrumentAsset: vi.fn(),
    ...overrides,
  };
}

function makeEnvironment(
  scene: SimulationEnvironment,
): SimulationSelectionEnvironment {
  return {
    environment: { data: scene },
    status: { data: { state: "stopped" } },
    room: { isError: false },
    previews: {},
    mutation: { isPending: false },
  };
}

let root: Root | undefined;
let latest: UseSimulationSelectionResult | undefined;

interface ProbeProps {
  readonly sceneId: string;
  readonly environment: SimulationSelectionEnvironment;
  readonly draft: SimulationSelectionDraft;
  readonly liveTwins: SimulationSelectionLiveTwins;
}

function Probe({ sceneId, environment, draft, liveTwins }: ProbeProps) {
  latest = useSimulationSelection({
    sceneId,
    environment,
    draft,
    world: makeWorld(),
    liveTwins,
    roomLayout: studio516Room.layout,
    allowLiveTwins: true,
    setPanel: vi.fn(),
  });
  return null;
}

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
  }
  root = undefined;
  latest = undefined;
});

describe("useSimulationSelection importLiveLabToHub", () => {
  it("prevents synchronous double-invocation and aborts/discards when switching labs mid-import", async () => {
    let resolveImport!: (result: ImportLiveLabResult) => void;
    let capturedSignal: AbortSignal | undefined;
    const importLiveLabToHubScene = vi.fn(
      (
        _scene: SimulationEnvironment,
        _layout: RoomLayout,
        options?: ImportLiveLabOptions,
      ) => {
        capturedSignal = options?.signal;
        return new Promise<ImportLiveLabResult>((resolve) => {
          resolveImport = resolve;
        });
      },
    );
    const draftA = makeDraft({ draftScene: sceneA });
    const draftB = makeDraft({ draftScene: sceneB });
    const liveTwins: SimulationSelectionLiveTwins = {
      showLiveLabTwins: true,
      twins: [],
      importLiveLabToHubScene,
      rotateTwin: vi.fn(),
      setTwinPose: vi.fn(),
    };
    const container = document.createElement("div");
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-a"
          environment={makeEnvironment(sceneA)}
          draft={draftA}
          liveTwins={liveTwins}
        />,
      );
    });

    let firstRun: Promise<void>;
    let secondRun: Promise<void>;
    await act(async () => {
      firstRun = latest!.importLiveLabToHub();
      secondRun = latest!.importLiveLabToHub();
    });
    expect(importLiveLabToHubScene).toHaveBeenCalledTimes(1);
    expect(latest!.importingTwins).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-b"
          environment={makeEnvironment(sceneB)}
          draft={draftB}
          liveTwins={liveTwins}
        />,
      );
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(latest!.importingTwins).toBe(false);

    await act(async () => {
      resolveImport({
        importedCount: 1,
        skippedNames: [],
        nextScene: { ...sceneA, instruments: [importedInstrument] },
      });
      await Promise.all([firstRun!, secondRun!]);
    });

    expect(draftA.applyScene).not.toHaveBeenCalled();
    expect(draftB.applyScene).not.toHaveBeenCalled();
    expect(latest!.importNotice).toBeNull();
  });

  it("aborts and discards late settlement when exiting layout mode, and resolves latest same-lab draft when active", async () => {
    let resolveImport!: (result: ImportLiveLabResult) => void;
    let capturedOptions: ImportLiveLabOptions | undefined;
    const importLiveLabToHubScene = vi.fn(
      (
        _scene: SimulationEnvironment,
        _layout: RoomLayout,
        options?: ImportLiveLabOptions,
      ) => {
        capturedOptions = options;
        return new Promise<ImportLiveLabResult>((resolve) => {
          resolveImport = resolve;
        });
      },
    );
    const renamedScene: SimulationEnvironment = {
      ...sceneA,
      name: "Lab A Renamed Mid-Import",
    };
    const draft = makeDraft({ draftScene: sceneA });
    const liveTwins: SimulationSelectionLiveTwins = {
      showLiveLabTwins: true,
      twins: [],
      importLiveLabToHubScene,
      rotateTwin: vi.fn(),
      setTwinPose: vi.fn(),
    };
    const container = document.createElement("div");
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-a"
          environment={makeEnvironment(sceneA)}
          draft={draft}
          liveTwins={liveTwins}
        />,
      );
    });

    let activeRun: Promise<void>;
    await act(async () => {
      activeRun = latest!.importLiveLabToHub();
    });
    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-a"
          environment={makeEnvironment(sceneA)}
          draft={{ ...draft, draftScene: renamedScene }}
          liveTwins={liveTwins}
        />,
      );
    });
    expect(capturedOptions?.resolveCurrentScene?.()).toEqual(renamedScene);

    await act(async () => {
      resolveImport({
        importedCount: 1,
        skippedNames: [],
        nextScene: { ...renamedScene, instruments: [importedInstrument] },
      });
      await activeRun!;
    });
    expect(draft.applyScene).toHaveBeenCalledWith({
      ...renamedScene,
      instruments: [importedInstrument],
    });
    expect(latest!.importNotice?.kind).toBe("success");

    const exitDraft = makeDraft({ editing: true, draftScene: sceneA });
    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-a"
          environment={makeEnvironment(sceneA)}
          draft={exitDraft}
          liveTwins={liveTwins}
        />,
      );
    });
    let exitedRun: Promise<void>;
    await act(async () => {
      exitedRun = latest!.importLiveLabToHub();
    });
    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-a"
          environment={makeEnvironment(sceneA)}
          draft={{ ...exitDraft, editing: false, draftScene: null }}
          liveTwins={liveTwins}
        />,
      );
    });
    expect(capturedOptions?.signal?.aborted).toBe(true);
    await act(async () => {
      resolveImport({
        importedCount: 1,
        skippedNames: [],
        nextScene: { ...sceneA, instruments: [importedInstrument] },
      });
      await exitedRun!;
    });
    expect(exitDraft.applyScene).not.toHaveBeenCalled();
    expect(latest!.importNotice).toBeNull();
  });

  it("disambiguates colliding saved simulation instrument and live twin IDs via explicit source", async () => {
    const sceneWithBalance: SimulationEnvironment = {
      ...sceneA,
      instruments: [importedInstrument],
    };
    const collidingTwins = buildLiveLabTwinEntities([
      {
        device_id: importedInstrument.id,
        device_type: "jialeme.qpcr",
        description: "Colliding Live qPCR",
        online: true,
        actions: [],
        last_status: null,
      },
    ]);
    const liveTwins: SimulationSelectionLiveTwins = {
      showLiveLabTwins: true,
      twins: collidingTwins,
      importLiveLabToHubScene: vi.fn(),
      rotateTwin: vi.fn(),
      setTwinPose: vi.fn(),
    };
    const draft = makeDraft({ editing: true, draftScene: sceneWithBalance });
    const container = document.createElement("div");
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <Probe
          sceneId="scene-a"
          environment={makeEnvironment(sceneWithBalance)}
          draft={draft}
          liveTwins={liveTwins}
        />,
      );
    });

    await act(async () => {
      latest!.selectEntity(importedInstrument.id, "simulation");
    });
    expect(latest!.selectedTarget?.kind).toBe("saved");
    expect(latest!.activeSelectedSource).toBe("simulation");
    await act(async () => {
      latest!.rotateSelected(Math.PI / 2);
    });
    expect(draft.rotateInstrument).toHaveBeenCalledWith(
      importedInstrument.id,
      Math.PI / 2,
    );
    expect(liveTwins.rotateTwin).not.toHaveBeenCalled();

    await act(async () => {
      latest!.selectEntity(importedInstrument.id, "live-twin");
    });
    expect(latest!.selectedTarget?.kind).toBe("live-twin");
    expect(latest!.activeSelectedSource).toBe("live-twin");
    await act(async () => {
      latest!.rotateSelected(Math.PI / 4);
    });
    expect(liveTwins.rotateTwin).toHaveBeenCalledWith(
      importedInstrument.id,
      Math.PI / 4,
    );
    expect(draft.rotateInstrument).toHaveBeenCalledTimes(1);

    await act(async () => {
      latest!.selectEntity(importedInstrument.id);
    });
    expect(latest!.selectedTarget?.kind).toBe("saved");
    expect(latest!.activeSelectedSource).toBe("simulation");
  });
});
