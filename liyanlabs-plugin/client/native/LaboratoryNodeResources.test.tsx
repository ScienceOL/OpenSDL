// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OsdlWorkerStatus } from "../shared/contract";
import { LaboratoryNodeResources } from "./LaboratoryNodeResources";

let mockIsDark = false;
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      typeof options?.defaultValue === "string"
        ? options.defaultValue
        : (key.split(".").at(-1) ?? key),
    i18n: { resolvedLanguage: "en" },
  }),
}));

vi.mock("react-native", () => ({
  Text: ({
    children,
    testID,
    style,
  }: {
    children?: ReactNode;
    testID?: string;
    style?: Record<string, unknown>;
  }) => (
    <span
      data-testid={testID}
      data-color={typeof style?.color === "string" ? style.color : undefined}
    >
      {children}
    </span>
  ),
  View: ({
    children,
    testID,
    style,
  }: {
    children?: ReactNode;
    testID?: string;
    style?: Record<string, unknown>;
  }) => (
    <div
      data-testid={testID}
      data-border-color={
        typeof style?.borderColor === "string" ? style.borderColor : undefined
      }
    >
      {children}
    </div>
  ),
}));

vi.mock("@liyanlabs/plugin-ui", () => ({
  ProgressBar: ({ value }: { value: number }) => (
    <div data-testid="progress-bar" data-value={String(value)} />
  ),
  useThemeColors: () => ({
    isDark: mockIsDark,
    colors: {
      text: mockIsDark ? "#f8fafc" : "#0f172a",
      textSecondary: mockIsDark ? "#94a3b8" : "#475569",
      separator: mockIsDark ? "#334155" : "#e2e8f0",
      surface: mockIsDark ? "#0f172a" : "#ffffff",
      surfaceRaised: mockIsDark ? "#1e293b" : "#f1f5f9",
      success: "#10b981",
      border: "#cbd5e1",
    },
  }),
}));

afterEach(() => {
  mockIsDark = false;
});

function renderNativeWorkers(
  workers?: readonly OsdlWorkerStatus[],
  wide = false,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<LaboratoryNodeResources workers={workers} wide={wide} />);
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

describe("native LaboratoryNodeResources control plane badge", () => {
  it("renders worker-control-plane-badge iff control_plane is true in light and dark themes", () => {
    const workers: readonly OsdlWorkerStatus[] = [
      {
        id: "alpha-cp",
        available: true,
        os: "ubuntu",
        control_plane: true,
        cpu_percent: 25,
        memory_used_bytes: 4 * 2 ** 30,
        memory_total_bytes: 16 * 2 ** 30,
      },
      {
        id: "worker-plain",
        available: true,
        os: "macos",
        control_plane: false,
      },
      {
        id: "worker-offline",
        available: false,
        os: "windows",
      },
    ];

    mockIsDark = false;
    const lightMounted = renderNativeWorkers(workers, true);
    try {
      const badges = lightMounted.container.querySelectorAll(
        '[data-testid="worker-control-plane-badge"]',
      );
      expect(badges).toHaveLength(1);
      expect(badges[0].textContent).toBe("Control Plane");
      expect(badges[0].getAttribute("data-border-color")).toBe(
        "rgba(2, 132, 199, 0.35)",
      );
    } finally {
      lightMounted.unmount();
    }

    mockIsDark = true;
    const darkMounted = renderNativeWorkers(workers, false);
    try {
      const badges = darkMounted.container.querySelectorAll(
        '[data-testid="worker-control-plane-badge"]',
      );
      expect(badges).toHaveLength(1);
      expect(badges[0].getAttribute("data-border-color")).toBe(
        "rgba(56, 189, 248, 0.38)",
      );
    } finally {
      darkMounted.unmount();
    }
  });

  it("renders unavailable copy when no workers exist", () => {
    const emptyMounted = renderNativeWorkers([], false);
    try {
      expect(emptyMounted.container.textContent).toContain(
        "nodeResourcesUnavailable",
      );
      expect(
        emptyMounted.container.querySelector(
          '[data-testid="worker-control-plane-badge"]',
        ),
      ).toBeNull();
    } finally {
      emptyMounted.unmount();
    }
  });
});
