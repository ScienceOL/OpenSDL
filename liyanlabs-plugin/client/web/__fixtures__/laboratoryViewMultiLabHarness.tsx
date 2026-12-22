import {
  clickLabel,
  createLaboratoryTestQueryClient,
  laboratoryInventory as inventory,
  resetLaboratoryInventory,
} from "./laboratoryViewTestHarness";
import { createMemoryOpenSDLSettings } from "../../shared/core/openSDLDashboardSettings";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect } from "vitest";
import type {
  HubConfigSnapshot,
  SavedLaboratoryConnection,
  SceneArchiveListSnapshot,
  SceneArchiveSummary,
  SimulationState,
  SimulationStatus,
} from "../../shared/contract";
import { studio516Room } from "../../shared/core/environmentAsset";
import { clearLaboratoryViewMemory } from "../laboratoryViewMemory";
import { LaboratoryView } from "../LaboratoryView";

export { clickLabel, createLaboratoryTestQueryClient, inventory };

const settingsStore = createMemoryOpenSDLSettings();
const { dashboardSettings, cameraViewSettings } = settingsStore;

export function resetMultiLabHarness() {
  resetLaboratoryInventory();
  settingsStore.clear();
  clearLaboratoryViewMemory();
}

export async function flushViewUpdates() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

export async function clickButtonContaining(
  root: ParentNode,
  fragment: string,
) {
  const button = [...root.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(fragment),
  );
  expect(button, `button containing "${fragment}"`).toBeDefined();
  await act(async () => {
    button!.click();
  });
  await flushViewUpdates();
}

export async function mountLaboratoryView(queryClient: QueryClient) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <LaboratoryView
          dashboardSettings={dashboardSettings}
          cameraViewSettings={cameraViewSettings}
        />
      </QueryClientProvider>,
    );
  });
  await flushViewUpdates();
  return {
    container,
    cleanup: async () => {
      await act(() => root.unmount());
      queryClient.clear();
      container.remove();
    },
  };
}

export async function setTextInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export const slot = (root: ParentNode, name: string) =>
  root.querySelector<HTMLElement>(`[data-slot="${name}"]`);

export const labCardButton = (root: ParentNode, labId: string) =>
  root.querySelector<HTMLButtonElement>(
    `[data-slot="laboratory-card"][data-lab-id="${labId}"] button[aria-pressed]`,
  )!;

export const heroEnterButton = (root: ParentNode) =>
  root.querySelector<HTMLButtonElement>('[data-slot="laboratory-hero-enter"]')!;

export async function focusLabCard(root: ParentNode, labId: string) {
  const card = root.querySelector<HTMLElement>(
    `[data-slot="laboratory-card"][data-lab-id="${labId}"]`,
  )!;
  if (card.dataset.focused !== "true") {
    await act(async () => {
      labCardButton(root, labId).click();
    });
  }
}

export async function clickLabCard(root: ParentNode, labId: string) {
  await focusLabCard(root, labId);
  await act(async () => {
    heroEnterButton(root).click();
  });
  await flushViewUpdates();
}

export async function clickTab(root: ParentNode, tabId: string) {
  const tab = root.querySelector<HTMLButtonElement>(
    `[data-slot="laboratory-detail-header"] [role="tab"][data-tab="${tabId}"]`,
  );
  expect(tab, `tab "${tabId}"`).not.toBeNull();
  await act(async () => {
    tab!.click();
  });
  await flushViewUpdates();
}

export async function clickBackToGallery(root: ParentNode) {
  const button = root.querySelector<HTMLButtonElement>(
    '[data-slot="laboratory-detail-header"] [data-slot="laboratory-back-button"]',
  );
  expect(button, "header back button").not.toBeNull();
  await act(async () => {
    button!.click();
  });
  await flushViewUpdates();
}

export async function submitDialogForm(dialog: HTMLElement) {
  await act(async () => {
    dialog
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await flushViewUpdates();
}

export function makeScene(
  name: string,
  revision = 2,
  instruments: Array<Record<string, unknown>> = [],
  sceneId = "scene-default",
) {
  return {
    scene_id: sceneId,
    revision,
    room: studio516Room.ref,
    name,
    instruments,
  };
}

export function makePhysicalConnection(
  overrides: Partial<SavedLaboratoryConnection> &
    Pick<SavedLaboratoryConnection, "id">,
): SavedLaboratoryConnection {
  return {
    adopted: false,
    connection: {
      mode: "remote",
      auth: "account",
      endpoint: "http://100.64.0.10:50051",
    },
    name: "Central Research",
    description: "Chemistry and automation",
    icon: "microscope",
    has_physical: true,
    ...overrides,
  };
}

export function makeSimulationConnection(
  overrides: Partial<SavedLaboratoryConnection> &
    Pick<SavedLaboratoryConnection, "id">,
): SavedLaboratoryConnection {
  return {
    adopted: false,
    connection: {
      mode: "local",
      simulation_only: true,
    },
    name: "PCR Sandbox",
    description: "Isolated simulation bench",
    icon: "dna",
    has_physical: false,
    ...overrides,
  };
}

export function makeSceneSummary(
  overrides: Partial<SceneArchiveSummary> &
    Pick<SceneArchiveSummary, "id" | "name">,
): SceneArchiveSummary {
  return {
    description: "",
    room: studio516Room.ref,
    revision: 2,
    instrument_count: 1,
    created_at_unix: 1765843200,
    updated_at_unix: 1765843200,
    ...overrides,
  };
}

export function makeSceneListSnapshot(
  activeSceneId: string,
  scenes: SceneArchiveSummary[],
  runningSceneId: string | null = null,
  simulationState: SimulationState = runningSceneId ? "running" : "stopped",
): SceneArchiveListSnapshot {
  return {
    active_scene_id: activeSceneId,
    running_scene_id: runningSceneId,
    simulation_state: simulationState,
    scenes,
  };
}

export function makeSimStatus(
  activeSceneId: string,
  state: SimulationState = "stopped",
  runningSceneId: string | null = null,
  revision = 2,
): SimulationStatus {
  return {
    state,
    active_scene_id: activeSceneId,
    running_scene_id: runningSceneId,
    scene_revision: revision,
    device_count: state === "running" ? 1 : 0,
    error_message: "",
    last_error: null,
  };
}

export function makeHubConfig(
  overrides: Partial<HubConfigSnapshot> = {},
): HubConfigSnapshot {
  return {
    origin: "https://hub.liyanlabs.com",
    default_origin: "https://hub.liyanlabs.com",
    customized: false,
    writable: true,
    ...overrides,
  };
}
