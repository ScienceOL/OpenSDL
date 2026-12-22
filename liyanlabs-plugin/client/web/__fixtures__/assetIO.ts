import { vi } from "vitest";
/** Loader tests replace byte acquisition while retaining the actual model/texture lifecycle. */
vi.mock("../assets", () => ({
  assetUrl: async (path: string) => `/assets/${path}`,
  readAsset: async (path: string) => {
    const response = await fetch(`/assets/${path}`);
    if (!response.ok) throw new Error("Asset unavailable");
    const bytes =
      typeof response.arrayBuffer === "function"
        ? new Uint8Array(await response.arrayBuffer())
        : new TextEncoder().encode(JSON.stringify(await response.json()));
    return { bytes, mediaType: "application/json" };
  },
}));
