// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../shared/contract";
import { LaboratoryNodeResourcesWidget } from "./LaboratoryDashboardStatus";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      typeof options?.defaultValue === "string"
        ? options.defaultValue
        : (key.split(".").at(-1) ?? key),
    i18n: { resolvedLanguage: "en" },
  }),
}));

function renderWorkers(workers?: readonly OsdlWorkerStatus[]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<LaboratoryNodeResourcesWidget workers={workers} />);
  });
  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("LaboratoryNodeResourcesWidget control plane badge", () => {
  it("renders worker-control-plane-badge only for workers with control_plane true", () => {
    const mounted = renderWorkers([
      {
        id: "alpha-cp",
        available: true,
        os: "ubuntu",
        control_plane: true,
        cpu_percent: 18,
        memory_used_bytes: 4 * 2 ** 30,
        memory_total_bytes: 16 * 2 ** 30,
      },
      {
        id: "edge-false",
        available: true,
        os: "windows",
        control_plane: false,
      },
      {
        id: "edge-unset",
        available: false,
        os: "macos",
      },
    ]);

    try {
      const cpCard = mounted.container.querySelector(
        '[data-worker-card="alpha-cp"]',
      );
      const falseCard = mounted.container.querySelector(
        '[data-worker-card="edge-false"]',
      );
      const unsetCard = mounted.container.querySelector(
        '[data-worker-card="edge-unset"]',
      );

      const cpBadge = cpCard?.querySelector(
        '[data-slot="worker-control-plane-badge"]',
      );
      expect(cpBadge?.textContent).toBe("Control Plane");
      expect(
        falseCard?.querySelector('[data-slot="worker-control-plane-badge"]'),
      ).toBeNull();
      expect(
        unsetCard?.querySelector('[data-slot="worker-control-plane-badge"]'),
      ).toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it("renders unavailable message when no workers are reported", () => {
    const mounted = renderWorkers([]);
    try {
      expect(mounted.container.textContent).toContain(
        "nodeResourcesUnavailable",
      );
    } finally {
      mounted.unmount();
    }
  });
});
