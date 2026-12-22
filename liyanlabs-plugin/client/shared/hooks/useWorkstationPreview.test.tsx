// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { useWorkstationPreview } from "./useWorkstationPreview";
let owner: string | null = "a",
  eligible = true;
let preview: ReturnType<typeof useWorkstationPreview>;
const rendered: boolean[] = [];
const root = createRoot(document.createElement("div"));
function Harness() {
  preview = useWorkstationPreview(owner, eligible);
  rendered.push(preview.previewPlaying);
  return null;
}
const render = () => act(() => root.render(<Harness />));
afterEach(async () => {
  await act(() => root.render(null));
  owner = "a";
  eligible = true;
  rendered.length = 0;
});
it("pauses synchronously on owner changes and fences a saved old owner callback", async () => {
  await render();
  expect(preview.previewPlaying).toBe(false);
  await act(() => preview.togglePreview());
  expect(preview.previewPlaying).toBe(true);
  const old = preview.togglePreview;
  owner = "b";
  await render();
  expect(rendered.at(-1)).toBe(false);
  await act(() => old());
  expect(preview.previewPlaying).toBe(false);
  await act(() => preview.togglePreview());
  expect(preview.previewPlaying).toBe(true);
  owner = "a";
  await render();
  await act(() => old());
  expect(preview.previewPlaying).toBe(false);
});
it("loses eligibility immediately and never resumes latent playback when eligibility returns", async () => {
  await render();
  await act(() => preview.togglePreview());
  expect(preview.previewPlaying).toBe(true);
  eligible = false;
  await render();
  expect(preview.previewPlaying).toBe(false);
  await act(() => preview.togglePreview());
  expect(preview.previewPlaying).toBe(false);
  eligible = true;
  await render();
  expect(preview.previewPlaying).toBe(false);
  await act(() => preview.togglePreview());
  expect(preview.previewPlaying).toBe(true);
});
