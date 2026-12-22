import React from "react";

interface BaseNativeProps {
  readonly children?: React.ReactNode;
  readonly accessibilityLabel?: string;
  readonly accessibilityRole?: string;
  readonly accessibilityState?: {
    readonly selected?: boolean;
    readonly disabled?: boolean;
    readonly checked?: boolean;
  };
  readonly testID?: string;
  readonly style?: unknown;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
}

function createHostElement(tagName: string) {
  return function NativeElement({
    children,
    accessibilityLabel,
    accessibilityRole,
    testID,
  }: BaseNativeProps) {
    return React.createElement(
      tagName,
      {
        "aria-label": accessibilityLabel,
        role: accessibilityRole,
        "data-testid": testID,
      },
      children,
    );
  };
}

export const View = createHostElement("div");
export const Text = createHostElement("span");
export const ScrollView = createHostElement("div");
export const KeyboardAvoidingView = createHostElement("div");
export const ActivityIndicator = createHostElement("div");
export const Modal = createHostElement("div");

export function Image({
  source,
  accessibilityLabel,
  testID,
}: BaseNativeProps & {
  readonly source?: { readonly uri?: string } | number;
}) {
  const src =
    typeof source === "object" && source !== null ? source.uri : undefined;
  return React.createElement("img", {
    src,
    alt: accessibilityLabel ?? "",
    "aria-label": accessibilityLabel,
    "data-testid": testID,
  });
}

export function Pressable({
  children,
  onPress,
  disabled,
  accessibilityLabel,
  accessibilityState,
  testID,
}: BaseNativeProps) {
  return React.createElement(
    "button",
    {
      type: "button",
      onClick: onPress,
      disabled: disabled || accessibilityState?.disabled,
      "aria-label": accessibilityLabel,
      "aria-pressed": accessibilityState?.selected,
      "data-testid": testID,
    },
    children,
  );
}

export const TouchableOpacity = Pressable;

export function TextInput({
  value,
  onChangeText,
  accessibilityLabel,
  placeholder,
  editable,
  multiline,
  onSubmitEditing,
  testID,
}: {
  readonly value?: string;
  readonly onChangeText?: (nextValue: string) => void;
  readonly accessibilityLabel?: string;
  readonly placeholder?: string;
  readonly editable?: boolean;
  readonly multiline?: boolean;
  readonly onSubmitEditing?: () => void;
  readonly testID?: string;
}) {
  return React.createElement(multiline ? "textarea" : "input", {
    value: value ?? "",
    placeholder,
    disabled: editable === false,
    "aria-label": accessibilityLabel,
    "data-testid": testID,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      onChangeText?.(event.target.value),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        onSubmitEditing?.();
      }
    },
  });
}

export const StyleSheet = {
  create<Styles extends Record<string, unknown>>(styles: Styles): Styles {
    return styles;
  },
  flatten(style: unknown): Record<string, unknown> {
    if (Array.isArray(style)) {
      return Object.assign({}, ...style.filter(Boolean));
    }
    return typeof style === "object" && style !== null
      ? (style as Record<string, unknown>)
      : {};
  },
  hairlineWidth: 1,
};

export const Platform = {
  OS: "ios",
  select<Value>(spec: Record<string, Value>): Value | undefined {
    return spec.ios ?? spec.default;
  },
};

export const Dimensions = {
  get() {
    return { width: 820, height: 900, scale: 2, fontScale: 1 };
  },
};

export function useWindowDimensions() {
  return { width: 820, height: 900, scale: 2, fontScale: 1 };
}

export const AppState = {
  currentState: "active",
  addEventListener(_event: string, _listener: (state: string) => void) {
    return { remove() {} };
  },
};

export const BackHandler = {
  addEventListener(_event: string, _listener: () => boolean) {
    return { remove() {} };
  },
};

export const Linking = {
  async canOpenURL(_url: string): Promise<boolean> {
    return true;
  },
  async openURL(_url: string): Promise<void> {},
};

export const Animated = {
  View,
  Text,
  Value: class AnimatedValue {
    current: number;
    constructor(initial: number) {
      this.current = initial;
    }
    setValue(nextValue: number) {
      this.current = nextValue;
    }
  },
};

export const PanResponder = {
  create(config: Record<string, unknown>) {
    return { panHandlers: config };
  },
};
