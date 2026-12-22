import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const clientRoot = path.dirname(fileURLToPath(import.meta.url));
const modelRoot = path.resolve(clientRoot, "../../web/instrument-model");

export default defineConfig({
  root: clientRoot,
  esbuild: { jsx: "automatic" },
  test: {
    allowOnly: false,
    globals: true,
    environment: "jsdom",
    include: [
      "shared/**/*.test.{ts,tsx}",
      "web/**/*.test.{ts,tsx}",
      "native/**/*.test.{ts,tsx}",
    ],
    exclude: ["node_modules/**", "dist/**", "vendor/**"],
    setupFiles: [path.resolve(clientRoot, "vitest.setup.ts")],
  },
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "three",
      "@opensdl/instrument-model",
      "@react-three/fiber",
      "@tanstack/react-query",
      "d3-hierarchy",
      "react-i18next",
      "i18next",
      "@heroicons/react",
      "lucide-react",
      "motion",
      "ajv",
      "zod",
      "base64-js",
    ],
    alias: {
      "@opensdl/instrument-model/contract": path.join(modelRoot, "contract.js"),
      "@opensdl/instrument-model": path.join(modelRoot, "index.js"),
      "@liyanlabs/plugin-ui": path.resolve(
        clientRoot,
        "shared/__fixtures__/pluginUiStub.tsx",
      ),
      "react-native-webview/src/WebViewShared": path.resolve(
        clientRoot,
        "shared/__fixtures__/reactNativeWebViewStub.tsx",
      ),
      "react-native-webview": path.resolve(
        clientRoot,
        "shared/__fixtures__/reactNativeWebViewStub.tsx",
      ),
      "react-native-reanimated": path.resolve(
        clientRoot,
        "shared/__fixtures__/reactNativeReanimatedStub.ts",
      ),
      "react-native": path.resolve(
        clientRoot,
        "shared/__fixtures__/reactNativeStub.tsx",
      ),
    },
  },
});
