import React from "react";
import { vi } from "vitest";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("react-native", async () => {
  const ReactModule = await import("react");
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
      ReactModule.createElement(
        tag,
        {
          "aria-label": accessibilityLabel,
          role: accessibilityRole,
          "data-testid": testID,
        },
        children,
      );
  return {
    BackHandler: {
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    Linking: { canOpenURL: vi.fn().mockResolvedValue(true), openURL: vi.fn() },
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
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    TextInput: ({
      value,
      onChangeText,
      accessibilityLabel,
      editable,
      multiline,
      onSubmitEditing,
    }: {
      value: string;
      onChangeText: (value: string) => void;
      accessibilityLabel: string;
      editable?: boolean;
      multiline?: boolean;
      onSubmitEditing?: () => void;
    }) =>
      ReactModule.createElement(multiline ? "textarea" : "input", {
        value,
        disabled: editable === false,
        "aria-label": accessibilityLabel,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
          onChangeText(event.target.value),
        onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") onSubmitEditing?.();
        },
      }),
  };
});
vi.mock("@liyanlabs/plugin-ui", async () => {
  const ReactModule = await import("react");
  return {
    WebView: (await import("react-native-webview")).WebView,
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
    }) =>
      ReactModule.createElement(
        "button",
        {
          onClick: onPress,
          "data-testid": testID,
          "aria-pressed": accessibilityState?.selected,
        },
        children,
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
      ReactModule.createElement(multiline ? "textarea" : "input", {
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
    }) =>
      ReactModule.createElement(
        "div",
        { role: "tablist" },
        segments.map((segment) =>
          ReactModule.createElement(
            "button",
            {
              key: segment.value,
              role: "tab",
              "aria-selected": segment.value === value,
              onClick: () => onChange(segment.value),
            },
            segment.label,
          ),
        ),
      ),
    useTranslation: () => ({
      t: (key: string, options?: { defaultValue?: string }) =>
        key === "app.devicesPanel.labServer.errors.plugin_client_unavailable" &&
        options?.defaultValue
          ? options.defaultValue
          : key,
      i18n: { resolvedLanguage: "en" },
    }),
    useReducedMotion: () => true,
    FrostedScene: ({
      scene,
      children,
    }: {
      scene: React.ReactNode;
      children: React.ReactNode;
    }) => [scene, children],
    FrostedSceneSurface: ({
      children,
      testID,
    }: {
      children: React.ReactNode;
      testID?: string;
    }) => ReactModule.createElement("div", { "data-testid": testID }, children),
    CapsuleContentViewport: ({ children }: { children: React.ReactNode }) =>
      children,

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
    }) =>
      ReactModule.createElement(
        "button",
        {
          onClick: onPress,
          disabled: disabled || loading,
          "aria-label": accessibilityLabel,
          "data-testid": testID,
        },
        children,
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
    }) =>
      ReactModule.createElement(
        "select",
        {
          value,
          disabled,
          "aria-label": label,
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
            onChange(event.target.value),
        },
        [
          ReactModule.createElement("option", { key: "empty", value: "" }, ""),
          ...options.map((option) =>
            ReactModule.createElement(
              "option",
              { key: option.value, value: option.value },
              option.label,
            ),
          ),
        ],
      ),
  };
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      key === "app.devicesPanel.labServer.errors.plugin_client_unavailable" &&
      options?.defaultValue
        ? options.defaultValue
        : key,
    i18n: { resolvedLanguage: "en" },
  }),
}));
vi.mock("react-native-reanimated", () => ({ useReducedMotion: () => true }));
