import "../__fixtures__/assetIO";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OsdlDeviceAction } from "../../shared/contract";
import { SimulationActionForm } from "./SimulationActionForm";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
let root: Root, container: HTMLDivElement;
const send =
  vi.fn<(action: OsdlDeviceAction, params: unknown) => Promise<boolean>>();
const temperature = {
  name: "set_temperature",
  description: "Set temperature",
  params_schema: {
    type: "object",
    properties: {
      temperature: { type: "number", minimum: 0, maximum: 100, unit: "°C" },
    },
    required: ["temperature"],
    additionalProperties: false,
  },
} satisfies OsdlDeviceAction;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  send.mockResolvedValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function mount(action: OsdlDeviceAction = temperature) {
  await act(async () =>
    root.render(
      <SimulationActionForm
        action={action}
        disabled={false}
        feedback={{ status: "idle" }}
        onSubmit={send}
      />,
    ),
  );
}
async function enter(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  )!;
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}
async function switchEditor(key: "advancedJson" | "typedFields") {
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((entry) => entry.textContent === `capsule.simulation.${key}`)!
      .click(),
  );
}
it("round-trips the latest JSON draft with optional values and original JSON types", async () => {
  const action: OsdlDeviceAction = {
    ...temperature,
    params_schema: {
      ...temperature.params_schema,
      properties: {
        temperature: { type: "number" },
        label: { type: "string" },
        enabled: { type: "boolean" },
        speed: { type: "integer", enum: [100, 200] },
        untouched: { type: "string" },
      },
    },
  };
  await mount(action);
  await enter('input[name="temperature"]', "60");
  await switchEditor("advancedJson");
  const params = { temperature: 70, label: "", enabled: false, speed: 200 };
  await enter("textarea", JSON.stringify(params));
  await switchEditor("typedFields");
  expect(
    container.querySelector<HTMLInputElement>('input[name="temperature"]')!
      .value,
  ).toBe("70");
  await submit();
  expect(send).toHaveBeenLastCalledWith(action, params);
  await switchEditor("advancedJson");
  expect(JSON.parse(container.querySelector("textarea")!.value)).toEqual(
    params,
  );
  await enter("textarea", '{"temperature":80}');
  await switchEditor("typedFields");
  await submit();
  expect(send).toHaveBeenLastCalledWith(action, { temperature: 80 });
});
it("keeps additional parameters editable in JSON when fields cannot represent them", async () => {
  const action: OsdlDeviceAction = {
    ...temperature,
    params_schema: { ...temperature.params_schema, additionalProperties: true },
  };
  await mount(action);
  await enter("input", "60");
  await switchEditor("advancedJson");
  const json = '{"temperature":70,"extra":{"label":"sample"}}';
  await enter("textarea", json);
  await switchEditor("typedFields");
  expect(container.querySelector("textarea")?.value).toBe(json);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "validation.fields-unrepresentable",
  );
  await submit();
  expect(send).toHaveBeenCalledWith(action, JSON.parse(json));
});
it.each([
  ["{", "invalid-json"],
  ['{"temperature":"70"}', "type"],
])(
  "keeps invalid JSON %s editable when requesting field inputs",
  async (json, code) => {
    await mount();
    await enter("input", "60");
    await switchEditor("advancedJson");
    await enter("textarea", json);
    await switchEditor("typedFields");
    expect(container.querySelector("textarea")?.value).toBe(json);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      `validation.${code}`,
    );
    await enter("textarea", '{"temperature":70}');
    await switchEditor("typedFields");
    await submit();
    expect(send).toHaveBeenCalledWith(temperature, { temperature: 70 });
  },
);
it("blocks missing required fields and out-of-range values before sending", async () => {
  await mount();
  await submit();
  expect(send).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "validation.required",
  );
  await enter("input", "101");
  await submit();
  expect(send).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "validation.maximum",
  );
  await enter("input", "0");
  await submit();
  expect(send).toHaveBeenCalledWith(temperature, { temperature: 0 });
});
it("preserves numeric values when switching to advanced JSON and validates edited JSON", async () => {
  await mount();
  await enter("input", "60");
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((entry) => entry.textContent === "capsule.simulation.advancedJson")!
      .click(),
  );
  expect(JSON.parse(container.querySelector("textarea")!.value)).toEqual({
    temperature: 60,
  });
  await enter("textarea", '{"temperature":"60"}');
  await submit();
  expect(send).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "validation.type",
  );
  await enter("textarea", '{"temperature":70}');
  await submit();
  expect(send).toHaveBeenCalledWith(temperature, { temperature: 70 });
});
it("requires integers and omits optional empty fields instead of inventing defaults", async () => {
  const action: OsdlDeviceAction = {
    name: "configure",
    description: "Configure",
    params_schema: {
      type: "object",
      properties: { count: { type: "integer" }, label: { type: "string" } },
      required: ["count"],
    },
  };
  await mount(action);
  await enter('input[name="count"]', "1.5");
  await submit();
  expect(send).not.toHaveBeenCalled();
  await enter('input[name="count"]', "2");
  await submit();
  expect(send).toHaveBeenCalledWith(action, { count: 2 });
});
it("keeps malformed JSON editable and blocks submission", async () => {
  await mount({ name: "configure", description: "Configure" });
  await enter("textarea", "{");
  await submit();
  expect(send).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "validation.invalid-json",
  );
  expect(container.querySelector("textarea")!.value).toBe("{");
});
it("submits boolean and enum fields using their declared JSON types", async () => {
  const action: OsdlDeviceAction = {
    name: "configure",
    description: "Configure",
    params_schema: {
      type: "object",
      properties: {
        enabled: { type: "boolean" },
        speed: { type: "integer", enum: [100, 200] },
      },
      required: ["enabled", "speed"],
    },
  };
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  try {
    await mount(action);
    for (const [field, option] of [
      ["enabled", "capsule.simulation.off"],
      ["speed", "200"],
    ]) {
      const label = [...container.querySelectorAll("label")].find((entry) =>
        entry.textContent?.includes(`fields.${field}`),
      )!;
      const trigger = document.getElementById(label.htmlFor)!;
      await act(async () =>
        trigger.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        ),
      );
      await act(async () =>
        [...document.querySelectorAll<HTMLElement>('[role="option"]')]
          .find((entry) => entry.textContent === option)!
          .click(),
      );
    }
    await submit();
    expect(send).toHaveBeenCalledWith(action, { enabled: false, speed: 200 });
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
it("preserves an explicitly edited empty string allowed by the declared schema", async () => {
  const action: OsdlDeviceAction = {
    name: "rename",
    description: "Rename",
    params_schema: {
      type: "object",
      properties: { label: { type: "string" } },
      required: ["label"],
    },
  };
  await mount(action);
  await enter("input", "sample");
  await enter("input", "");
  await submit();
  expect(send).toHaveBeenCalledWith(action, { label: "" });
});

it("prioritizes invalid resubmission over previous success without dispatch", async () => {
  await mount();
  await enter("input", "60");
  await submit();
  await act(() =>
    root.render(
      <SimulationActionForm
        action={temperature}
        disabled={false}
        feedback={{
          status: "success",
          target: {
            installationId: "runner",
            deviceId: "sim:heater",
            action: temperature.name,
          },
        }}
        onSubmit={send}
      />,
    ),
  );
  await enter("input", "101");
  await submit();
  expect(send).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "validation.maximum",
  );
  expect(
    container.querySelector('button[type="submit"]')?.textContent,
  ).toContain("capsule.simulation.tryAgain");
});

it("keeps the draft and blocks editor changes and repeated submission during pending feedback", async () => {
  await mount();
  await enter("input", "60");
  await act(() =>
    root.render(
      <SimulationActionForm
        action={temperature}
        disabled={false}
        feedback={{
          status: "pending",
          target: {
            installationId: "runner",
            deviceId: "sim:heater",
            action: temperature.name,
          },
        }}
        onSubmit={send}
      />,
    ),
  );
  expect(container.querySelector("input")?.disabled).toBe(true);
  await switchEditor("advancedJson");
  await submit();
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelector("input")?.value).toBe("60");
  expect(send).not.toHaveBeenCalled();
  expect(
    container.querySelector('button[type="submit"]')?.textContent,
  ).toContain("capsule.simulation.running");
});
