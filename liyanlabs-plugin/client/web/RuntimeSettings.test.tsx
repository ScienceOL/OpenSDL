// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  createPersonalClientModuleAccess,
  createTestPreferences,
  personalScopeId,
} from "../shared/__fixtures__/clientModuleContextFixture";
import * as runtimeSettings from "../shared/hooks/useRuntimeSettings";
import type { RuntimeConfig } from "../shared/hooks/useRuntimeSettings";
import { RuntimeSettings, RuntimeSettingsForm } from "./RuntimeSettings";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key.split(".").at(-1) ?? key,
  }),
}));

const mockOpenSDLContext = {
  installationId: "install-runtime",
  scopeId: personalScopeId("install-runtime"),
  access: createPersonalClientModuleAccess(),
  environment: { backendUrl: "https://test.liyanlabs.com" },
  preferences: createTestPreferences(),
  users: { lookup: async () => ({}) },
};

vi.mock("../shared/runtime", () => ({
  useOpenSDL: () => mockOpenSDLContext,
}));

function runtime(
  connection: RuntimeConfig["connection"],
): ComponentProps<typeof RuntimeSettingsForm>["runtime"] {
  return {
    inspected: true,
    config: { ...runtimeSettings.defaultRuntimeConfig, connection },
    hub: {
      origin: "https://hub.test.liyanlabs.com",
      default_origin: "https://hub.test.liyanlabs.com",
      customized: false,
      writable: true,
    },
    hubBusy: false,
    hubFailure: undefined,
    hubError: "",
    hubActionState: "idle",
    updateHubOrigin: vi.fn().mockResolvedValue(null),
    connections: [],
    selectedProfileId: null,
    selectedConnection: null,
    addingConnection: false,
    beginAddConnection: vi.fn(),
    cancelAddConnection: vi.fn(),
    selectConnection: vi.fn(),
    createProfile: vi.fn(),
    deleteProfile: vi.fn(),
    setConfig: vi.fn(),
    setMode: vi.fn(),
    remote: connection.mode === "remote",
    attached: false,
    canRepair: false,
    state: "stopped",
    busy: false,
    error: "",
    actionFailure: undefined,
    runtimeFailure: undefined,
    failure: undefined,
    authorization: null,
    laboratory: undefined,
    capabilities: null,
    hasPhysical: !(
      connection.mode === "local" && connection.simulation_only === true
    ),
    hasSimulation: true,
    simulationStatus: null,
    inspectionStale: false,
    dirty: false,
    act: vi.fn(),
    save: vi.fn(),
    refresh: vi.fn(),
    actionState: () => "idle",
  };
}

it("shows saved laboratories in the plugin configuration entry", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const connection = {
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.10:50051",
  } as const;
  const model = {
    ...runtime(connection),
    connections: [
      { id: "a", adopted: false, connection, has_physical: true },
      {
        id: "b",
        adopted: false,
        connection: { ...connection, endpoint: "100.64.0.9:50051" },
        has_physical: true,
      },
    ],
    selectedProfileId: "a",
  };
  const hook = vi.spyOn(runtimeSettings, "useRuntimeSettings");
  hook.mockReturnValue(model);
  try {
    await act(() => root.render(<RuntimeSettings />));
    expect(container.querySelectorAll('[role="combobox"]')).toHaveLength(1);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(3);
    const add = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "add",
    );
    expect(add).toBeDefined();
    await act(() => add?.click());
    expect(model.beginAddConnection).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
    hook.mockRestore();
  }
});

async function openConnectionHelp(container: HTMLElement) {
  const button = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("connectionHelp"),
  );
  expect(button).toBeDefined();
  await act(() => button?.click());
}

it("shows one selected connection method and opens its guide only on request", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const model = runtime({
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.9:50051",
  });
  try {
    await act(() => root.render(<RuntimeSettingsForm runtime={model} />));
    expect(container.querySelector('img[alt="OpenSDL"]')).not.toBeNull();
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]?.textContent).toContain("accountTab");
    expect(container.querySelector('svg[role="img"]')).toBeNull();
    expect(container.querySelector("code")).toBeNull();
    const help = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("connectionHelp"),
    );
    expect(help?.getAttribute("aria-expanded")).toBe("false");
    await act(() => help?.click());
    expect(help?.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("hostTitle");
    expect(container.textContent).toContain("clientTitle");
    expect(
      [...container.querySelectorAll("mark")].map((mark) => mark.textContent),
    ).toEqual(["boundAccountBadge", "approvedAccountBadge"]);
    expect(container.textContent).toContain("firstJoinTitle");
    expect(container.textContent).toContain("adminRoleTitle");
    expect(container.textContent).toContain("memberRoleTitle");
    expect(container.textContent).toContain("memberIdPath");
    expect(container.textContent).toContain("grantTitle");
    expect(container.textContent).toContain("membersTitle");
  } finally {
    await act(() => root.unmount());
    container.remove();
  }
});

it("reveals advanced device fields through the local settings disclosure", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(<RuntimeSettingsForm runtime={runtime({ mode: "local" })} />),
    );
    await openConnectionHelp(container);
    const animation = container.querySelector("svg[role='img']");
    expect(animation?.textContent).toContain("OpenSDL");
    expect(animation?.textContent).toContain("localDevices");
    expect(
      animation?.querySelector('[repeatCount="indefinite"]'),
    ).toBeInstanceOf(SVGElement);
    expect(
      container.querySelectorAll('[data-slot="accordion-trigger"]'),
    ).toHaveLength(2);
    expect(container.querySelector("code")).toBeNull();
    const trigger = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("advancedHardware"),
    )!;
    const fields = [...container.querySelectorAll("div")].find(
      (element) => element.id === trigger.getAttribute("aria-controls"),
    )!;
    expect(fields.hidden).toBe(true);
    await act(() => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(fields.hidden).toBe(false);
    expect(fields.querySelectorAll("input")).toHaveLength(3);
  } finally {
    await act(() => root.unmount());
  }
});

it("uses the backend for the login command without an environment picker", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  try {
    await act(() =>
      root.render(
        <RuntimeSettingsForm
          runtime={runtime({
            mode: "remote",
            auth: "account",
            endpoint: "100.64.0.10:50051",
          })}
        />,
      ),
    );
    expect(container.querySelectorAll('[role="combobox"]')).toHaveLength(0);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(3);
    await openConnectionHelp(container);
    const animation = container.querySelector("svg[role='img']");
    expect(animation?.textContent).not.toContain("XXXX-XXXX");
    expect(animation?.textContent).toContain("/#/osdl/authorize");
    expect(animation?.textContent).toContain("accountBound");
    expect(animation?.querySelector("animateMotion")).toBeNull();
    expect(animation?.textContent).toContain("approveAction");
    expect(animation?.textContent).toContain("test.liyanlabs.com");
    expect(
      animation?.querySelector('animate[repeatCount="indefinite"]'),
    ).toBeInstanceOf(SVGElement);
    const command =
      "lab --instance laboratory login --server https://test.liyanlabs.com";
    const [first, grant, members] =
      container.querySelectorAll<HTMLButtonElement>(
        '[data-slot="accordion-trigger"]',
      );
    expect(first.textContent).toContain("requestTitle");
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("bindStepTitle");
    expect(container.textContent).toContain("approveHint");
    expect(container.textContent).toContain("serveStepTitle");
    expect(container.textContent).toContain("expired");
    expect(container.querySelector("code")?.textContent).toBe(command);
    const copy = container.querySelector<HTMLButtonElement>(
      'button[aria-label="copyCommand"]',
    )!;
    await act(() => copy.click());
    expect(writeText).toHaveBeenCalledWith(command);
    await act(() => grant.click());
    expect(first.getAttribute("aria-expanded")).toBe("false");
    expect(grant.getAttribute("aria-expanded")).toBe("true");
    expect(
      grant.closest('[data-slot="accordion-item"]')?.querySelector("code")
        ?.textContent,
    ).toBe(
      "lab --instance laboratory auth account grant MEMBER_ACCOUNT_ID --role viewer",
    );
    await act(() => members.click());
    expect(
      [
        ...(members
          .closest('[data-slot="accordion-item"]')
          ?.querySelectorAll("code") ?? []),
      ].map(({ textContent }) => textContent),
    ).toEqual([
      "lab --instance laboratory auth account list",
      "lab --instance laboratory auth account revoke MEMBER_ACCOUNT_ID",
    ]);
  } finally {
    await act(() => root.unmount());
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("shows the invitation flow for public-key pairing", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const model = runtime({
    mode: "remote",
    auth: "public_key",
    endpoint: "",
  });
  try {
    await act(() => root.render(<RuntimeSettingsForm runtime={model} />));
    const address = container.querySelector<HTMLInputElement>(
      'input[placeholder="100.64.0.1:50051"]',
    );
    expect(address?.value).toBe("");
    expect(address?.labels?.[0].textContent).toBe("remoteEndpoint");
    expect(container.textContent).not.toContain("approveHint");
    await openConnectionHelp(container);
    expect(container.textContent).toContain("oneComputerBadge");
    expect(container.textContent).toContain("hostRole");
    expect(container.textContent).toContain("hostTitle");
    expect(container.textContent).toContain("hostOrder");
    expect(container.textContent).toContain("clientRole");
    expect(container.textContent).toContain("clientTitle");
    expect(container.textContent).toContain("clientOrder");
    expect(container.textContent).toContain("handoffLabel");
    expect(container.textContent).toContain("readAccessTitle");
    expect(container.textContent).toContain("operateAccessTitle");
    expect(container.textContent).toContain("ticketTitle");
    expect(container.textContent).toContain("pairHint");
    expect(container.textContent).toContain("rePairFooter");
    expect(container.querySelector("code")?.textContent).toBe(
      "lab auth invite --instance laboratory",
    );
    const animation = container.querySelector("svg[role='img']");
    expect(
      animation?.querySelector("animateMotion")?.getAttribute("repeatCount"),
    ).toBe("indefinite");
    expect(animation?.textContent).toContain("opensdl-pair-v1.…");
    expect(animation?.textContent).toContain("pairedStatus");
    expect(animation?.closest("figure")?.querySelector("button")).toBeNull();
    expect(container.textContent).not.toContain("repairHint");
    expect(model.save).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

it("offers re-pairing in the revocation notice with the saved address", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const endpoint = "100.64.0.10:50051";
  const model = {
    ...runtime({ mode: "remote", auth: "public_key", endpoint }),
    state: "configured",
    error: "grant_revoked",
    canRepair: true,
    authorization: {
      lab_id: "paired-lab",
      auth: "public_key" as const,
      access: "read" as const,
      expires_at: 1_800_000_000,
    },
  };
  try {
    await act(() => root.render(<RuntimeSettingsForm runtime={model} />));
    expect(container.querySelector("input:not([type='radio'])")).toHaveProperty(
      "value",
      endpoint,
    );
    const repair = container.querySelector<HTMLButtonElement>(
      'button[aria-describedby$="-repair"]',
    )!;
    expect(repair.textContent).toContain("repair");
    expect(repair.closest("footer")).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "grant_revoked",
    );
    expect(container.textContent).not.toContain("authorizationDetails");
    const hint = container.querySelector(
      `[id="${repair.getAttribute("aria-describedby")}"]`,
    );
    expect(hint?.textContent).toBe("repairHint");
    await act(() => repair.click());
    expect(model.save).toHaveBeenCalledWith("runtime.pair");
  } finally {
    await act(() => root.unmount());
  }
});

it("exposes OpenSDL Hub advanced settings in remote mode and supports presets and reset", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const model = runtime({
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.9:50051",
  });
  try {
    await act(() => root.render(<RuntimeSettingsForm runtime={model} />));
    const trigger = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("subtitleDefault"),
    )!;
    expect(trigger).toBeDefined();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await act(() => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const prodButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "prod",
    )!;
    expect(prodButton).toBeDefined();
    await act(() => prodButton.click());

    const originInput = container.querySelector<HTMLInputElement>(
      'input[placeholder="https://hub.liyanlabs.com"]',
    )!;
    expect(originInput.value).toBe("https://hub.liyanlabs.com");

    const saveButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("save"),
    )!;
    await act(() => saveButton.click());
    expect(model.updateHubOrigin).toHaveBeenCalledWith(
      "https://hub.liyanlabs.com",
    );

    const resetButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("reset"),
    )!;
    await act(() => resetButton.click());
    expect(model.updateHubOrigin).toHaveBeenCalledWith(null);
  } finally {
    await act(() => root.unmount());
  }
});

it("hides OpenSDL Hub settings when hub is null and enforces read-only controls when hub is not writable", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const baseModel = runtime({
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.9:50051",
  });
  try {
    await act(() =>
      root.render(
        <RuntimeSettingsForm runtime={{ ...baseModel, hub: null }} />,
      ),
    );
    expect(
      [...container.querySelectorAll("button")].find((button) =>
        button.textContent?.includes("subtitleDefault"),
      ),
    ).toBeUndefined();
    expect(
      container.querySelector('input[placeholder="https://hub.liyanlabs.com"]'),
    ).toBeNull();

    const readOnlyModel = {
      ...baseModel,
      hub: {
        origin: "https://hub.test.liyanlabs.com",
        default_origin: "https://hub.test.liyanlabs.com",
        customized: false,
        writable: false,
      },
    };
    await act(() =>
      root.render(<RuntimeSettingsForm runtime={readOnlyModel} />),
    );
    const trigger = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("subtitleDefault"),
    )!;
    await act(() => trigger.click());

    expect(container.textContent).toContain("readOnlyHint");
    const originInput = container.querySelector<HTMLInputElement>(
      'input[placeholder="https://hub.liyanlabs.com"]',
    )!;
    expect(originInput.readOnly).toBe(true);
    expect(originInput.disabled).toBe(true);

    const prodButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "prod",
    )!;
    const saveButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("save"),
    )!;
    const resetButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.includes("reset"),
    )!;
    expect(prodButton.disabled).toBe(true);
    expect(saveButton.disabled).toBe(true);
    expect(resetButton.disabled).toBe(true);
    await act(() => prodButton.click());
    await act(() => saveButton.click());
    expect(readOnlyModel.updateHubOrigin).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});
it("keeps connection help open across mode switches with a single tabpanel", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const accountModel = runtime({
    mode: "remote",
    auth: "account",
    endpoint: "100.64.0.9:50051",
  });
  const publicKeyModel = runtime({
    mode: "remote",
    auth: "public_key",
    endpoint: "100.64.0.9:50051",
  });
  const localModel = runtime({ mode: "local" });
  try {
    await act(() =>
      root.render(<RuntimeSettingsForm runtime={accountModel} />),
    );
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    expect(
      container.querySelector('[data-slot="animated-tabs-contents"]'),
    ).toBeNull();

    await openConnectionHelp(container);
    expect(container.textContent).toContain("approveHint");

    await act(() =>
      root.render(<RuntimeSettingsForm runtime={publicKeyModel} />),
    );
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    expect(container.textContent).toContain("pairHint");
    expect(container.textContent).not.toContain("approveHint");

    await act(() => root.render(<RuntimeSettingsForm runtime={localModel} />));
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    expect(container.textContent).toContain("advancedHardware");
    expect(container.querySelector("svg[role='img']")?.textContent).toContain(
      "localDevices",
    );
  } finally {
    await act(() => root.unmount());
  }
});
