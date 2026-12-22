import React, { forwardRef, useImperativeHandle } from "react";
import { Linking } from "react-native";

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

export interface ShouldStartLoadRequestEvent {
  readonly nativeEvent: WebViewNavigation;
}

export type OnShouldStartLoadWithRequest = (
  event: WebViewNavigation,
) => boolean;

export interface WebViewMessageEvent {
  readonly nativeEvent: { readonly data: string };
}

export interface WebViewProps {
  readonly source?: {
    readonly html?: string;
    readonly uri?: string;
    readonly baseUrl?: string;
  };
  readonly originWhitelist?: readonly string[];
  readonly onMessage?: (event: WebViewMessageEvent) => void;
  readonly onLoadEnd?: () => void;
  readonly onError?: (event: unknown) => void;
  readonly onShouldStartLoadWithRequest?: OnShouldStartLoadWithRequest;
  readonly javaScriptEnabled?: boolean;
  readonly domStorageEnabled?: boolean;
  readonly mixedContentMode?: string;
  readonly style?: unknown;
  readonly testID?: string;
}

export interface WebViewHandle {
  postMessage(data: string): void;
  injectJavaScript?(script: string): void;
}

export const WebView = forwardRef<WebViewHandle, WebViewProps>(
  function StubWebView(props, ref) {
    useImperativeHandle(ref, () => ({
      postMessage() {},
      injectJavaScript() {},
    }));
    return React.createElement("div", {
      "data-webview": "true",
      "data-testid": props.testID,
    });
  },
);

function escapeRegExp(pattern: string): string {
  return pattern.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function extractOrigin(url: string): string {
  const match = /^[A-Za-z][A-Za-z0-9+\-.]+:(\/\/)?[^/]*/.exec(url);
  return match === null ? "" : match[0];
}

function originWhitelistToRegex(originWhitelist: string): string {
  return `^${escapeRegExp(originWhitelist).replace(/\\\*/g, ".*")}`;
}

function compileWhitelist(
  originWhitelist: readonly string[],
): readonly string[] {
  return ["about:blank", ...(originWhitelist || [])].map(
    originWhitelistToRegex,
  );
}

function passesWhitelist(
  compiledWhitelist: readonly string[],
  url: string,
): boolean {
  const origin = extractOrigin(url);
  return compiledWhitelist.some((pattern) => new RegExp(pattern).test(origin));
}

export function createOnShouldStartLoadWithRequest(
  loadRequest: (
    shouldStart: boolean,
    url: string,
    lockIdentifier: number,
  ) => void,
  originWhitelist: readonly string[],
  onShouldStartLoadWithRequest?: OnShouldStartLoadWithRequest,
) {
  return ({ nativeEvent }: ShouldStartLoadRequestEvent) => {
    let shouldStart = true;
    const { url, lockIdentifier } = nativeEvent;
    if (!passesWhitelist(compileWhitelist(originWhitelist), url)) {
      void Linking.canOpenURL(url)
        .then((supported) => {
          if (supported) {
            return Linking.openURL(url);
          }
          return undefined;
        })
        .catch(() => {});
      shouldStart = false;
    } else if (onShouldStartLoadWithRequest) {
      shouldStart = onShouldStartLoadWithRequest(nativeEvent);
    }
    loadRequest(shouldStart, url, lockIdentifier);
  };
}
