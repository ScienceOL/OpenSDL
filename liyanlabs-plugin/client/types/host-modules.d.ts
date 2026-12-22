declare module "*.png" {
  const src: string;
  export default src;
}
declare module "*.jpg" {
  const src: string;
  export default src;
}
declare module "*.jpeg" {
  const src: string;
  export default src;
}
declare module "*.webp" {
  const src: string;
  export default src;
}
declare module "*.svg" {
  const src: string;
  export default src;
}
declare module "*.glb" {
  const src: string;
  export default src;
}
declare module "*.exr" {
  const src: string;
  export default src;
}
declare module "*.css" {
  const styles: Record<string, string>;
  export default styles;
}

declare module "react-native-reanimated" {
  export function useReducedMotion(): boolean;
}

declare module "react-native-webview" {
  import type { Component } from "react";

  export interface WebViewNavigation {
    readonly url: string;
    readonly title?: string;
    readonly loading?: boolean;
    readonly canGoBack?: boolean;
    readonly canGoForward?: boolean;
    readonly lockIdentifier: number;
    readonly mainDocumentURL?: string;
    readonly navigationType?: string;
  }

  export interface WebViewMessageEvent {
    readonly nativeEvent: { readonly data: string; readonly url?: string };
  }

  export interface WebViewErrorEvent {
    readonly nativeEvent: {
      readonly description?: string;
      readonly code?: number;
      readonly url?: string;
    };
  }

  export interface ShouldStartLoadRequest {
    readonly url: string;
    readonly lockIdentifier: number;
    readonly isTopFrame?: boolean;
    readonly navigationType?: string;
  }

  export type OnShouldStartLoadWithRequest = (
    event: ShouldStartLoadRequest,
  ) => boolean;

  export interface WebViewProps {
    readonly source?: {
      readonly html?: string;
      readonly uri?: string;
      readonly baseUrl?: string;
    };
    readonly originWhitelist?: readonly string[];
    readonly onMessage?: (event: WebViewMessageEvent) => void;
    readonly onLoadStart?: (event: {
      readonly nativeEvent: { readonly url?: string };
    }) => void;
    readonly onLoadEnd?: (event: {
      readonly nativeEvent: { readonly url?: string };
    }) => void;
    readonly onError?: (event: WebViewErrorEvent) => void;
    readonly onHttpError?: (event: WebViewErrorEvent) => void;
    readonly onRenderProcessGone?: () => void;
    readonly onContentProcessDidTerminate?: () => void;
    readonly onNavigationStateChange?: (navigation: WebViewNavigation) => void;
    readonly onShouldStartLoadWithRequest?: OnShouldStartLoadWithRequest;
    readonly javaScriptEnabled?: boolean;
    readonly domStorageEnabled?: boolean;
    readonly allowsInlineMediaPlayback?: boolean;
    readonly mediaPlaybackRequiresUserAction?: boolean;
    readonly allowFileAccess?: boolean;
    readonly allowUniversalAccessFromFileURLs?: boolean;
    readonly mixedContentMode?: string;
    readonly scrollEnabled?: boolean;
    readonly bounces?: boolean;
    readonly overScrollMode?: string;
    readonly setSupportMultipleWindows?: boolean;
    readonly injectedJavaScript?: string;
    readonly style?: unknown;
    readonly containerStyle?: unknown;
    readonly testID?: string;
    readonly [key: string]: unknown;
  }

  export interface WebViewHandle {
    postMessage(data: string): void;
    injectJavaScript(script: string): void;
    reload?(): void;
  }

  export class WebView extends Component<WebViewProps> implements WebViewHandle {
    postMessage(data: string): void;
    injectJavaScript(script: string): void;
    reload(): void;
  }
  export default WebView;
}

declare module "react-native-webview/src/WebViewShared" {
  import type {
    OnShouldStartLoadWithRequest,
    ShouldStartLoadRequest,
  } from "react-native-webview";

  export interface ShouldStartLoadRequestEvent {
    readonly nativeEvent: ShouldStartLoadRequest;
  }

  export function createOnShouldStartLoadWithRequest(
    loadRequest: (
      shouldStart: boolean,
      url: string,
      lockIdentifier: number,
    ) => void,
    originWhitelist: readonly string[],
    onShouldStartLoadWithRequest?: OnShouldStartLoadWithRequest,
  ): (event: ShouldStartLoadRequestEvent) => void;
}

declare module "react-native" {
  import type {
    Component,
    ComponentType,
    ReactNode,
  } from "react";

  export type AppStateStatus =
    | "active"
    | "background"
    | "inactive"
    | "unknown"
    | "extension";

  export type StyleProp<Style> =
    | Style
    | readonly StyleProp<Style>[]
    | false
    | null
    | undefined;

  export type ViewStyle = Record<string, unknown>;
  export type TextStyle = Record<string, unknown>;
  export type ImageStyle = Record<string, unknown>;

  export interface LayoutRectangle {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }

  export interface LayoutChangeEvent {
    readonly nativeEvent: {
      readonly layout: LayoutRectangle;
    };
  }

  export interface NativeTouchPoint {
    readonly identifier: string;
    readonly pageX: number;
    readonly pageY: number;
    readonly locationX?: number;
    readonly locationY?: number;
    readonly timestamp?: number;
  }

  export interface GestureResponderEvent {
    readonly nativeEvent: {
      readonly identifier: string;
      readonly pageX: number;
      readonly pageY: number;
      readonly locationX?: number;
      readonly locationY?: number;
      readonly timestamp?: number;
      readonly touches: readonly NativeTouchPoint[];
      readonly changedTouches: readonly NativeTouchPoint[];
    };
    stopPropagation?(): void;
    preventDefault?(): void;
  }

  export interface NativeScrollEvent {
    readonly contentOffset: { readonly x: number; readonly y: number };
    readonly contentSize: { readonly width: number; readonly height: number };
    readonly layoutMeasurement: { readonly width: number; readonly height: number };
  }

  export interface NativeSyntheticEvent<Payload> {
    readonly nativeEvent: Payload;
  }

  export interface NativeEventSubscription {
    remove(): void;
  }

  export interface NativeHostProps {
    readonly children?: ReactNode;
    readonly style?: StyleProp<ViewStyle | TextStyle | ImageStyle>;
    readonly testID?: string;
    readonly accessibilityLabel?: string;
    readonly accessibilityRole?: string;
    readonly accessibilityHint?: string;
    readonly accessibilityState?: {
      readonly disabled?: boolean;
      readonly selected?: boolean;
      readonly checked?: boolean | "mixed";
      readonly busy?: boolean;
      readonly expanded?: boolean;
    };
    readonly accessible?: boolean;
    readonly onLayout?: (event: LayoutChangeEvent) => void;
    readonly onTouchStart?: (event: GestureResponderEvent) => void;
    readonly onTouchMove?: (event: GestureResponderEvent) => void;
    readonly onTouchEnd?: (event: GestureResponderEvent) => void;
    readonly onTouchCancel?: (event: GestureResponderEvent) => void;
    readonly numberOfLines?: number;
    readonly ellipsizeMode?: string;
    readonly selectable?: boolean;
    readonly pointerEvents?: "box-none" | "none" | "box-only" | "auto";
    readonly [key: string]: unknown;
  }

  export class View extends Component<NativeHostProps> {
    measure(
      callback: (
        originX: number,
        originY: number,
        width: number,
        height: number,
        pageX: number,
        pageY: number,
      ) => void,
    ): void;
    measureInWindow(
      callback: (
        originX: number,
        originY: number,
        width: number,
        height: number,
      ) => void,
    ): void;
  }
  export const Text: ComponentType<NativeHostProps>;
  export const Modal: ComponentType<NativeHostProps>;
  export const ActivityIndicator: ComponentType<NativeHostProps>;
  export const KeyboardAvoidingView: ComponentType<NativeHostProps>;

  export interface ScrollViewHandle {
    scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
    scrollToEnd?(options?: { animated?: boolean }): void;
  }

  export interface ScrollViewProps extends NativeHostProps {
    readonly horizontal?: boolean;
    readonly showsHorizontalScrollIndicator?: boolean;
    readonly showsVerticalScrollIndicator?: boolean;
    readonly contentContainerStyle?: StyleProp<ViewStyle>;
    readonly keyboardShouldPersistTaps?: "always" | "never" | "handled";
    readonly scrollEnabled?: boolean;
    readonly nestedScrollEnabled?: boolean;
    readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    readonly scrollEventThrottle?: number;
  }

  export class ScrollView
    extends Component<ScrollViewProps>
    implements ScrollViewHandle
  {
    scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
    scrollToEnd(options?: { animated?: boolean }): void;
  }

  export interface FlatListProps<Item> extends NativeHostProps {
    readonly data: readonly Item[] | null | undefined;
    readonly renderItem: (info: {
      readonly item: Item;
      readonly index: number;
    }) => ReactNode;
    readonly keyExtractor?: (item: Item, index: number) => string;
    readonly contentContainerStyle?: StyleProp<ViewStyle>;
    readonly keyboardShouldPersistTaps?: "always" | "never" | "handled";
    readonly ListHeaderComponent?: ReactNode | ComponentType;
    readonly ListEmptyComponent?: ReactNode | ComponentType;
    readonly ListFooterComponent?: ReactNode | ComponentType;
    readonly ItemSeparatorComponent?: ComponentType;
    readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    readonly scrollEventThrottle?: number;
    readonly onScrollBeginDrag?: (
      event: NativeSyntheticEvent<NativeScrollEvent>,
    ) => void;
    readonly onEndReached?: () => void;
  }

  export function FlatList<Item>(props: FlatListProps<Item>): ReactNode;

  export interface ImageProps extends NativeHostProps {
    readonly source: { readonly uri?: string } | number | string;
    readonly resizeMode?: "cover" | "contain" | "stretch" | "repeat" | "center";
    readonly onError?: () => void;
    readonly onLoad?: () => void;
  }

  export const Image: ComponentType<ImageProps>;

  export interface PressableStateCallbackType {
    readonly pressed: boolean;
  }

  export interface PressableProps extends Omit<NativeHostProps, "style" | "children"> {
    readonly children?:
      | ReactNode
      | ((state: PressableStateCallbackType) => ReactNode);
    readonly style?:
      | StyleProp<ViewStyle>
      | ((state: PressableStateCallbackType) => StyleProp<ViewStyle>);
    readonly onPress?: (event: GestureResponderEvent) => void;
    readonly onPressIn?: (event: GestureResponderEvent) => void;
    readonly onPressOut?: (event: GestureResponderEvent) => void;
    readonly onLongPress?: (event: GestureResponderEvent) => void;
    readonly disabled?: boolean;
    readonly hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
  }

  export const Pressable: ComponentType<PressableProps>;
  export const TouchableOpacity: ComponentType<PressableProps>;

  export interface TextInputProps extends NativeHostProps {
    readonly value?: string;
    readonly defaultValue?: string;
    readonly placeholder?: string;
    readonly placeholderTextColor?: string;
    readonly onChangeText?: (text: string) => void;
    readonly onSubmitEditing?: () => void;
    readonly onFocus?: () => void;
    readonly onBlur?: () => void;
    readonly editable?: boolean;
    readonly multiline?: boolean;
    readonly keyboardType?: string;
    readonly autoCapitalize?: "none" | "sentences" | "words" | "characters";
    readonly autoCorrect?: boolean;
    readonly returnKeyType?: string;
    readonly maxLength?: number;
  }

  export const TextInput: ComponentType<TextInputProps>;

  export const StyleSheet: {
    create<Styles extends Record<string, ViewStyle | TextStyle | ImageStyle>>(
      styles: Styles,
    ): Styles;
    flatten(style: unknown): Record<string, unknown>;
    readonly hairlineWidth: number;
    readonly absoluteFill: ViewStyle;
    readonly absoluteFillObject: ViewStyle;
  };

  export const Platform: {
    readonly OS: "ios" | "android" | "web" | "windows" | "macos";
    select<Value>(spec: Record<string, Value>): Value | undefined;
  };

  export interface ScaledSize {
    readonly width: number;
    readonly height: number;
    readonly scale: number;
    readonly fontScale: number;
  }

  export const Dimensions: {
    get(dim: "window" | "screen"): ScaledSize;
  };

  export function useWindowDimensions(): ScaledSize;

  export const AppState: {
    readonly currentState: AppStateStatus;
    addEventListener(
      type: "change",
      listener: (nextState: AppStateStatus) => void,
    ): NativeEventSubscription;
  };

  export const BackHandler: {
    addEventListener(
      eventName: "hardwareBackPress",
      handler: () => boolean | null | undefined,
    ): NativeEventSubscription;
  };

  export const Keyboard: {
    dismiss(): void;
    addListener(
      eventName: string,
      listener: (event: unknown) => void,
    ): NativeEventSubscription;
  };

  export const Linking: {
    canOpenURL(url: string): Promise<boolean>;
    openURL(url: string): Promise<void>;
  };

  export interface PanResponderGestureState {
    readonly dx: number;
    readonly dy: number;
    readonly moveX: number;
    readonly moveY: number;
    readonly x0: number;
    readonly y0: number;
    readonly vx: number;
    readonly vy: number;
    readonly numberActiveTouches: number;
  }

  export interface PanResponderCallbacks {
    readonly onStartShouldSetPanResponder?: (
      event: GestureResponderEvent,
      gestureState: PanResponderGestureState,
    ) => boolean;
    readonly onMoveShouldSetPanResponder?: (
      event: GestureResponderEvent,
      gestureState: PanResponderGestureState,
    ) => boolean;
    readonly onPanResponderGrant?: (
      event: GestureResponderEvent,
      gestureState: PanResponderGestureState,
    ) => void;
    readonly onPanResponderMove?: (
      event: GestureResponderEvent,
      gestureState: PanResponderGestureState,
    ) => void;
    readonly onPanResponderRelease?: (
      event: GestureResponderEvent,
      gestureState: PanResponderGestureState,
    ) => void;
    readonly onPanResponderTerminate?: (
      event: GestureResponderEvent,
      gestureState: PanResponderGestureState,
    ) => void;
    readonly [key: string]: unknown;
  }

  export const PanResponder: {
    create(config: PanResponderCallbacks): {
      readonly panHandlers: Record<string, unknown>;
    };
  };

  export const Animated: {
    readonly View: ComponentType<NativeHostProps>;
    readonly Text: ComponentType<NativeHostProps>;
    readonly Value: new (value: number) => {
      setValue(next: number): void;
    };
  };
}

declare module "@liyanlabs/plugin-ui" {
  import type {
    ButtonHTMLAttributes,
    ComponentType,
    ForwardRefExoticComponent,
    InputHTMLAttributes,
    ReactNode,
    RefAttributes,
    TextareaHTMLAttributes,
  } from "react";
  import type {
    GestureResponderEvent,
    PressableProps,
    StyleProp,
    TextStyle,
    ViewStyle,
  } from "react-native";

  export interface ThemeColors {
    readonly bg: string;
    readonly surface: string;
    readonly surfaceRaised: string;
    readonly text: string;
    readonly textSecondary: string;
    readonly textTertiary: string;
    readonly accent: string;
    readonly separator: string;
    readonly error: string;
    readonly warning: string;
    readonly success: string;
    readonly [token: string]: string;
  }

  export interface ThemeColorsResult {
    readonly colors: ThemeColors;
    readonly isDark: boolean;
  }

  export function getLocale(): string;
  export function useIsDarkMode(): boolean;
  export function useReducedMotion(): boolean;
  export function useThemeColors(): ThemeColorsResult;
  export function openExternalUrl(url: string): Promise<void> | void;
  export function useTranslation(
    namespace?: string | readonly string[],
  ): {
    readonly t: (key: string, options?: Record<string, unknown>) => string;
    readonly i18n: {
      readonly language: string;
      readonly resolvedLanguage?: string;
    };
  };

  export const spacing: {
    readonly xs: number;
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
    readonly xl: number;
    readonly [token: string]: number;
  };

  export const typography: {
    readonly body: TextStyle;
    readonly footnote: TextStyle;
    readonly heading: TextStyle;
    readonly subheading: TextStyle;
    readonly caption: TextStyle;
    readonly title: TextStyle;
    readonly [token: string]: TextStyle;
  };

  export interface HostButtonProps
    extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> {
    readonly onPress?: (event?: GestureResponderEvent) => void;
    readonly loading?: boolean;
    readonly variant?: string;
    readonly size?: string;
    readonly fullWidth?: boolean;
    readonly accessibilityLabel?: string;
    readonly testID?: string;
    readonly style?: StyleProp<ViewStyle> | React.CSSProperties;
    readonly [key: string]: unknown;
  }

  export const Button: ForwardRefExoticComponent<
    HostButtonProps & RefAttributes<HTMLButtonElement>
  >;

  export interface HostStatefulButtonProps extends HostButtonProps {
    readonly state?: "idle" | "loading" | "success" | "error";
    readonly loadingText?: string;
    readonly successText?: string;
    readonly errorText?: string;
  }

  export const StatefulButton: ForwardRefExoticComponent<
    HostStatefulButtonProps & RefAttributes<HTMLButtonElement>
  >;

  export interface HostInputProps
    extends Omit<InputHTMLAttributes<HTMLInputElement>, "style"> {
    readonly label?: string;
    readonly error?: string;
    readonly helperText?: string;
    readonly onChangeText?: (value: string) => void;
    readonly editable?: boolean;
    readonly multiline?: boolean;
    readonly numberOfLines?: number;
    readonly accessibilityLabel?: string;
    readonly testID?: string;
    readonly autoCapitalize?: "none" | "sentences" | "words" | "characters";
    readonly autoCorrect?: boolean;
    readonly style?: StyleProp<ViewStyle | TextStyle> | React.CSSProperties;
    readonly [key: string]: unknown;
  }

  export const Input: ForwardRefExoticComponent<
    HostInputProps & RefAttributes<HTMLInputElement>
  >;

  export const Textarea: ForwardRefExoticComponent<
    TextareaHTMLAttributes<HTMLTextAreaElement> &
      RefAttributes<HTMLTextAreaElement>
  >;

  export interface FieldGroupProps {
    readonly label?: ReactNode;
    readonly htmlFor?: string;
    readonly required?: boolean;
    readonly error?: ReactNode;
    readonly helperText?: ReactNode;
    readonly hint?: ReactNode;
    readonly hintId?: string;
    readonly description?: ReactNode;
    readonly children?: ReactNode;
    readonly className?: string;
  }

  export const FieldGroup: ComponentType<FieldGroupProps>;

  export interface SwitchProps {
    readonly checked?: boolean;
    readonly onCheckedChange?: (checked: boolean) => void;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly className?: string;
    readonly "aria-label"?: string;
  }

  export const Switch: ComponentType<SwitchProps>;

  export interface ToggleProps {
    readonly value?: boolean;
    readonly onValueChange?: (value: boolean) => void;
    readonly disabled?: boolean;
    readonly accessibilityLabel?: string;
    readonly testID?: string;
  }

  export const Toggle: ComponentType<ToggleProps>;

  export const Loader: ComponentType<{
    readonly className?: string;
    readonly size?: string | number;
  }>;

  export interface SelectOption {
    readonly value: string;
    readonly label: string;
    readonly description?: string;
    readonly disabled?: boolean;
  }

  export interface SelectProps {
    readonly value?: string;
    readonly defaultValue?: string;
    readonly onValueChange?: (value: string) => void;
    readonly onChange?: (value: string) => void;
    readonly disabled?: boolean;
    readonly label?: string;
    readonly placeholder?: string;
    readonly options?: readonly SelectOption[];
    readonly children?: ReactNode;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
  }

  export const Select: ComponentType<SelectProps>;

  export const SelectTrigger: ForwardRefExoticComponent<
    ButtonHTMLAttributes<HTMLButtonElement> & {
      readonly size?: "sm" | "default";
    } & RefAttributes<HTMLButtonElement>
  >;

  export const SelectContent: ComponentType<{
    readonly children?: ReactNode;
    readonly className?: string;
    readonly align?: "start" | "center" | "end";
    readonly side?: "top" | "right" | "bottom" | "left";
    readonly sideOffset?: number;
    readonly position?: "item-aligned" | "popper";
  }>;

  export const SelectItem: ComponentType<{
    readonly value: string;
    readonly disabled?: boolean;
    readonly children?: ReactNode;
    readonly className?: string;
  }>;

  export const SelectValue: ComponentType<{
    readonly placeholder?: string;
    readonly className?: string;
  }>;

  export type AccordionProps =
    | {
        readonly type: "single";
        readonly collapsible?: boolean;
        readonly value?: string;
        readonly defaultValue?: string;
        readonly onValueChange?: (value: string) => void;
        readonly children?: ReactNode;
        readonly className?: string;
      }
    | {
        readonly type: "multiple";
        readonly value?: string[];
        readonly defaultValue?: string[];
        readonly onValueChange?: (value: string[]) => void;
        readonly children?: ReactNode;
        readonly className?: string;
      };

  export const Accordion: ComponentType<AccordionProps>;

  export const AccordionItem: ComponentType<{
    readonly value: string;
    readonly children?: ReactNode;
    readonly className?: string;
  }>;

  export const AccordionTrigger: ComponentType<
    ButtonHTMLAttributes<HTMLButtonElement>
  >;

  export const AccordionContent: ComponentType<{
    readonly children?: ReactNode;
    readonly className?: string;
  }>;

  export const Pressable: ComponentType<PressableProps>;

  export const SvgXml: ComponentType<{
    readonly xml: string;
    readonly width?: number | string;
    readonly height?: number | string;
    readonly color?: string;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
  }>;

  export const ProgressBar: ComponentType<{
    readonly progress?: number;
    readonly value?: number;
    readonly tone?: string;
    readonly accessibilityLabel?: string;
    readonly color?: string;
    readonly trackColor?: string;
    readonly height?: number;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
  }>;

  export function SegmentedControl<Value extends string = string>(props: {
    readonly segments: readonly {
      readonly value: Value;
      readonly label: string;
    }[];
    readonly value: Value;
    readonly onChange: (value: Value) => void;
    readonly style?: StyleProp<ViewStyle>;
    readonly testID?: string;
  }): ReactNode;

  export const FrostedScene: ComponentType<{
    readonly scene: ReactNode;
    readonly children?: ReactNode;
    readonly style?: StyleProp<ViewStyle>;
  }>;

  export const FrostedSceneSurface: ComponentType<{
    readonly children?: ReactNode;
    readonly style?: StyleProp<ViewStyle>;
    readonly intensity?: number;
    readonly radius?: number;
    readonly testID?: string;
    readonly [key: string]: unknown;
  }>;

  export const CapsuleContentViewport: ComponentType<{
    readonly children?: ReactNode;
    readonly style?: StyleProp<ViewStyle>;
    readonly [key: string]: unknown;
  }>;

  export { WebView } from "react-native-webview";
  export {
    Image,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
    useWindowDimensions,
  } from "react-native";
}
