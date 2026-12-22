// A local test pattern exercises the same WebRTC player as a real installation.
export function createPreviewCameras() {
  const sessions = new Set<() => void>();
  return {
    offer: (sourceId: string, sdp: string, signal: AbortSignal) =>
      previewCameraOffer(sourceId, sdp, signal, sessions),
    dispose: () => {
      for (const close of sessions) close();
    },
  };
}

async function previewCameraOffer(
  sourceId: string,
  sdp: string,
  signal: AbortSignal,
  sessions: Set<() => void>,
) {
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const frame = canvas.getContext("2d")!;
  function paint() {
    frame.fillStyle = "#111827";
    frame.fillRect(0, 0, 640, 360);
    const bars = [
      "#d1d5db",
      "#eab308",
      "#22d3ee",
      "#22c55e",
      "#a855f7",
      "#ef4444",
      "#2563eb",
    ];
    for (const [index, color] of bars.entries()) {
      frame.fillStyle = color;
      frame.fillRect(24 + index * 84, 40, 84, 200);
    }
    frame.fillStyle = "#f3f4f6";
    frame.font = "24px sans-serif";
    frame.fillText(`OpenSDL Dev · ${sourceId}`, 24, 290);
    frame.font = "16px monospace";
    frame.fillText(new Date().toLocaleTimeString(), 24, 322);
  }
  const stream = canvas.captureStream(6);
  paint();
  const peer = new RTCPeerConnection();
  const timer = window.setInterval(paint, 1000);
  function close() {
    sessions.delete(close);
    peer.onconnectionstatechange = null;
    window.clearInterval(timer);
    for (const track of stream.getTracks()) track.stop();
    peer.close();
    signal.removeEventListener("abort", close);
  }
  sessions.add(close);
  peer.onconnectionstatechange = () => {
    if (["disconnected", "failed", "closed"].includes(peer.connectionState))
      close();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    await peer.setRemoteDescription({ type: "offer", sdp });
    peer.addTrack(stream.getVideoTracks()[0], stream);
    await peer.setLocalDescription(await peer.createAnswer());
    if (peer.iceGatheringState !== "complete") {
      await new Promise<void>((resolve, reject) => {
        function finish() {
          peer.removeEventListener("icegatheringstatechange", changed);
          signal.removeEventListener("abort", aborted);
        }
        function changed() {
          if (peer.iceGatheringState === "complete") {
            finish();
            resolve();
          }
        }
        function aborted() {
          finish();
          reject(signal.reason);
        }
        signal.addEventListener("abort", aborted, { once: true });
        peer.addEventListener("icegatheringstatechange", changed);
        if (signal.aborted) aborted();
      });
    }
    return { sdp: peer.localDescription!.sdp };
  } catch (error) {
    close();
    throw error;
  }
}
