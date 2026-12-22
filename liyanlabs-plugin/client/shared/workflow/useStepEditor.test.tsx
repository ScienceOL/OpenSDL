import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OsdlDevice } from "../contract";
import type { WorkflowStep } from "./contract";
import { useStepEditor, type StepInputCache } from "./useStepEditor";

let root: Root;
let editor: ReturnType<typeof useStepEditor>;
let step: WorkflowStep;
let replace: (value: WorkflowStep) => void;
let devices: OsdlDevice[];
const mark = vi.fn();
const inputs: StepInputCache = new Map();
let toggle: (visible: boolean) => void;
function Harness() {
  [step, replace] = useState<WorkflowStep>({
    id: "step",
    label: "",
    kind: "device_action",
    device_id: "d",
    action: "a",
    params: { speed: 1 },
    completion: "dispatch",
    timeout_s: 20,
  });
  const [visible, setVisible] = useState(true);
  toggle = setVisible;
  return visible ? <Editor /> : null;
}
function Editor() {
  editor = useStepEditor(step, devices, replace, mark, inputs);
  return null;
}
beforeEach(() => {
  devices = [
    {
      device_id: "d",
      device_type: "test",
      description: "",
      online: true,
      last_status: null,
      actions: [
        {
          name: "a",
          description: "",
          params_schema: {
            type: "object",
            properties: {
              speed: { type: "number" },
              label: { type: "string" },
            },
          },
        },
      ],
    },
  ];
  mark.mockReset();
  inputs.clear();
  root = createRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
});
afterEach(() => act(() => root.unmount()));
it("preserves absent optional strings through another field edit and JSON round trip", () => {
  act(() => editor.field("speed", "2"));
  expect(editor.params).toEqual({ speed: 2 });
  act(() => editor.switchMode());
  expect(JSON.parse(editor.text("params", "{}"))).toEqual({ speed: 2 });
  act(() => editor.switchMode());
  expect(editor.params).toEqual({ speed: 2 });
  act(() => editor.field("label", ""));
  expect(editor.params).toEqual({ speed: 2, label: "" });
});
it("replaces parameter fields after JSON deletion without losing unrelated invalid input", () => {
  act(() => editor.number("timeout_s", "1e"));
  act(() => editor.field("label", "old"));
  act(() => editor.switchMode());
  act(() => editor.editParams('{"speed":3}'));
  act(() => editor.switchMode());
  expect(editor.text("field:label", editor.params.label)).toBe("");
  expect(editor.text("timeout_s", 20)).toBe("1e");
  act(() => editor.field("speed", "4"));
  expect(editor.params).toEqual({ speed: 4 });
});
it("does not reuse parameter text from a previous action or schema", () => {
  act(() => editor.field("speed", "1e"));
  act(() => editor.field("label", "old"));
  devices = [
    { ...devices[0], actions: [{ ...devices[0].actions[0], name: "b" }] },
  ];
  act(() =>
    replace({
      ...step,
      kind: "device_action",
      device_id: "d",
      action: "b",
      params: { speed: 5 },
      completion: "dispatch",
      timeout_s: 20,
    }),
  );
  expect(editor.text("field:label", editor.params.label)).toBe("");
  act(() => editor.field("speed", "6"));
  expect(editor.params).toEqual({ speed: 6 });
  act(() => editor.field("label", "discarded"));
  devices = [
    {
      ...devices[0],
      actions: [
        {
          ...devices[0].actions[0],
          params_schema: {
            type: "object",
            properties: {
              speed: { type: "number" },
              label: { type: "string" },
            },
          },
        },
      ],
    },
  ];
  act(() =>
    replace({
      ...step,
      kind: "device_action",
      device_id: "d",
      action: "b",
      params: { speed: 7 },
      completion: "dispatch",
      timeout_s: 20,
    }),
  );
  act(() => editor.field("speed", "8"));
  expect(editor.params).toEqual({ speed: 8 });
});

it("keeps accepted untouched parameters after forced JSON becomes representable", () => {
  if (step.kind !== "device_action") throw new Error("device action fixture");
  act(() =>
    replace({
      ...step,
      kind: "device_action",
      device_id: "d",
      action: "a",
      params: { speed: 1, unknown: 7 },
      completion: "dispatch",
      timeout_s: 20,
    }),
  );
  expect(editor.advanced).toBe(true);
  act(() => editor.editParams('{"speed":2}'));
  if (editor.advanced) act(() => editor.switchMode());
  expect(editor.advanced).toBe(false);
  expect(editor.text("field:speed", editor.params.speed)).toBe("2");
  act(() => editor.field("label", "new"));
  expect(editor.params).toEqual({ speed: 2, label: "new" });
});
it("retains forced JSON mode and exact raw input until explicit lossless conversion", () => {
  act(() =>
    replace({
      ...step,
      kind: "device_action",
      device_id: "d",
      action: "a",
      params: { speed: "wrong type" },
      completion: "dispatch",
      timeout_s: 20,
    }),
  );
  expect(editor.advanced).toBe(true);
  act(() => editor.editParams('{"speed":'));
  expect(editor.text("params", "{}")).toBe('{"speed":');
  const raw = '{ "speed": 2, "label": "" }';
  act(() => editor.editParams(raw));
  expect(editor.advanced).toBe(true);
  expect(editor.text("params", "{}")).toBe(raw);
  act(() => editor.number("timeout_s", "1e"));
  act(() => editor.switchMode());
  expect(editor.advanced).toBe(false);
  act(() => editor.field("speed", "3"));
  expect(editor.params).toEqual({ speed: 3, label: "" });
  expect(editor.text("timeout_s", 20)).toBe("1e");
});

it("keeps incomplete parameters visible after the step editor closes and reopens", () => {
  act(() => editor.editParams('{"speed":'));
  expect(mark).toHaveBeenLastCalledWith("step:params", false);
  act(() => toggle(false));
  act(() => toggle(true));
  expect(editor.text("params", "")).toBe('{"speed":');
  act(() => editor.editParams('{"speed":3}'));
  expect(mark).toHaveBeenLastCalledWith("step:params", true);
  expect(editor.params).toEqual({ speed: 3 });
});
