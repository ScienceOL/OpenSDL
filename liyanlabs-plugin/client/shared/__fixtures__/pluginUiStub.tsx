import React, {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getI18n, useTranslation as useReactI18next } from "react-i18next";
import {
  Image,
  Pressable as NativePressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { WebView } from "react-native-webview";
import { useIsDarkMode } from "./useIsDarkModeStub";

export {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  WebView,
  useIsDarkMode,
  useWindowDimensions,
};
export { useReactI18next as useTranslation };

export function getLocale(): string {
  return getI18n()?.resolvedLanguage ?? "en";
}

export function useReducedMotion(): boolean {
  return true;
}

export function useThemeColors() {
  return {
    isDark: false,
    colors: {
      bg: "#ffffff",
      surface: "#f4f4f5",
      surfaceRaised: "#e4e4e7",
      text: "#18181b",
      textSecondary: "#52525b",
      textTertiary: "#71717a",
      accent: "#2563eb",
      separator: "#e4e4e7",
      error: "#dc2626",
      warning: "#d97706",
      success: "#16a34a",
    },
  };
}

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
};

export const typography = {
  body: {},
  footnote: {},
  heading: {},
  subheading: {},
  caption: {},
};

export function openExternalUrl(_url: string): void {}

export const Pressable = NativePressable;

export const Button = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly onPress?: () => void;
    readonly loading?: boolean;
    readonly variant?: string;
    readonly size?: string;
    readonly accessibilityLabel?: string;
    readonly testID?: string;
  }
>(function StubButton(
  {
    children,
    onClick,
    onPress,
    disabled,
    loading,
    variant: _variant,
    size: _size,
    accessibilityLabel,
    testID,
    type = "button",
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={Boolean(disabled || loading)}
      aria-label={rest["aria-label"] ?? accessibilityLabel}
      data-testid={testID}
      onClick={(event) => {
        onClick?.(event);
        onPress?.();
      }}
      {...rest}
    >
      {children}
    </button>
  );
});

export const StatefulButton = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly state?: "idle" | "loading" | "success" | "error";
    readonly loadingText?: string;
    readonly successText?: string;
    readonly errorText?: string;
    readonly variant?: string;
    readonly size?: string;
  }
>(function StubStatefulButton(
  {
    children,
    state = "idle",
    loadingText,
    successText,
    errorText,
    disabled,
    variant: _variant,
    size: _size,
    type = "button",
    ...rest
  },
  ref,
) {
  const label =
    state === "loading" && loadingText
      ? loadingText
      : state === "success" && successText
        ? successText
        : state === "error" && errorText
          ? errorText
          : children;
  return (
    <button
      ref={ref}
      type={type}
      data-state={state}
      disabled={Boolean(disabled || state === "loading")}
      {...rest}
    >
      {label}
    </button>
  );
});

export const Input = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & {
    readonly label?: string;
    readonly onChangeText?: (nextValue: string) => void;
    readonly editable?: boolean;
    readonly multiline?: boolean;
    readonly testID?: string;
  }
>(function StubInput(
  {
    label,
    onChange,
    onChangeText,
    editable,
    multiline,
    disabled,
    testID,
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || editable === false);
  if (multiline) {
    return (
      <textarea
        value={typeof rest.value === "string" ? rest.value : ""}
        placeholder={rest.placeholder}
        disabled={isDisabled}
        aria-label={rest["aria-label"] ?? label}
        data-testid={testID}
        onChange={(event) => {
          onChangeText?.(event.target.value);
        }}
      />
    );
  }
  return (
    <input
      ref={ref}
      disabled={isDisabled}
      aria-label={rest["aria-label"] ?? label}
      data-testid={testID}
      onChange={(event) => {
        onChange?.(event);
        onChangeText?.(event.target.value);
      }}
      {...rest}
    />
  );
});

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function StubTextarea(props, ref) {
  return <textarea ref={ref} {...props} />;
});

export function FieldGroup({
  label,
  htmlFor,
  required,
  error,
  helperText,
  children,
  className,
}: {
  readonly label?: React.ReactNode;
  readonly htmlFor?: string;
  readonly required?: boolean;
  readonly error?: React.ReactNode;
  readonly helperText?: React.ReactNode;
  readonly children?: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={className}>
      {label !== undefined && (
        <label htmlFor={htmlFor}>
          {label}
          {required ? " *" : null}
        </label>
      )}
      {children}
      {helperText !== undefined && <span>{helperText}</span>}
      {error !== undefined && <span role="alert">{error}</span>}
    </div>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  id,
  "aria-label": ariaLabel,
}: {
  readonly checked?: boolean;
  readonly onCheckedChange?: (nextChecked: boolean) => void;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={Boolean(checked)}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!checked)}
    />
  );
}

export function Toggle({
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
}: {
  readonly value?: boolean;
  readonly onValueChange?: (nextValue: boolean) => void;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(value)}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={() => onValueChange?.(!value)}
    />
  );
}

export function Loader({ className }: { readonly className?: string }) {
  return <span role="status" className={className} />;
}

export function SvgXml({
  xml,
  testID,
}: {
  readonly xml: string;
  readonly testID?: string;
}) {
  return <span data-svg-xml={xml} data-testid={testID} />;
}

export function ProgressBar({
  progress,
  testID,
}: {
  readonly progress?: number;
  readonly testID?: string;
}) {
  return (
    <div
      role="progressbar"
      aria-valuenow={progress}
      data-testid={testID}
    />
  );
}

export function SegmentedControl({
  segments,
  value,
  onChange,
}: {
  readonly segments: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly value: string;
  readonly onChange: (nextValue: string) => void;
}) {
  return (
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
  );
}

export function FrostedScene({
  scene,
  children,
}: {
  readonly scene?: React.ReactNode;
  readonly children?: React.ReactNode;
}) {
  return (
    <>
      {scene}
      {children}
    </>
  );
}

export function FrostedSceneSurface({
  children,
  testID,
}: {
  readonly children?: React.ReactNode;
  readonly testID?: string;
}) {
  return <div data-testid={testID}>{children}</div>;
}

export function CapsuleContentViewport({
  children,
}: {
  readonly children?: React.ReactNode;
}) {
  return <>{children}</>;
}

interface SelectContextState {
  readonly value: string;
  readonly disabled: boolean;
  readonly open: boolean;
  readonly setOpen: (nextOpen: boolean) => void;
  readonly selectValue: (nextValue: string) => void;
  readonly labels: Map<string, string>;
}

const SelectContext = createContext<SelectContextState | null>(null);

function extractTextContent(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextContent).join("");
  }
  if (React.isValidElement(node)) {
    const elementProps = node.props as { readonly children?: React.ReactNode };
    return extractTextContent(elementProps.children);
  }
  return "";
}

function collectSelectItemLabels(
  node: React.ReactNode,
  labels: Map<string, string>,
): void {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement(child)) {
      return;
    }
    const childProps = child.props as {
      readonly value?: unknown;
      readonly children?: React.ReactNode;
    };
    if (child.type === SelectItem && typeof childProps.value === "string") {
      labels.set(childProps.value, extractTextContent(childProps.children));
      return;
    }
    if (childProps.children !== undefined) {
      collectSelectItemLabels(childProps.children, labels);
    }
  });
}

export function Select({
  value = "",
  defaultValue = "",
  onValueChange,
  onChange,
  disabled = false,
  label,
  options,
  children,
}: {
  readonly value?: string;
  readonly defaultValue?: string;
  readonly onValueChange?: (nextValue: string) => void;
  readonly onChange?: (nextValue: string) => void;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
  readonly children?: React.ReactNode;
}) {
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const resolvedValue = value !== undefined ? value : internalValue;
  const labels = useMemo(() => {
    const map = new Map<string, string>();
    collectSelectItemLabels(children, map);
    return map;
  }, [children]);

  if (Array.isArray(options)) {
    return (
      <select
        value={resolvedValue}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => {
          setInternalValue(event.target.value);
          onChange?.(event.target.value);
          onValueChange?.(event.target.value);
        }}
      >
        <option value="" />
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }

  const contextValue: SelectContextState = {
    value: resolvedValue,
    disabled,
    open,
    setOpen,
    selectValue: (nextValue: string) => {
      setInternalValue(nextValue);
      onValueChange?.(nextValue);
      onChange?.(nextValue);
      setOpen(false);
    },
    labels,
  };

  return (
    <SelectContext.Provider value={contextValue}>
      {children}
    </SelectContext.Provider>
  );
}

export const SelectTrigger = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly size?: "sm" | "default";
  }
>(function StubSelectTrigger(
  { children, onClick, onKeyDown, size = "default", ...rest },
  ref,
) {
  const selectContext = useContext(SelectContext);
  const open = selectContext?.open ?? false;
  const disabled = Boolean(rest.disabled || selectContext?.disabled);
  return (
    <button
      ref={ref}
      type="button"
      role="combobox"
      data-slot="select-trigger"
      data-size={size}
      aria-expanded={open}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event);
        if (!disabled) {
          selectContext?.setOpen(!open);
        }
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (disabled) {
          return;
        }
        if (
          event.key === "Enter" ||
          event.key === " " ||
          event.key === "ArrowDown"
        ) {
          event.preventDefault();
          selectContext?.setOpen(true);
        } else if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          selectContext?.setOpen(false);
        }
      }}
      {...rest}
    >
      {children}
    </button>
  );
});

export function SelectValue({
  placeholder,
}: {
  readonly placeholder?: string;
}) {
  const selectContext = useContext(SelectContext);
  const currentValue = selectContext?.value ?? "";
  const displayLabel =
    selectContext?.labels.get(currentValue) ?? currentValue ?? placeholder ?? "";
  return <span>{displayLabel || placeholder || ""}</span>;
}

export function SelectContent({
  children,
  className,
}: {
  readonly children?: React.ReactNode;
  readonly className?: string;
}) {
  const selectContext = useContext(SelectContext);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const open = selectContext?.open ?? false;

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        selectContext?.setOpen(false);
      }
    };
    const node = listboxRef.current;
    node?.addEventListener("keydown", handleKeyDown);
    return () => {
      node?.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, selectContext]);

  if (!open) {
    return null;
  }
  return (
    <div
      ref={listboxRef}
      data-slot="select-content"
      role="listbox"
      tabIndex={-1}
      className={[className, "!border-0 !ring-0"].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}

export function SelectItem({
  value,
  disabled,
  children,
  className,
}: {
  readonly value: string;
  readonly disabled?: boolean;
  readonly children?: React.ReactNode;
  readonly className?: string;
}) {
  const selectContext = useContext(SelectContext);
  const selected = selectContext?.value === value;
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-disabled={disabled}
      data-value={value}
      className={className}
      onClick={() => {
        if (!disabled) {
          selectContext?.selectValue(value);
        }
      }}
    >
      {children}
    </div>
  );
}

interface AccordionContextState {
  readonly openValues: readonly string[];
  readonly toggle: (itemValue: string) => void;
}

const AccordionContext = createContext<AccordionContextState | null>(null);
const AccordionItemContext = createContext<string>("");

export function Accordion({
  type = "single",
  collapsible = false,
  value,
  defaultValue,
  onValueChange,
  children,
  className,
}: {
  readonly type?: "single" | "multiple";
  readonly collapsible?: boolean;
  readonly value?: string | readonly string[];
  readonly defaultValue?: string | readonly string[];
  readonly onValueChange?: ((next: string) => void) &
    ((next: string[]) => void);
  readonly children?: React.ReactNode;
  readonly className?: string;
}) {
  const initialValues = useMemo(() => {
    if (Array.isArray(defaultValue)) {
      return [...defaultValue];
    }
    return typeof defaultValue === "string" && defaultValue.length > 0
      ? [defaultValue]
      : [];
  }, [defaultValue]);

  const [internalValues, setInternalValues] = useState<string[]>(initialValues);
  const openValues: readonly string[] =
    value !== undefined
      ? Array.isArray(value)
        ? value
        : value.length > 0
          ? [value]
          : []
      : internalValues;

  const toggle = (itemValue: string) => {
    if (type === "multiple") {
      const nextValues = openValues.includes(itemValue)
        ? openValues.filter((entry) => entry !== itemValue)
        : [...openValues, itemValue];
      if (value === undefined) {
        setInternalValues(nextValues);
      }
      onValueChange?.(nextValues as unknown as string & string[]);
      return;
    }
    const isOpen = openValues.includes(itemValue);
    const nextValue = isOpen && collapsible ? "" : itemValue;
    if (value === undefined) {
      setInternalValues(nextValue ? [nextValue] : []);
    }
    onValueChange?.(nextValue as unknown as string & string[]);
  };

  return (
    <AccordionContext.Provider value={{ openValues, toggle }}>
      <div data-slot="accordion" className={className}>
        {children}
      </div>
    </AccordionContext.Provider>
  );
}

export function AccordionItem({
  value,
  children,
  className,
}: {
  readonly value: string;
  readonly children?: React.ReactNode;
  readonly className?: string;
}) {
  const accordion = useContext(AccordionContext);
  const isOpen = accordion?.openValues.includes(value) ?? false;
  return (
    <AccordionItemContext.Provider value={value}>
      <div
        data-slot="accordion-item"
        data-state={isOpen ? "open" : "closed"}
        className={className}
      >
        {children}
      </div>
    </AccordionItemContext.Provider>
  );
}

export function AccordionTrigger({
  children,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const accordion = useContext(AccordionContext);
  const itemValue = useContext(AccordionItemContext);
  const isOpen = accordion?.openValues.includes(itemValue) ?? false;
  return (
    <button
      type="button"
      data-slot="accordion-trigger"
      aria-expanded={isOpen}
      data-state={isOpen ? "open" : "closed"}
      className={className}
      onClick={(event) => {
        rest.onClick?.(event);
        accordion?.toggle(itemValue);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export function AccordionContent({
  children,
  className,
}: {
  readonly children?: React.ReactNode;
  readonly className?: string;
}) {
  const accordion = useContext(AccordionContext);
  const itemValue = useContext(AccordionItemContext);
  const isOpen = accordion?.openValues.includes(itemValue) ?? false;
  if (!isOpen) {
    return null;
  }
  return (
    <div
      data-slot="accordion-content"
      data-state="open"
      className={className}
    >
      {children}
    </div>
  );
}
