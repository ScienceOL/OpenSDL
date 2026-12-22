import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { SimulationSceneFrame } from "../web/scene/SimulationSceneFrame";
import {
  scenePreviewReader,
  type ScenePreviewRange,
} from "../shared/scenePreview";
import { configureAssets } from "../web/assets";
import en from "../shared/locales/en.json";
import zh from "../shared/locales/zh.json";
import ja from "../shared/locales/ja.json";
declare global {
  interface Window {
    __frameId: string;
  }
}
const i18n = createInstance();
void i18n.init({
  lng: "en",
  fallbackLng: "en",
  resources: {
    en: { translation: en },
    zh: { translation: zh },
    ja: { translation: ja },
  },
  initImmediate: false,
  interpolation: { escapeValue: false },
});
const controller = new AbortController();
window.addEventListener("pagehide", () => controller.abort(), { once: true });
type AssetResult = {
  data: string;
  mediaType: string;
  totalSize: number;
  nextOffset: number;
  eof: boolean;
};
const pending = new Map<
  number,
  { resolve: (value: AssetResult) => void; reject: (error: Error) => void }
>();
let sequence = 0;
function requestAsset(request: object): Promise<AssetResult> {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    window.ReactNativeWebView?.postMessage(JSON.stringify({ ...request, id }));
  });
}
const receive = (event: MessageEvent) => {
  let value;
  try {
    value = JSON.parse(event.data);
  } catch {
    return;
  }
  if (value?.type !== "asset-result") return;
  const owner = pending.get(value.id);
  if (!owner) return;
  pending.delete(value.id);
  if (value.error) {
    owner.reject(new Error(value.error));
    return;
  }
  owner.resolve(value);
};
window.addEventListener("message", receive);
document.addEventListener("message", receive as EventListener);
configureAssets(
  async (path) => {
    const reply = await requestAsset({ type: "asset", path });
    return {
      bytes: Uint8Array.from(atob(reply.data), (char) => char.charCodeAt(0)),
      mediaType: reply.mediaType,
    };
  },
  controller.signal,
  scenePreviewReader(async (range): Promise<ScenePreviewRange> => {
    const reply = await requestAsset({ type: "preview-range", ...range });
    return {
      data_base64: reply.data,
      total_size: reply.totalSize,
      next_offset: reply.nextOffset,
      eof: reply.eof,
    };
  }),
);
controller.signal.addEventListener("abort", () => {
  for (const owner of pending.values()) owner.reject(new Error("Scene closed"));
  pending.clear();
});
createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}>
    <SimulationSceneFrame frameId={window.__frameId} />
  </I18nextProvider>,
);
