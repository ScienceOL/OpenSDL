// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  useSimulationActionEditor,
  type SimulationActionEditorOptions,
} from "./useSimulationActionEditor";
let root: Root;
let editor: ReturnType<typeof useSimulationActionEditor>;
let options: SimulationActionEditorOptions;
const target = {
  installationId: "runner",
  deviceId: "sim:heater",
  action: "configure",
};
function Harness() {
  editor = useSimulationActionEditor(options);
  return null;
}
async function render() {
  await act(() => root.render(<Harness />));
}
beforeEach(() => {
  root = createRoot(document.createElement("div"));
  options = {
    action: {
      name: "configure",
      description: "",
      params_schema: {
        type: "object",
        properties: {
          temperature: { type: "number", maximum: 100 },
          label: { type: "string" },
          enabled: { type: "boolean" },
        },
        required: ["temperature"],
        additionalProperties: true,
      },
    },
    disabled: false,
    feedback: { status: "idle" },
    onSubmit: vi.fn().mockResolvedValue(true),
  };
});
afterEach(async () => {
  await act(() => root.unmount());
});
it("owns typed draft conversion, optional absence, extra fields and invalid JSON recovery", async () => {
  await render();
  await act(() => editor.editField("temperature", "60"));
  await act(() => editor.switchEditor());
  expect(editor.draft).toEqual({
    kind: "json",
    text: JSON.stringify({ temperature: 60 }, null, 2),
  });
  const json = '{"temperature":70,"label":"","enabled":false}';
  await act(() => editor.editJson(json));
  await act(() => editor.switchEditor());
  await act(() => editor.submit());
  expect(options.onSubmit).toHaveBeenLastCalledWith(
    options.action,
    JSON.parse(json),
  );
  await act(() => editor.switchEditor());
  await act(() => editor.editJson('{"temperature":80,"extra":1}'));
  await act(() => editor.switchEditor());
  expect(editor.draft.kind).toBe("json");
  expect(editor.visibleIssues[0].code).toBe("fields-unrepresentable");
  await act(() => editor.submit());
  expect(options.onSubmit).toHaveBeenLastCalledWith(options.action, {
    temperature: 80,
    extra: 1,
  });
  await act(() => editor.editJson("{"));
  await act(() => editor.submit());
  expect(options.onSubmit).toHaveBeenCalledTimes(2);
  expect(editor.visibleIssues[0].code).toBe("invalid-json");
  await act(() => editor.editJson('{"temperature":0}'));
  await act(() => editor.switchEditor());
  await act(() => editor.submit());
  expect(options.onSubmit).toHaveBeenLastCalledWith(options.action, {
    temperature: 0,
  });
});
it("prioritizes local validation over scoped success and exposes command errors", async () => {
  options.feedback = { status: "success", target };
  await render();
  expect(editor.state).toBe("success");
  await act(() => editor.editField("temperature", "101"));
  await act(() => editor.submit());
  expect(editor.state).toBe("error");
  expect(editor.visibleIssues[0].code).toBe("maximum");
  expect(options.onSubmit).not.toHaveBeenCalled();
  await act(() => editor.editField("temperature", "60"));
  options.feedback = {
    status: "error",
    target,
    code: "command-failed",
    message: "Rejected",
  };
  await render();
  expect(editor.feedback).toMatchObject({
    status: "error",
    message: "Rejected",
  });
  options.feedback = {
    status: "success",
    target: { ...target, action: "other" },
  };
  await render();
  expect(editor.state).toBe("idle");
});
it.each(["disabled", "pending"])(
  "preserves the draft and blocks edits and submission while %s",
  async (condition) => {
    await render();
    await act(() => editor.editField("temperature", "60"));
    options.disabled = condition === "disabled";
    options.feedback =
      condition === "pending"
        ? { status: "pending", target }
        : { status: "idle" };
    await render();
    const draft = editor.draft;
    await act(async () => {
      editor.editField("temperature", "70");
      editor.editJson("{}");
      editor.switchEditor();
      await editor.submit();
    });
    expect(editor.draft).toEqual(draft);
    expect(editor.disabled).toBe(true);
    expect(options.onSubmit).not.toHaveBeenCalled();
  },
);
