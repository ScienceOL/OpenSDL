import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { SimulationScene } from "../simulation/SimulationScene";
import { TouchPlacement } from "../simulation/touchPlacement";
import {
  SIMULATION_SCENE_VERSION,
  matchesSelectionSource,
  parseSimulationSceneSnapshot,
  validCatalogPointer,
  type SimulationSceneSnapshot,
  type SimulationSceneEvent,
  type SimulationSceneError,
} from "../../shared/core/simulationSceneBridge";

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}
const postToHost = (message: string) =>
  window.ReactNativeWebView?.postMessage(message);

/** Display only: no account bootstrap, device queries or command dispatch. */
export function SimulationSceneFrame({
  frameId,
  postMessage = postToHost,
}: {
  frameId: string;
  postMessage?: (message: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [snapshot, setSnapshot] = useState<SimulationSceneSnapshot | null>(
    null,
  );
  const [invalid, setInvalid] = useState(false);
  const activeTouch = useRef<TouchPlacement | null>(null);
  const [placement, setPlacement] = useState<TouchPlacement | null>(null);
  const send = useCallback(
    (event: SimulationSceneEvent) => postMessage(JSON.stringify(event)),
    [postMessage],
  );
  const report = useCallback(
    (code: SimulationSceneError) =>
      send({ version: SIMULATION_SCENE_VERSION, type: "error", frameId, code }),
    [frameId, send],
  );
  useEffect(() => {
    setSnapshot(null);
    setInvalid(false);
    activeTouch.current = null;
    setPlacement(null);
    const receive = (event: MessageEvent) => {
      if (
        (event.origin && event.origin !== window.location.origin) ||
        (event.source && event.source !== window)
      )
        return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        /* Snapshot validation handles malformed frames. */
      }
      if (message?.type === "asset-result") return;
      if (message?.type === "catalog-pointer") {
        if (!validCatalogPointer(message) || message.frameId !== frameId)
          return;
        if (message.phase === "start") {
          const touch = new TouchPlacement(message, (position) => {
            if (activeTouch.current !== touch) return;
            activeTouch.current = null;
            setPlacement(null);
            send({
              version: SIMULATION_SCENE_VERSION,
              frameId,
              type: "catalog-drop",
              drag: message.drag,
              position,
            });
          });
          activeTouch.current = touch;
          setPlacement(touch);
        } else if (
          message.phase === "cancel" &&
          activeTouch.current?.point.drag === message.drag
        ) {
          activeTouch.current.finish(null);
        } else activeTouch.current?.update(message);
        return;
      }
      const next = parseSimulationSceneSnapshot(event.data);
      if (!next) {
        setSnapshot(null);
        setInvalid(true);
        report("invalid-snapshot");
        return;
      }
      if (next.frameId !== frameId) return;
      setInvalid(false);
      setSnapshot((previous) => {
        const room = previous?.room;
        if (
          room &&
          next.room &&
          room.ref === next.room.ref &&
          room.digest === next.room.digest &&
          room.url === next.room.url
        )
          return { ...next, room };
        return next;
      });
    };
    window.addEventListener("message", receive);
    // Android WebView delivers host postMessage on document; iOS uses window.
    document.addEventListener("message", receive as EventListener);
    send({ version: SIMULATION_SCENE_VERSION, type: "ready", frameId });
    return () => {
      window.removeEventListener("message", receive);
      document.removeEventListener("message", receive as EventListener);
    };
  }, [frameId, report, send]);
  useEffect(() => {
    if (snapshot?.language) void i18n.changeLanguage(snapshot.language);
  }, [i18n, snapshot?.language]);
  useLayoutEffect(() => {
    // This dedicated document follows the host, including error overlays after an invalid frame.
    if (snapshot)
      document.documentElement.classList.toggle("dark", snapshot.dark);
  }, [snapshot]);
  return (
    <main className="osdl:fixed osdl:inset-0 osdl:bg-background osdl:text-foreground">
      {snapshot ? (
        <SimulationScene
          key={frameId}
          room={snapshot.room}
          catalogGesture={placement}
          placement={
            snapshot.placementRevision !== undefined
              ? {
                  revision: snapshot.placementRevision,
                  onMove: (deviceId, position, revision) =>
                    send({
                      version: SIMULATION_SCENE_VERSION,
                      frameId,
                      type: "move",
                      deviceId,
                      position,
                      revision,
                    }),
                }
              : undefined
          }
          entities={snapshot.entities}
          liveTwins={snapshot.liveTwins}
          selectedId={snapshot.selectedId}
          selectedSource={snapshot.selectedSource ?? null}
          onSelect={(deviceId, source) => {
            const matchesEntity = snapshot.entities.some(
              (entity) => entity.id === deviceId,
            );
            const matchesTwin =
              snapshot.liveTwins?.some((twin) => twin.id === deviceId) ?? false;
            if (matchesSelectionSource(source, matchesEntity, matchesTwin))
              send({
                version: SIMULATION_SCENE_VERSION,
                type: "select",
                frameId,
                deviceId,
                ...(source ? { source } : {}),
              });
          }}
          onModelAction={(deviceId, command) => {
            if (
              snapshot.available &&
              snapshot.selectedId === deviceId &&
              snapshot.selectedSource !== "live-twin" &&
              snapshot.entities.some(
                (entity) =>
                  entity.id === deviceId && entity.online && entity.modelState,
              )
            )
              send({
                version: SIMULATION_SCENE_VERSION,
                type: "model-action",
                frameId,
                deviceId,
                command,
              });
          }}
          available={snapshot.available}
          view={snapshot.view}
          viewRevision={snapshot.viewRevision}
          showGrid={snapshot.showGrid}
          dark={snapshot.dark}
          reducedMotion={snapshot.reducedMotion}
          onError={report}
        />
      ) : (
        <p
          role="status"
          className="osdl:p-6 osdl:text-center osdl:text-sm osdl:text-muted-foreground"
        >
          {t(invalid ? "capsule.simulation.sceneInvalid" : "common.loading")}
        </p>
      )}
    </main>
  );
}
