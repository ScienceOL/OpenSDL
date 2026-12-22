import { sceneDocument } from "../shared/sceneDocument";
import { useOpenSDL } from "../shared/runtime";
import { readFrameAsset } from "./sceneFrameAsset";
import type { ModelAction } from "@opensdl/instrument-model/contract";
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { WebView } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { Button, useThemeColors } from "@liyanlabs/plugin-ui";
import {
  SIMULATION_SCENE_VERSION,
  type CatalogPointer,
  matchesSelectionSource,
  parseSimulationSceneEvent,
  serializeBoundedSimulationSceneSnapshot,
  type SimulationSceneSnapshot,
} from "../shared/core/simulationSceneBridge";
import type { SimulationEntitySource } from "../shared/core/simulationSelection";

export interface SimulationSceneViewProps extends Omit<
  SimulationSceneSnapshot,
  "type" | "version" | "frameId"
> {
  ownerId: string;
  catalogInput?: React.RefObject<((point: CatalogPointer) => boolean) | null>;
  onCatalogDrop?: (
    id: number,
    position: [number, number, number] | null,
  ) => void;
  onMove?: (
    id: string,
    position: [number, number, number],
    revision: number,
  ) => void;
  onSelect: (id: string, source?: SimulationEntitySource) => void;
  onModelAction: (id: string, command: ModelAction) => void;
}
export function SimulationSceneView(props: SimulationSceneViewProps) {
  return <OwnedSceneView key={props.ownerId} {...props} />;
}
function OwnedSceneView(props: SimulationSceneViewProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <SceneAttempt
      key={attempt}
      {...props}
      retry={() => setAttempt((value) => value + 1)}
    />
  );
}
function SceneAttempt({
  ownerId: _ownerId,
  onSelect,
  onModelAction,
  onMove,
  catalogInput,
  onCatalogDrop,
  retry,
  ...display
}: SimulationSceneViewProps & { retry: () => void }) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const frameId = useId();
  const context = useOpenSDL();
  const [html, setHtml] = useState<string | null>(null);
  const webview = useRef<WebView>(null);
  const active = useRef(true);
  const resourceOwner = useRef<AbortController | null>(null);
  const ready = useRef(false);
  const started = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [failure, setFailure] = useState("sceneUnavailable");
  const latest = useRef(display);
  latest.current = display;
  const {
    room,
    placementRevision,
    liveTwins,
    selectedSource,
    entities,
    selectedId,
    available,
    language,
    dark,
    reducedMotion,
    view,
    viewRevision,
    showGrid,
  } = display;
  const snapshot = useMemo(
    () =>
      serializeBoundedSimulationSceneSnapshot({
        version: SIMULATION_SCENE_VERSION,
        type: "snapshot",
        frameId,
        entities,
        selectedId,
        ...(selectedSource !== undefined ? { selectedSource } : {}),
        available,
        language,
        dark,
        reducedMotion,
        view,
        viewRevision,
        showGrid,
        ...(liveTwins && liveTwins.length > 0 ? { liveTwins } : {}),
        ...(room !== undefined ? { room } : {}),
        ...(placementRevision !== undefined ? { placementRevision } : {}),
      }),
    [
      frameId,
      entities,
      selectedId,
      selectedSource,
      available,
      language,
      dark,
      reducedMotion,
      view,
      viewRevision,
      showGrid,
      liveTwins,
      room,
      placementRevision,
    ],
  );
  const fail = useCallback((key: string) => {
    if (!active.current) return;
    ready.current = false;
    active.current = false;
    resourceOwner.current?.abort();
    setFailure(key);
    setStatus("failed");
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      context.files.read("client/dist/scene.js", { signal: controller.signal }),
      context.files.read("client/dist/style.css", {
        signal: controller.signal,
      }),
    ])
      .then(([script, css]) => {
        if (controller.signal.aborted) return;
        setHtml(
          sceneDocument(
            new TextDecoder().decode(script.bytes),
            new TextDecoder().decode(css.bytes),
            frameId,
          ),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) fail("sceneUnavailable");
      });
    return () => controller.abort();
  }, [context, frameId, fail]);

  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    resourceOwner.current = controller;
    return () => {
      controller.abort();
      active.current = false;
      ready.current = false;
    };
  }, []);
  useEffect(() => {
    if (status !== "loading") return;
    const timer = setTimeout(() => fail("sceneTimeout"), 15000);
    return () => clearTimeout(timer);
  }, [status, fail]);
  useEffect(() => {
    if (!snapshot) fail("sceneInvalid");
  }, [snapshot, fail]);
  useEffect(() => {
    if (status === "ready" && active.current && ready.current && snapshot)
      webview.current?.postMessage(snapshot);
  }, [snapshot, status]);
  useEffect(() => {
    if (!catalogInput) return;
    catalogInput.current = (point) => {
      if (!active.current || !ready.current || !webview.current) return false;
      webview.current.postMessage(
        JSON.stringify({
          version: SIMULATION_SCENE_VERSION,
          frameId,
          type: "catalog-pointer",
          ...point,
        }),
      );
      return true;
    };
    return () => {
      catalogInput.current = null;
    };
  }, [catalogInput, frameId]);
  return (
    <View style={[styles.frame, { backgroundColor: c.surface }]}>
      {status !== "failed" && html && (
        <WebView
          ref={webview}
          source={{ html, baseUrl: "about:blank" }}
          style={styles.webview}
          // Delegate every URL to our strict predicate. RN WebView otherwise opens excluded origins through OS Linking.
          originWhitelist={["*"]}
          javaScriptEnabled
          domStorageEnabled={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          cacheEnabled={false}
          incognito
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never"
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows
          onShouldStartLoadWithRequest={(request) =>
            request.url === "about:blank"
          }
          onOpenWindow={() => {
            /* All secondary navigation is deliberately ignored. */
          }}
          onNavigationStateChange={(navigation) => {
            if (navigation.url !== "about:blank") fail("sceneUnavailable");
          }}
          onLoadStart={() => {
            if (!active.current) return;
            if (started.current || ready.current) {
              active.current = false;
              ready.current = false;
              retry();
              return;
            }
            started.current = true;
            ready.current = false;
          }}
          onError={() => fail("sceneUnavailable")}
          onHttpError={() => fail("sceneUnavailable")}
          onContentProcessDidTerminate={() => fail("sceneUnavailable")}
          onRenderProcessGone={() => fail("sceneUnavailable")}
          onMessage={(event) => {
            if (
              !active.current ||
              (event.nativeEvent.url && event.nativeEvent.url !== "about:blank")
            )
              return;
            let resource;
            try {
              resource = JSON.parse(event.nativeEvent.data);
            } catch {
              return;
            }
            if (Number.isSafeInteger(resource?.id)) {
              const signal = resourceOwner.current?.signal;
              const reply = readFrameAsset(context, resource, signal);
              if (reply) {
                const post = (result: object) => {
                  if (active.current)
                    webview.current?.postMessage(
                      JSON.stringify({
                        type: "asset-result",
                        id: resource.id,
                        ...result,
                      }),
                    );
                };
                void reply.then(post, () =>
                  post({ error: "Asset unavailable" }),
                );
                return;
              }
            }
            const message = parseSimulationSceneEvent(event.nativeEvent.data);
            if (!message || message.frameId !== frameId) return;
            if (message.type === "ready") {
              ready.current = true;
              setStatus("ready");
            } else if (message.type === "error")
              fail(
                message.code === "context-lost"
                  ? "sceneLost"
                  : message.code === "invalid-snapshot"
                    ? "sceneInvalid"
                    : "sceneUnavailable",
              );
            else if (message.type === "catalog-drop") {
              if (ready.current)
                onCatalogDrop?.(message.drag, message.position);
            } else if (ready.current) {
              const hasSimulationEntity = latest.current.entities.some(
                (entity) => entity.id === message.deviceId,
              );
              const hasLiveTwin =
                latest.current.liveTwins?.some(
                  (twin) => twin.id === message.deviceId,
                ) ?? false;
              if (message.type === "select") {
                if (
                  matchesSelectionSource(
                    message.source,
                    hasSimulationEntity,
                    hasLiveTwin,
                  )
                ) {
                  if (message.source) {
                    onSelect(message.deviceId, message.source);
                  } else {
                    onSelect(message.deviceId);
                  }
                }
              } else if (hasSimulationEntity) {
                if (message.type === "move") {
                  if (latest.current.placementRevision === message.revision)
                    onMove?.(
                      message.deviceId,
                      message.position,
                      message.revision,
                    );
                } else if (
                  latest.current.available &&
                  latest.current.selectedId === message.deviceId &&
                  latest.current.selectedSource !== "live-twin"
                )
                  onModelAction(message.deviceId, message.command);
              }
            }
          }}
        />
      )}
      {status === "loading" && (
        <View style={styles.notice}>
          <ActivityIndicator color={c.accent} />
          <Text style={{ color: c.textSecondary }}>{t("common.loading")}</Text>
        </View>
      )}
      {status === "failed" && (
        <View style={styles.notice}>
          <Text accessibilityRole="alert" style={{ color: c.textSecondary }}>
            {t(`capsule.simulation.${failure}`)}
          </Text>
          <Button onPress={retry} variant="secondary" size="sm">
            {t("common.retry")}
          </Button>
        </View>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  frame: { flex: 1, overflow: "hidden" },
  webview: { flex: 1, backgroundColor: "transparent" },
  notice: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    gap: 12,
  },
});
