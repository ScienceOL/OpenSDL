import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { starterRoom, studio516Room } from "../core/environmentAsset";
import type { SimulationEnvironment } from "../core/sceneEdits";
import type { HubAssetVersion } from "../types/hub";
import {
  MAX_DRAFT_HISTORY_STEPS,
  extractAssetIdentity,
  useSimulationDraft,
} from "./useSimulationDraft";

const digestOf = (character: string) => "sha256:" + character.repeat(64);

function makeHubAsset(
  name: string,
  digestChar: string,
  previewChar: string,
  version = "1.0.0",
): HubAssetVersion {
  const manifestDigest = digestOf(digestChar);
  const previewDigest = digestOf(previewChar);
  return {
    namespace: "opensdl",
    name,
    display_name: name,
    description: name,
    tags: ["heater"],
    version,
    manifest_digest: manifestDigest,
    pull_reference: `hub.liyanlabs.com/opensdl/${name}@${manifestDigest}`,
    type: "instrument",
    source_format: "gltf",
    capabilities: ["visual", "simulation"],
    license_spdx: "Apache-2.0",
    preview: {
      media_type: "model/gltf-binary",
      digest: previewDigest,
      size: 2048,
      url: `https://hub.liyanlabs.com/previews/${name}-${version}.glb`,
    },
    thumbnail: {
      media_type: "image/png",
      digest: digestOf("9"),
      size: 512,
      url: `https://hub.liyanlabs.com/thumbs/${name}.png`,
    },
  };
}

function makeSavedScene(): SimulationEnvironment {
  return {
    revision: 3,
    name: "Lab 516",
    room: studio516Room.ref,
    instruments: [
      {
        id: "heater",
        asset: `hub.liyanlabs.com/opensdl/heater@${digestOf("a")}`,
        version: "1.0.0",
        position: [0.5, 0.86, -0.36],
        rotation: [0, 0, 0],
        parent: null,
      },
      {
        id: "probe",
        asset: `hub.liyanlabs.com/opensdl/probe@${digestOf("b")}`,
        version: "1.0.0",
        position: [0.1, 0, 0],
        rotation: [0, 0, 0],
        parent: "heater",
      },
    ],
  };
}

let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
});

it("tracks enter/exit, dirty state, add/move/rotate/setPose/replace/changeRoom/rename/remove, and draftPreviews locally with zero RPCs", async () => {
  let draft!: ReturnType<typeof useSimulationDraft>;
  function Harness({ labId }: { labId?: string | null }) {
    draft = useSimulationDraft(labId);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(() => root!.render(<Harness labId="lab-a" />));

  expect(draft.editing).toBe(false);
  expect(draft.draftScene).toBeNull();
  expect(draft.dirty).toBe(false);
  expect(draft.canUndo).toBe(false);
  expect(draft.canRedo).toBe(false);

  const balanceAsset = makeHubAsset("balance", "c", "d", "2.1.0");
  expect(
    draft.addAsset(balanceAsset, studio516Room.layout, [-1.2, 0.86, -0.36]),
  ).toEqual({ ok: false, reason: "notEditing" });

  const saved = makeSavedScene();
  await act(() => draft.enterLayoutMode(saved));
  expect(draft.editing).toBe(true);
  expect(draft.dirty).toBe(false);
  expect(draft.draftScene).toEqual(saved);
  expect(draft.draftScene).not.toBe(saved);

  let addedResult!: ReturnType<typeof draft.addAsset>;
  await act(() => {
    addedResult = draft.addAsset(
      balanceAsset,
      studio516Room.layout,
      [-1.2, 0.86, -0.36],
    );
  });
  expect(addedResult.ok).toBe(true);
  expect(draft.dirty).toBe(true);
  expect(draft.canUndo).toBe(true);
  expect(draft.draftScene?.instruments).toHaveLength(3);
  expect(
    draft.draftPreviews[extractAssetIdentity(balanceAsset.pull_reference)],
  ).toEqual({
    digest: balanceAsset.preview.digest,
    url: balanceAsset.preview.url,
  });

  let overlapResult!: ReturnType<typeof draft.addAsset>;
  await act(() => {
    overlapResult = draft.addAsset(
      balanceAsset,
      studio516Room.layout,
      [-1.2, 0.86, -0.36],
    );
  });
  expect(overlapResult).toEqual({ ok: false, reason: "overlap" });

  await act(() => {
    draft.moveInstrument("heater", [0.8, 0.86, -0.36]);
    draft.rotateInstrument("heater", Math.PI / 2);
    draft.setPose("heater", [0.9, 0.86, -0.3], [0, Math.PI, 0]);
  });
  expect(draft.draftScene?.instruments[0]).toMatchObject({
    id: "heater",
    position: [0.9, 0.86, -0.3],
    rotation: [0, Math.PI, 0],
  });

  const upgradedHeater = makeHubAsset("heater", "e", "f", "2.0.0");
  await act(() => {
    draft.replaceInstrumentAsset("heater", upgradedHeater);
  });
  expect(draft.draftScene?.instruments[0]).toMatchObject({
    asset: upgradedHeater.pull_reference,
    version: "2.0.0",
  });
  expect(
    draft.draftPreviews[extractAssetIdentity(upgradedHeater.pull_reference)],
  ).toEqual({
    digest: upgradedHeater.preview.digest,
    url: upgradedHeater.preview.url,
  });

  await act(() => {
    draft.changeRoom(starterRoom.ref, "Starter Bench");
    draft.rename("Renamed Lab");
  });
  expect(draft.draftScene?.room).toBe(starterRoom.ref);
  expect(draft.draftScene?.name).toBe("Renamed Lab");

  await act(() => {
    draft.removeInstrument("heater");
  });
  expect(draft.draftScene?.instruments.map((item) => item.id)).toEqual([
    "balance",
  ]);

  await act(() => draft.exitLayoutMode());
  expect(draft.editing).toBe(false);
  expect(draft.draftScene).toBeNull();
  expect(draft.dirty).toBe(false);
  expect(draft.draftPreviews).toEqual({});
});

it("caps local undo/redo history at 20 steps, clears redo on fresh edits, and clears dirty when undone to baseline", async () => {
  let draft!: ReturnType<typeof useSimulationDraft>;
  function Harness() {
    draft = useSimulationDraft("lab-history");
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(() => root!.render(<Harness />));

  const saved = makeSavedScene();
  await act(() => draft.enterLayoutMode(saved));

  await act(() => {
    draft.rename("Step 1");
  });
  expect(draft.dirty).toBe(true);
  await act(() => {
    draft.undo();
  });
  expect(draft.dirty).toBe(false);
  expect(draft.canUndo).toBe(false);
  expect(draft.canRedo).toBe(true);

  await act(() => {
    draft.redo();
  });
  expect(draft.dirty).toBe(true);
  expect(draft.draftScene?.name).toBe("Step 1");

  await act(() => {
    for (let step = 2; step <= 26; step += 1) {
      draft.rename(`Step ${step}`);
    }
  });
  expect(draft.draftScene?.name).toBe("Step 26");

  let undoCount = 0;
  while (draft.canUndo) {
    await act(() => {
      draft.undo();
      undoCount += 1;
    });
  }
  expect(undoCount).toBe(MAX_DRAFT_HISTORY_STEPS);
  expect(draft.draftScene?.name).toBe("Step 6");
  expect(draft.canRedo).toBe(true);

  await act(() => {
    draft.rename("Fresh Branch");
  });
  expect(draft.canRedo).toBe(false);
});

it("resets draft state immediately when labId changes", async () => {
  let draft!: ReturnType<typeof useSimulationDraft>;
  function Harness({ labId }: { labId?: string | null }) {
    draft = useSimulationDraft(labId);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(() => root!.render(<Harness labId="lab-1" />));

  await act(() => draft.enterLayoutMode(makeSavedScene()));
  await act(() => {
    draft.rename("Dirty Lab 1");
  });
  expect(draft.editing).toBe(true);
  expect(draft.dirty).toBe(true);

  await act(() => root!.render(<Harness labId="lab-2" />));
  expect(draft.editing).toBe(false);
  expect(draft.draftScene).toBeNull();
  expect(draft.dirty).toBe(false);
  expect(draft.canUndo).toBe(false);
});

it("preserves draft when cold-mount labId resolves from null to the same lab, resets on mismatch, supports rebaseToLatest, and memoizes return value", async () => {
  let draft!: ReturnType<typeof useSimulationDraft>;
  function Harness({ labId, tick }: { labId?: string | null; tick: number }) {
    void tick;
    draft = useSimulationDraft(labId);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(() => root!.render(<Harness labId={null} tick={0} />));

  const firstHandle = draft;
  await act(() => root!.render(<Harness labId={null} tick={1} />));
  expect(draft).toBe(firstHandle);

  await act(() => draft.enterLayoutMode(makeSavedScene(), "lab-a"));
  await act(() => draft.rename("Cold Mount Draft"));
  expect(draft.editing).toBe(true);
  expect(draft.dirty).toBe(true);

  await act(() => root!.render(<Harness labId="lab-a" tick={2} />));
  expect(draft.editing).toBe(true);
  expect(draft.dirty).toBe(true);
  expect(draft.draftScene?.name).toBe("Cold Mount Draft");

  const latestFromServer: SimulationEnvironment = {
    ...makeSavedScene(),
    revision: 9,
    name: "Server Latest",
  };
  await act(() => draft.rebaseToLatest(latestFromServer));
  expect(draft.editing).toBe(true);
  expect(draft.dirty).toBe(false);
  expect(draft.canUndo).toBe(false);
  expect(draft.canRedo).toBe(false);
  expect(draft.draftScene).toEqual(latestFromServer);

  await act(() => root!.render(<Harness labId={null} tick={3} />));
  await act(() => draft.enterLayoutMode(makeSavedScene(), "lab-a"));
  await act(() => draft.rename("Lab A Only"));
  await act(() => root!.render(<Harness labId="lab-b" tick={4} />));
  expect(draft.editing).toBe(false);
  expect(draft.draftScene).toBeNull();
});

it("applies back-to-back addAsset calls atomically within a single act without dropping earlier placements", async () => {
  let draft!: ReturnType<typeof useSimulationDraft>;
  function Harness() {
    draft = useSimulationDraft("lab-atomic");
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(() => root!.render(<Harness />));

  const firstAddAssetRef = draft.addAsset;
  const balanceAsset = makeHubAsset("balance", "1", "2", "1.0.0");
  const shakerAsset = makeHubAsset("shaker", "3", "4", "1.0.0");

  let firstResult!: ReturnType<typeof draft.addAsset>;
  let secondResult!: ReturnType<typeof draft.addAsset>;
  let overlapResult!: ReturnType<typeof draft.addAsset>;
  await act(() => {
    draft.enterLayoutMode(makeSavedScene());
    firstResult = draft.addAsset(
      balanceAsset,
      studio516Room.layout,
      [-1.2, 0.86, -0.36],
    );
    secondResult = draft.addAsset(
      shakerAsset,
      studio516Room.layout,
      [-0.4, 0.86, -0.36],
    );
    overlapResult = draft.addAsset(
      shakerAsset,
      studio516Room.layout,
      [-0.4, 0.86, -0.36],
    );
  });

  expect(draft.addAsset).toBe(firstAddAssetRef);
  expect(firstResult.ok).toBe(true);
  expect(secondResult.ok).toBe(true);
  expect(overlapResult).toEqual({ ok: false, reason: "overlap" });
  expect(draft.draftScene?.instruments.map((item) => item.id)).toEqual([
    "heater",
    "probe",
    "balance",
    "shaker",
  ]);
});
