// @vitest-environment jsdom
import React, { act, forwardRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ClientModuleAccessContext,
  ClientModuleAccessSnapshot,
  ClientModuleRole,
} from "@liyanlabs/plugin-sdk";
import {
  ClientModuleAccessStore,
  createPersonalClientModuleAccess,
  createTestPreferences,
  createTestToolAdapter,
  personalScopeId,
  sharedScopeId,
} from "../shared/__fixtures__/clientModuleContextFixture";
import type {
  HubConfigSnapshot,
  LaboratoryProfile,
  OsdlDevice,
} from "../shared/contract";
import { projectSimulationDevices } from "../shared/core/simulationWorld";
import type { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => {
  const element =
    (tag: string) =>
    ({
      children,
      accessibilityLabel,
      accessibilityRole,
      testID,
    }: {
      children?: React.ReactNode;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      testID?: string;
    }) =>
      React.createElement(
        tag,
        {
          "aria-label": accessibilityLabel,
          role: accessibilityRole,
          "data-testid": testID,
        },
        children,
      );
  return {
    AppState: {
      currentState: "active",
      addEventListener: () => ({ remove() {} }),
    },
    BackHandler: {
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    Platform: { OS: "ios" },
    useWindowDimensions: () => ({
      width: 820,
      height: 900,
      scale: 2,
      fontScale: 1,
    }),
    View: element("div"),
    Text: element("span"),
    Image: element("img"),
    ScrollView: element("div"),
    KeyboardAvoidingView: element("div"),
    ActivityIndicator: element("div"),
    TextInput: ({
      value,
      onChangeText,
      accessibilityLabel,
      editable,
      multiline,
    }: {
      value: string;
      onChangeText: (value: string) => void;
      accessibilityLabel?: string;
      editable?: boolean;
      multiline?: boolean;
    }) =>
      React.createElement(multiline ? "textarea" : "input", {
        value,
        disabled: editable === false,
        "aria-label": accessibilityLabel,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
          onChangeText(event.target.value),
      }),
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
  };
});

vi.mock("@liyanlabs/plugin-ui", () => ({
  WebView: forwardRef(() => <div data-testid="native-webview" />),
  CapsuleContentViewport: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="capsule-viewport">{children}</div>
  ),
  Pressable: ({
    onPress,
    testID,
    accessibilityState,
    children,
  }: {
    onPress: () => void;
    testID?: string;
    accessibilityState?: { selected?: boolean };
    children?: React.ReactNode;
  }) => (
    <button
      type="button"
      onClick={onPress}
      data-testid={testID}
      aria-pressed={accessibilityState?.selected}
    >
      {children}
    </button>
  ),
  Input: ({
    label,
    value,
    onChangeText,
    editable,
    multiline,
    placeholder,
  }: {
    label?: string;
    value: string;
    onChangeText: (value: string) => void;
    editable?: boolean;
    multiline?: boolean;
    placeholder?: string;
  }) =>
    React.createElement(multiline ? "textarea" : "input", {
      value,
      placeholder,
      disabled: editable === false,
      "aria-label": label,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        onChangeText(event.target.value),
    }),
  SegmentedControl: ({
    segments,
    value,
    onChange,
  }: {
    segments: { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div role="tablist">
      {segments.map((segment) => (
        <button
          key={segment.value}
          type="button"
          role="tab"
          aria-selected={segment.value === value}
          onClick={() => onChange(segment.value)}
        >
          {segment.label}
        </button>
      ))}
    </div>
  ),
  spacing: { sm: 8, md: 12, lg: 16, xl: 24 },
  typography: { body: {}, footnote: {}, heading: {}, subheading: {} },
  useThemeColors: () => ({
    isDark: false,
    colors: {
      text: "#111",
      textSecondary: "#555",
      textTertiary: "#888",
      bg: "#fff",
      surface: "#eee",
      surfaceRaised: "#e5e5e5",
      separator: "#ddd",
      separatorStrong: "#ccc",
      accent: "#975",
      error: "#a00",
      success: "#080",
    },
  }),
  Button: ({
    children,
    onPress,
    disabled,
    loading,
    accessibilityLabel,
    testID,
  }: {
    children?: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) => (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled || loading}
      aria-label={accessibilityLabel}
      data-testid={testID}
    >
      {children}
    </button>
  ),
  Select: ({
    label,
    value,
    disabled,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    disabled?: boolean;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <select
      value={value}
      disabled={disabled}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" />
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

const INSTALLATION_ID = "11111111-1111-4111-8111-111111111111";
const SHARE_ID = "55555555-5555-4555-8555-555555555555";
const PROFILE_ID = "66666666-6666-4666-8666-666666666666";
const REVISION_ID = "77777777-7777-4777-8777-777777777777";

const fixture = vi.hoisted(() => ({
  access: undefined as ClientModuleAccessContext | undefined,
  scopeId: "share:55555555-5555-4555-8555-555555555555",
  inspected: true,
  runtimeState: "stopped" as string,
  hasPhysical: true,
  hub: null as HubConfigSnapshot | null,
  laboratory: null as LaboratoryProfile | null,
  devices: [] as OsdlDevice[],
  call: vi.fn(),
  refresh: vi.fn(),
  act: vi.fn(),
}));

const openSDLContext = {
  installationId: INSTALLATION_ID,
  identity: `share:${SHARE_ID}/opensdl.native`,
  get scopeId() {
    return fixture.scopeId;
  },
  get access() {
    return fixture.access;
  },
  ...createTestToolAdapter((operation, args, options) =>
    fixture.call(operation, args, options),
  ),
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | { name?: string; defaultValue?: string },
    ) => {
      if (typeof options === "string") return options;
      if (options?.name) return `${key}:${options.name}`;
      return options?.defaultValue ?? key;
    },
    i18n: { resolvedLanguage: "en" },
  }),
}));

vi.mock("../shared/runtime", () => ({
  useLaboratoryAuthorityDenied: () => false,
  useOpenSDL: () => openSDLContext,
  refreshDevices: vi.fn(),
}));

function createMockRuntime(): ReturnType<typeof useRuntimeSettings> {
  return {
    inspected: fixture.inspected,
    config: null,
    hub: fixture.hub,
    hubBusy: false,
    hubFailure: undefined,
    hubError: "",
    hubActionState: "idle" as const,
    updateHubOrigin: vi.fn(),
    connections: [],
    selectedProfileId: PROFILE_ID,
    selectedConnection: null,
    addingConnection: false,
    beginAddConnection: vi.fn(),
    cancelAddConnection: vi.fn(),
    selectConnection: vi.fn(),
    createProfile: vi.fn(),
    deleteProfile: vi.fn(),
    dirty: false,
    setConfig: vi.fn(),
    setMode: vi.fn(),
    remote: false,
    attached: fixture.runtimeState === "running",
    canRepair: false,
    state: fixture.runtimeState,
    authorization: null,
    laboratory: fixture.laboratory ?? undefined,
    capabilities: { has_physical: fixture.hasPhysical, has_simulation: true },
    hasPhysical: fixture.hasPhysical,
    hasSimulation: true,
    simulationStatus: null,
    inspectionStale: false,
    busy: false,
    actionFailure: undefined,
    runtimeFailure: undefined,
    failure: undefined,
    error: "",
    act: fixture.act,
    save: vi.fn(),
    refresh: fixture.refresh,
    actionState: () => "idle" as const,
  };
}

vi.mock("../shared/hooks/useRuntimeSettings", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../shared/hooks/useRuntimeSettings")
  >()),
  useRuntimeSettings: () => createMockRuntime(),
}));

vi.mock("../shared/hooks/queries/useOsdlDevicesQuery", () => ({
  useOsdlDevices: () => ({
    isSuccess: true,
    isPending: false,
    isFetching: false,
    isError: false,
    accessDenied: false,
    refetch: vi.fn(),
    data: { devices: fixture.devices, cameras: [], workers: [] },
  }),
  useSendOsdlCommand: () => ({
    isPending: false,
    mutateAsync: vi.fn(),
  }),
}));

vi.mock("./RuntimeSettings", () => ({
  RuntimeSettingsForm: () => <div data-testid="native-runtime-settings" />,
  NativeHubSettingsCard: () => <div data-testid="native-hub-settings" />,
}));

vi.mock("./LaboratoryDirectoryBar", () => ({
  LaboratoryDirectoryBar: () => <div data-testid="native-directory-bar" />,
}));

vi.mock("./LaboratoryDeviceOverview", () => ({
  LaboratoryDeviceOverview: () => <div data-testid="native-device-overview" />,
}));

vi.mock("./SimulationTab", () => ({
  SimulationTab: () => <div data-testid="native-simulation-tab" />,
}));

import { LaboratoryView } from "./LaboratoryView";
import { LaboratorySettings } from "./LaboratorySettings";
import { LaboratoryCamera } from "./LaboratoryCamera";
import { SimulationEnvironmentControls } from "./SimulationEnvironmentControls";
import { SimulationInspector } from "./SimulationInspector";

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

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  fixture.inspected = true;
  fixture.runtimeState = "stopped";
  fixture.hasPhysical = true;
  fixture.hub = {
    origin: "https://hub.liyanlabs.com",
    default_origin: "https://hub.liyanlabs.com",
    customized: false,
    writable: false,
  };
  fixture.laboratory = {
    name: "Bio Lab",
    description: "Shared bench",
    revision: REVISION_ID,
    writable: true,
    members: [],
  };
  fixture.devices = [];
  fixture.call.mockReset();
  fixture.refresh.mockReset().mockResolvedValue(undefined);
  fixture.act.mockReset().mockResolvedValue(true);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  queryClient.clear();
  fixture.access = undefined;
});

function findButton(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label,
  );
}

describe("native shared laboratory waiting states and role gating", () => {
  it("shows native waiting card for offline and disconnected shared laboratories and transitions when running", async () => {
    const store = new ClientModuleAccessStore(
      buildSharedSnapshot("viewer", false),
    );
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);

    const renderView = () =>
      act(() => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <LaboratoryView />
          </QueryClientProvider>,
        );
      });

    await renderView();
    const waitingCard = container.querySelector(
      '[data-testid="shared-laboratory-waiting"]',
    );
    expect(waitingCard).not.toBeNull();
    expect(waitingCard?.textContent).toContain("Dr. Lin");
    expect(waitingCard?.textContent).toContain("Lab Mac");
    expect(findButton("laboratories.shared.refresh")).toBeUndefined();
    expect(
      container.querySelector('[data-testid="native-directory-bar"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="native-runtime-settings"]'),
    ).toBeNull();

    await act(async () => {
      store.update(buildSharedSnapshot("viewer", true));
    });
    expect(
      container.querySelector('[data-testid="shared-laboratory-waiting"]'),
    ).not.toBeNull();
    const refreshButton = findButton("laboratories.shared.refresh");
    await act(async () => {
      refreshButton?.click();
    });
    expect(fixture.refresh).toHaveBeenCalledTimes(1);

    fixture.runtimeState = "running";
    await renderView();
    expect(
      container.querySelector('[data-testid="shared-laboratory-waiting"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="native-device-overview"]'),
    ).not.toBeNull();
  });

  it("hides native Hub and connection stop controls in shared mode even for managers and gates simulation controls by role", async () => {
    const store = new ClientModuleAccessStore(buildSharedSnapshot("viewer"));
    fixture.access = store.context;
    fixture.scopeId = sharedScopeId(SHARE_ID);
    fixture.runtimeState = "running";
    const mockRuntime = createMockRuntime();

    const balanceDevice: OsdlDevice = {
      device_id: "sim:balance",
      device_type: "balance",
      description: "",
      online: true,
      actions: [
        {
          name: "tare",
          description: "Zero scale",
        },
      ],
      last_status: {
        device_id: "sim:balance",
        timestamp: 10,
        properties: {
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          model_state: {
            schema_version: 2,
            model_id: "balance",
            run_id: "run-1",
            revision: 1,
            time_s: 0,
            motion: {},
            values: { mass_g: 12.5 },
          },
        },
      },
    };
    const simEntity = projectSimulationDevices([balanceDevice])[0];
    expect(simEntity).toBeDefined();

    const renderRoleSurface = (canOperate: boolean, canManage: boolean) =>
      act(() => {
        root.render(
          <div>
            <LaboratorySettings runtime={mockRuntime} />
            <LaboratoryCamera
              sourceId="cam131"
              label="Bench Camera"
              online={true}
              canSnapshot={true}
            />
            <SimulationEnvironmentControls
              lifecycleState="stopped"
              canOperate={canOperate}
              canManage={canManage}
              hasScene={true}
              hasInstruments={true}
              pending={false}
              loading={false}
              dirty={false}
              canUndo={false}
              canRedo={false}
              hubOpen={false}
              canReset={true}
              onUndo={vi.fn()}
              onRedo={vi.fn()}
              onBuild={vi.fn()}
              onEnterLayoutMode={vi.fn()}
              onRequestStopToEdit={vi.fn()}
              onStart={vi.fn()}
              onStop={vi.fn()}
              onReset={vi.fn()}
              onSaveLayout={vi.fn()}
              onDiscardLayout={vi.fn()}
            />
            <SimulationInspector
              entity={simEntity}
              actionName="tare"
              onSelectAction={vi.fn()}
              available={true}
              disabled={false}
              canOperate={canOperate}
              feedback={{ status: "idle" }}
              onSubmit={vi.fn().mockResolvedValue(true)}
            >
              {null}
            </SimulationInspector>
          </div>,
        );
      });

    await renderRoleSurface(false, false);
    expect(container.textContent).toContain("app.devicesPanel.profile.readOnly");
    expect(
      container.querySelector('[data-testid="native-hub-settings"]'),
    ).toBeNull();
    expect(container.textContent).not.toContain(
      "app.devicesPanel.profile.connection",
    );
    expect(container.textContent).not.toContain(
      "capsule.simulation.builder.start",
    );
    expect(container.textContent).not.toContain(
      "capsule.simulation.lifecycle.enterLayoutMode",
    );
    expect(
      container.querySelector('[data-testid="native-webview"]'),
    ).not.toBeNull();
    expect(findButton("Snapshot")).toBeUndefined();
    expect(
      container.querySelector('select[aria-label="capsule.simulation.selectAction"]'),
    ).toBeNull();

    await act(async () => {
      store.update(buildSharedSnapshot("operator"));
    });
    await renderRoleSurface(true, false);
    expect(container.textContent).toContain("capsule.simulation.builder.start");
    expect(findButton("Snapshot")).toBeDefined();
    expect(container.textContent).not.toContain(
      "capsule.simulation.lifecycle.enterLayoutMode",
    );
    expect(
      container.querySelector('select[aria-label="capsule.simulation.selectAction"]'),
    ).not.toBeNull();

    await act(async () => {
      store.update(buildSharedSnapshot("manager"));
    });
    await renderRoleSurface(true, true);
    expect(container.textContent).not.toContain(
      "app.devicesPanel.profile.readOnly",
    );
    expect(container.textContent).toContain(
      "capsule.simulation.lifecycle.enterLayoutMode",
    );
    expect(
      container.querySelector('[data-testid="native-hub-settings"]'),
    ).toBeNull();
    expect(container.textContent).not.toContain(
      "app.devicesPanel.profile.connection",
    );

    fixture.access = createPersonalClientModuleAccess();
    fixture.scopeId = personalScopeId(INSTALLATION_ID);
    await renderRoleSurface(true, true);
    expect(
      container.querySelector('[data-testid="native-hub-settings"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain(
      "app.devicesPanel.profile.connection",
    );
  });
});
