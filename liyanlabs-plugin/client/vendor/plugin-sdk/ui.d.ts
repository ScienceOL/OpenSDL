import type { ComponentType, ReactNode } from "react";

export type PluginUIComponent = ComponentType<Record<string, unknown>>;

export interface TranslationResult {
  readonly "t": (key: string, options?: Record<string, unknown>) => string;
  readonly i18n?: { readonly language: string };
}

export interface ThemeColors {
  readonly bg: string;
  readonly surface: string;
  readonly surfaceRaised?: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly textTertiary?: string;
  readonly accent: string;
  readonly separator: string;
  readonly error?: string;
  readonly warning?: string;
  readonly success?: string;
  readonly [token: string]: string | undefined;
}

export interface ThemeColorsResult {
  readonly colors: ThemeColors;
  readonly isDark: boolean;
}

export interface PluginUIHostCommon {
  readonly getLocale: () => string;
  readonly useTranslation: (
    namespace?: string | readonly string[],
  ) => TranslationResult;
  readonly Button: PluginUIComponent;
  readonly Input: PluginUIComponent;
  readonly Select: PluginUIComponent;
}

export interface PluginWebUIHost extends PluginUIHostCommon {
  readonly StatefulButton: PluginUIComponent;
  readonly SelectTrigger: PluginUIComponent;
  readonly SelectContent: PluginUIComponent;
  readonly SelectItem: PluginUIComponent;
  readonly SelectValue: PluginUIComponent;
  readonly Textarea: PluginUIComponent;
  readonly FieldGroup: PluginUIComponent;
  readonly Switch: PluginUIComponent;
  readonly Accordion: PluginUIComponent;
  readonly AccordionContent: PluginUIComponent;
  readonly AccordionItem: PluginUIComponent;
  readonly AccordionTrigger: PluginUIComponent;
  readonly useIsDarkMode: () => boolean;
  readonly Loader: PluginUIComponent;
}

export interface PluginNativeUIHost extends PluginUIHostCommon {
  readonly View: PluginUIComponent;
  readonly Text: PluginUIComponent;
  readonly ScrollView: PluginUIComponent;
  readonly TextInput: PluginUIComponent;
  readonly Image: PluginUIComponent;
  readonly StyleSheet: {
    readonly create: <
      Styles extends Record<string, Record<string, unknown>>,
    >(
      styles: Styles,
    ) => Styles;
    readonly flatten?: (style: unknown) => Record<string, unknown>;
  };
  readonly useWindowDimensions: () => {
    readonly width: number;
    readonly height: number;
    readonly scale: number;
    readonly fontScale: number;
  };
  readonly Pressable: PluginUIComponent;
  readonly useThemeColors: () => ThemeColorsResult;
  readonly SvgXml: PluginUIComponent;
  readonly openExternalUrl: (url: string) => Promise<void> | void;
  readonly ProgressBar: PluginUIComponent;
  readonly SegmentedControl: PluginUIComponent;
  readonly WebView: PluginUIComponent;
  readonly useReducedMotion: () => boolean;
  readonly CapsuleContentViewport: ComponentType<{
    readonly children?: ReactNode;
  }>;
  readonly spacing: Record<string, number>;
  readonly Toggle: PluginUIComponent;
  readonly typography: Record<string, unknown>;
  readonly FrostedScene: PluginUIComponent;
  readonly FrostedSceneSurface: PluginUIComponent;
}

export type PluginUIHost = PluginWebUIHost | PluginNativeUIHost;
