import { useEffect, useRef, useState } from "react";
import { AppState, Text, View, Image } from "react-native";
import { Button, spacing, useThemeColors, WebView } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { callOpenSDLMediaOffer } from "../shared/core/opensdlClient";
import { useOpenSDL } from "../shared/runtime";
import type { OsdlDevice } from "../shared/contract";
import {
  CAMERA_PLAYBACK_BRIDGE_STATS_LIMIT,
  CAMERA_PLAYBACK_STATS_INTERVAL_MS,
  EMPTY_CAMERA_PLAYBACK_METRICS,
  areCameraPlaybackMetricsEqual,
  extractCameraPlaybackMetrics,
  formatCameraPlaybackMetrics,
  parseCameraPlaybackStatsEntries,
  type CameraPlaybackMetrics,
  type CameraPlaybackStatsSample,
} from "../shared/core/cameraPlaybackMetrics";
import {
  nextCameraRotation,
  useCameraView,
} from "../shared/core/cameraViewPreferences";
import { useCameraActions } from "../shared/hooks/useCameraActions";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";

export function LaboratoryCamera({
  sourceId,
  device,
  label,
  online,
  canSnapshot,
  compact = false,
  playback,
  editing = false,
}: {
  sourceId: string;
  device?: OsdlDevice;
  label: string;
  online: boolean;
  canSnapshot: boolean;
  compact?: boolean;
  playback?: { watching: boolean; onWatchChange: (watch: boolean) => void };
  editing?: boolean;
}) {
  const { t } = useTranslation();
  const { colors } = useThemeColors();
  const access = useOpenSDLAccess();
  const [expanded, setExpanded] = useState(true);
  const [controlsOpen, setControlsOpen] = useState(false);
  if (editing && controlsOpen) {
    setControlsOpen(false);
  }
  const controlled = playback !== undefined;
  const open = playback?.watching ?? expanded;
  const setOpen = playback?.onWatchChange ?? setExpanded;
  const showCompactControls = compact && controlsOpen && !editing;
  const showControls = compact ? showCompactControls : open;
  const [active, setActive] = useState(AppState.currentState === "active");
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<CameraPlaybackMetrics>(
    EMPTY_CAMERA_PLAYBACK_METRICS,
  );
  const webview = useRef<WebView>(null);
  const epoch = useRef(0),
    scope = useRef<AbortController | null>(null),
    statsSample = useRef<CameraPlaybackStatsSample | null>(null);
  const context = useOpenSDL();
  const {
    preference,
    channels,
    activeChannel,
    activeSourceId,
    transform,
    update,
    reset,
    isDefault,
  } = useCameraView(sourceId, device);
  const { snapshot, failure, pending, run, clearSnapshot } = useCameraActions(
    sourceId,
    activeSourceId,
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const foreground = state === "active";
      setActive(foreground);
      if (!foreground && !controlled) setExpanded(false);
    });
    return () => subscription.remove();
  }, [controlled]);
  useEffect(() => {
    if (!open || !active || !online || failed) return;
    webview.current?.injectJavaScript(
      `window.applyView&&window.applyView(${JSON.stringify(transform ?? "none")},${JSON.stringify(preference.fit)});true;`,
    );
  }, [open, active, online, failed, transform, preference.fit]);
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    epoch.current += 1;
    statsSample.current = null;
    setFailed(false);
    setLoading(true);
    setMetrics(EMPTY_CAMERA_PLAYBACK_METRICS);
    return () => {
      controller.abort();
      scope.current = null;
      statsSample.current = null;
      epoch.current += 1;
    };
  }, [open, online, active, context.identity, activeSourceId]);
  const resetToFailed = () => {
    statsSample.current = null;
    setMetrics(EMPTY_CAMERA_PLAYBACK_METRICS);
    setFailed(true);
  };
  const negotiate = async (message: string) => {
    const current = epoch.current;
    const markFailed = () => {
      if (current !== epoch.current) return;
      resetToFailed();
    };
    try {
      const offer: unknown = JSON.parse(message);
      if (!offer || typeof offer !== "object")
        throw new Error("Invalid camera message");
      if ("stats" in offer) {
        const statsMap = parseCameraPlaybackStatsEntries(offer.stats);
        if (statsMap === null) return;
        const extracted = extractCameraPlaybackMetrics(
          statsMap,
          statsSample.current,
        );
        statsSample.current = extracted.nextSample;
        setMetrics((previous) =>
          areCameraPlaybackMetricsEqual(previous, extracted.metrics)
            ? previous
            : extracted.metrics,
        );
        return;
      }
      if ("state" in offer) {
        if (offer.state === "playing") {
          setLoading(false);
          webview.current?.injectJavaScript(
            `window.applyView&&window.applyView(${JSON.stringify(transform ?? "none")},${JSON.stringify(preference.fit)});true;`,
          );
        } else {
          markFailed();
        }
        return;
      }
      if (
        !("sdp" in offer) ||
        typeof offer.sdp !== "string" ||
        offer.sdp.length > 65536
      )
        throw new Error("Invalid camera offer");
      if (!scope.current) return;
      const answer = await callOpenSDLMediaOffer(
        context,
        activeSourceId,
        offer.sdp,
        { signal: scope.current.signal },
      );
      if (current === epoch.current)
        webview.current?.injectJavaScript(
          `window.applyAnswer(${JSON.stringify(answer.sdp)});true;`,
        );
    } catch {
      markFailed();
    }
  };
  const formattedMetrics = formatCameraPlaybackMetrics(
    metrics,
    t("app.devicesPanel.cameraPlayback.latencyLabel"),
  );
  return (
    <View
      style={{
        width: "100%",
        maxWidth: 800,
        alignSelf: "center",
        padding: compact ? 0 : spacing.md,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Button
          size="sm"
          variant="secondary"
          fullWidth={!compact}
          onPress={() => setOpen(!open)}
          disabled={!open && (editing || !online)}
          accessibilityHint={label}
        >
          {t(`app.devicesPanel.dashboard.${open ? "stopWatching" : "watch"}`)}
        </Button>
        {compact && !editing && (
          <Button
            size="sm"
            variant={showCompactControls ? "primary" : "secondary"}
            fullWidth={false}
            onPress={() => setControlsOpen((value) => !value)}
            accessibilityLabel={t(
              "app.devicesPanel.cameraControls.panelSettings",
            )}
          >
            {t("app.devicesPanel.cameraControls.panelSettings")}
            {!isDefault ? " •" : ""}
          </Button>
        )}
      </View>
      {showControls && canSnapshot && access.canOperate && (
        <Button
          size={compact ? "sm" : undefined}
          fullWidth={!compact}
          disabled={!online || pending}
          onPress={() => void run("snapshot")}
        >
          {t("app.devices.snapshot", "Snapshot")}
        </Button>
      )}
      {showControls && channels.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {channels.map((channel) => (
            <Button
              key={channel}
              size="sm"
              variant={activeChannel === channel ? "primary" : "secondary"}
              fullWidth={false}
              onPress={() => update({ channel })}
            >
              {t(`app.devicesPanel.cameraControls.channel_${channel}`)}
            </Button>
          ))}
        </View>
      )}
      {showControls && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Button
            size="sm"
            variant={preference.mirrorX ? "primary" : "secondary"}
            fullWidth={false}
            onPress={() => update({ mirrorX: !preference.mirrorX })}
          >
            {t("app.devicesPanel.cameraControls.mirrorHorizontal")}
          </Button>
          <Button
            size="sm"
            variant={preference.flipY ? "primary" : "secondary"}
            fullWidth={false}
            onPress={() => update({ flipY: !preference.flipY })}
          >
            {t("app.devicesPanel.cameraControls.flipVertical")}
          </Button>
          <Button
            size="sm"
            variant={preference.rotation !== 0 ? "primary" : "secondary"}
            fullWidth={false}
            onPress={() =>
              update({ rotation: nextCameraRotation(preference.rotation) })
            }
          >
            {t("app.devicesPanel.cameraControls.rotate")}
            {preference.rotation !== 0 ? ` (${preference.rotation}°)` : ""}
          </Button>
          {!isDefault && (
            <Button
              size="sm"
              variant="secondary"
              fullWidth={false}
              onPress={reset}
            >
              {t("app.devicesPanel.cameraControls.resetView")}
            </Button>
          )}
        </View>
      )}
      {failure ? (
        <Text accessibilityRole="alert" style={{ color: colors.textTertiary }}>
          {failure}
        </Text>
      ) : null}
      {(open || showCompactControls) && snapshot && (
        <View style={{ gap: 6 }}>
          <Image
            source={{ uri: snapshot }}
            resizeMode={preference.fit}
            style={{
              width: "100%",
              aspectRatio: 16 / 9,
              transform: [
                { scaleX: preference.mirrorX ? -1 : 1 },
                { scaleY: preference.flipY ? -1 : 1 },
                { rotate: `${preference.rotation}deg` },
              ],
            }}
            accessibilityLabel={label}
          />
          {compact && (
            <Button
              size="sm"
              variant="secondary"
              fullWidth={false}
              onPress={clearSnapshot}
            >
              {t("app.devicesPanel.cameraControls.closeSnapshot")}
            </Button>
          )}
        </View>
      )}
      {open && (!online || failed) ? (
        <Text style={{ color: colors.textTertiary }}>
          {t(
            "app.devices.cameraUnavailable",
            "Camera unavailable on the selected device",
          )}
        </Text>
      ) : null}
      {open && active && online && !failed && (
        <>
          {loading && (
            <Text style={{ color: colors.textTertiary }}>
              {t("common.loading", "Loading…")}
            </Text>
          )}
          {!loading && formattedMetrics !== null && (
            <Text
              style={{
                color: colors.textTertiary,
                fontSize: 12,
                fontVariant: ["tabular-nums"],
              }}
            >
              {[
                t("app.devicesPanel.cameraPlayback.live"),
                formattedMetrics.fps,
                formattedMetrics.latency,
              ]
                .filter((part): part is string => part !== null)
                .join(" · ")}
            </Text>
          )}
          <WebView
            key={activeSourceId}
            ref={webview}
            source={{ html: PLAYER }}
            style={{
              width: "100%",
              aspectRatio: 16 / 9,
              ...(compact ? { maxHeight: 224 } : {}),
              backgroundColor: "black",
            }}
            originWhitelist={["about:blank"]}
            onShouldStartLoadWithRequest={(request) =>
              request.url === "about:blank"
            }
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            scrollEnabled={false}
            onError={resetToFailed}
            onMessage={(event) => {
              void negotiate(event.nativeEvent.data);
            }}
          />
        </>
      )}
    </View>
  );
}

// Only SDP, playback state, and WebRTC stats cross this bridge. Account
// credentials stay in the native HTTP adapter, and video media travels
// directly between the WebView and SRS.
const PLAYER = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,video{margin:0;width:100%;height:100%;background:#000;overflow:hidden}video{object-fit:contain;transition:transform .2s ease}</style><video autoplay muted playsinline controls></video><script>
const peer=new RTCPeerConnection();
const post=payload=>window.ReactNativeWebView.postMessage(JSON.stringify(payload));
const report=state=>post({state});
let statsTimer=null;
let statsStarted=false;
let closed=false;
const stopStats=()=>{if(statsTimer!==null){clearTimeout(statsTimer);statsTimer=null;}};
const fail=()=>{closed=true;stopStats();report('error');};
const video=document.querySelector('video');
const includeStat=item=>item&&typeof item==='object'&&(item.type==='transport'||(item.type==='candidate-pair'&&typeof item.currentRoundTripTime==='number')||((item.type==='inbound-rtp'||item.type==='remote-outbound-rtp')&&(item.kind==='video'||item.mediaType==='video')));
const pollStats=async()=>{
if(closed||typeof peer.getStats!=='function')return;
try{
const stats=await peer.getStats();
if(closed)return;
const entries=[];
stats.forEach((item,id)=>{
if(entries.length<${CAMERA_PLAYBACK_BRIDGE_STATS_LIMIT}&&includeStat(item))entries.push([id,item]);
});
if(entries.length>0)post({stats:entries});
}catch{}
if(!closed)statsTimer=setTimeout(()=>{void pollStats();},${CAMERA_PLAYBACK_STATS_INTERVAL_MS});
};
window.applyView=(transform,fit)=>{video.style.transform=transform||'none';video.style.objectFit=fit||'contain';};
video.onplaying=()=>{report('playing');if(!statsStarted){statsStarted=true;void pollStats();}};
peer.ontrack=event=>{video.srcObject=event.streams[0]||new MediaStream([event.track]);};
peer.onconnectionstatechange=()=>{if(peer.connectionState==='failed'||peer.connectionState==='disconnected')fail();};
window.applyAnswer=sdp=>peer.setRemoteDescription({type:'answer',sdp}).catch(fail);
addEventListener('pagehide',()=>{closed=true;stopStats();peer.close();});
(async()=>{
peer.addTransceiver('video',{direction:'recvonly'});
await peer.setLocalDescription(await peer.createOffer());
await new Promise(resolve=>{if(peer.iceGatheringState==='complete')return resolve();const timeout=setTimeout(resolve,3000);peer.onicegatheringstatechange=()=>{if(peer.iceGatheringState==='complete'){clearTimeout(timeout);resolve();}};});
post({sdp:peer.localDescription.sdp});
})().catch(fail);
</script>`;
