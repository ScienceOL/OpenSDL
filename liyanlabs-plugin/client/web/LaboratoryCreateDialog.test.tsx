// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PluginFailureError } from "@liyanlabs/plugin-sdk";
import {
  MAX_LABORATORY_DESCRIPTION_LENGTH,
  type SavedLaboratoryConnection,
} from "../shared/contract";
import { studio516Room } from "../shared/core/environmentAsset";
import {
  LaboratoryCreateDialog,
  LaboratoryDeleteDialog,
} from "./LaboratoryCreateDialog";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const simulationProfile: SavedLaboratoryConnection = {
  id: "virt-alpha",
  adopted: false,
  connection: { mode: "local", simulation_only: true },
  name: "Virtual Sandbox",
  description: "Testing room",
  icon: "flask",
  has_physical: false,
};

afterEach(() => {
  document.body.innerHTML = "";
});

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

it("enforces field maxLength, submits simulation_only profile input, and translates create failures with translateRuntimeFailure", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const onCreate = vi.fn().mockRejectedValue(
    new PluginFailureError({
      reason: "device_offline",
      phase: "transport",
      details: null,
    }),
  );

  try {
    await act(async () => {
      root.render(
        <LaboratoryCreateDialog
          open
          onClose={vi.fn()}
          onCreate={onCreate}
        />,
      );
    });

    const nameInput = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="laboratories.form.namePlaceholder"]',
    )!;
    const descriptionInput = document.body.querySelector<HTMLTextAreaElement>(
      'textarea[placeholder="laboratories.form.descriptionPlaceholder"]',
    )!;
    expect(nameInput.maxLength).toBe(128);
    expect(descriptionInput.maxLength).toBe(MAX_LABORATORY_DESCRIPTION_LENGTH);

    await act(async () => {
      setNativeValue(nameInput, "Bench 2");
    });

    const form = nameInput.closest("form")!;
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith({
      name: "Bench 2",
      description: null,
      icon: "flask",
      simulation_only: true,
      room: studio516Room.ref,
    });
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      "app.devicesPanel.labServer.errors.device_offline",
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});

it("translates delete failures with translateRuntimeFailure", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const onConfirm = vi.fn().mockRejectedValue(new Error("raw delete error"));

  try {
    await act(async () => {
      root.render(
        <LaboratoryDeleteDialog
          profile={simulationProfile}
          onClose={vi.fn()}
          onConfirm={onConfirm}
        />,
      );
    });

    const buttons = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>("button"),
    );
    const confirmButton = buttons.find((button) =>
      button.textContent?.includes("laboratories.deleteConfirmAction"),
    )!;
    await act(async () => {
      confirmButton.click();
      await Promise.resolve();
    });

    expect(onConfirm).toHaveBeenCalledWith(simulationProfile);
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      "app.devicesPanel.labServer.errors.plugin_client_unavailable",
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});
