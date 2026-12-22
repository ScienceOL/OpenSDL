// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { laboratoryActionLayout } from "../shared/core/pipettingControls";
import { LaboratoryDeviceActions } from "./LaboratoryDeviceActions";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key.split(".").at(-1) }),
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  TextInput: () => null,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock("@liyanlabs/plugin-ui", () => ({
  spacing: {},
  typography: {},
  useThemeColors: () => ({ colors: {} }),
  Select: ({
    label,
    options,
  }: {
    label?: string;
    options: { value: string; label: string }[];
  }) => (
    <div data-options={options.map((option) => option.value).join(",")}>
      <span>{label}</span>
      {options.map((option) => (
        <span key={option.value}>{option.label}</span>
      ))}
    </div>
  ),
  Button: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

it("dispatches only the chosen station command and keeps the additional actions collapsed", async () => {
  const actions = ["reset", "stop", "status"].map((name) => ({
    name,
    description: name,
  }));
  const layout = laboratoryActionLayout({
    device_id: "station",
    device_type: "prcxi.sc9300",
    description: "Pipetting station",
    online: true,
    actions,
    last_status: null,
  });
  const world: ComponentProps<typeof LaboratoryDeviceActions>["world"] = {
    available: true,
    command: { isPending: false },
    dispatchAction: vi.fn(async () => true),
    feedback: { status: "idle" },
    selectedActionName: "reset",
    selectAction: vi.fn(),
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (item) => (item.getAttribute("aria-label") ?? item.textContent) === label,
    );
  const render = (online: boolean) =>
    act(() =>
      root.render(
        <LaboratoryDeviceActions
          layout={layout}
          online={online}
          world={world}
        />,
      ),
    );
  try {
    await render(true);
    expect(button("readStatus")).toBeDefined();
    expect(button("readPosition")).toBeUndefined();
    expect(container.querySelector("[data-options]")).toBeNull();
    await act(() => button("stop")!.click());
    expect(world.dispatchAction).toHaveBeenCalledExactlyOnceWith(
      actions[1],
      {},
    );

    await act(() => button("moreActions")!.click());
    expect(
      container.querySelector("[data-options]")?.getAttribute("data-options"),
    ).toBe("reset");
    await render(false);
    expect(button("stop")?.disabled).toBe(true);
  } finally {
    await act(() => root.unmount());
  }
});

it("shows one required parameter label and uses short names in the action picker", async () => {
  const layout = laboratoryActionLayout({
    device_id: "station",
    device_type: "prcxi.sc9300",
    description: "Pipetting station",
    online: true,
    last_status: null,
    actions: [
      {
        name: "position",
        description: "Read the carriage coordinate in millimetres.",
        params_schema: {
          type: "object",
          properties: { axis: { type: "string", enum: ["left", "right"] } },
          required: ["axis"],
        },
      },
      { name: "check_limit", description: "Read the hardware limit switches." },
    ],
  });
  const world: ComponentProps<typeof LaboratoryDeviceActions>["world"] = {
    available: true,
    command: { isPending: false },
    dispatchAction: vi.fn(async () => true),
    feedback: { status: "idle" },
    selectedActionName: "position",
    selectAction: vi.fn(),
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <LaboratoryDeviceActions layout={layout} online world={world} />,
      ),
    );
    const labels = () =>
      [...container.querySelectorAll("span")].map((span) => span.textContent);
    expect(labels().filter((label) => label?.startsWith("axis"))).toEqual([
      "axis *",
    ]);
    const more = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "moreActions",
    );
    await act(() => more!.click());
    expect(
      container.querySelector('[data-options="check_limit"]')?.textContent,
    ).toBe("selectActioncheck_limit");
  } finally {
    await act(() => root.unmount());
  }
});
