import { describe, expect, it } from "vitest";
import type { OsdlDeviceAction } from "../contract";
import {
  actionForm,
  actionParamsFromFields,
  actionValuesFromJson,
  validateActionParams,
} from "./actionParameters";

const action = {
  name: "set",
  description: "Set parameters",
  params_schema: {
    type: "object",
    properties: {
      temperature: { type: "number", minimum: 0, maximum: 120, unit: "°C" },
      enabled: { type: "boolean" },
      mode: { type: "string", enum: ["slow", "fast"] },
    },
    required: ["temperature", "enabled", "mode"],
    additionalProperties: false,
  },
} satisfies OsdlDeviceAction;

describe("simulation action forms", () => {
  it("retains typed primitive descriptors, units, required fields and bounds", () => {
    expect(actionForm(action)).toEqual({
      kind: "fields",
      fields: [
        {
          key: "temperature",
          type: "number",
          required: true,
          unit: "°C",
          minimum: 0,
          maximum: 120,
        },
        { key: "enabled", type: "boolean", required: true },
        { key: "mode", type: "string", required: true, enum: ["slow", "fast"] },
      ],
    });
  });
  it("uses an empty form only for declared empty objects and advanced JSON for other shapes", () => {
    expect(
      actionForm({
        name: "stop",
        description: "",
        params_schema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      }),
    ).toEqual({ kind: "fields", fields: [] });
    for (const params_schema of [
      undefined,
      {},
      { type: "object", properties: { nested: { type: "object" } } },
      { type: "object", oneOf: [{ required: ["a"] }] },
    ])
      expect(actionForm({ ...action, params_schema }).kind).toBe("json");
  });
  it.each([true, { type: "string" }])(
    "provides a JSON editor for required keys absent from declared properties (%j)",
    (additionalProperties) => {
      const undeclaredRequired = {
        ...action,
        params_schema: {
          type: "object",
          properties: {},
          required: ["mode"],
          additionalProperties,
        },
      };
      expect(validateActionParams(undeclaredRequired, {}).ok).toBe(false);
      expect(
        validateActionParams(undeclaredRequired, '{"mode":"fast"}'),
      ).toEqual({ ok: true, params: { mode: "fast" } });
      expect(actionForm(undeclaredRequired)).toEqual({
        kind: "json",
      });
    },
  );
  it("provides a JSON editor for schema-valued additional properties", () => {
    const openFields = {
      ...action,
      params_schema: {
        type: "object",
        properties: {},
        additionalProperties: { type: "string" },
      },
    };
    expect(validateActionParams(openFields, { mode: "fast" }).ok).toBe(true);
    expect(validateActionParams(openFields, { mode: 10 }).ok).toBe(false);
    expect(actionForm(openFields)).toEqual({ kind: "json" });
  });
});

describe("simulation action validation", () => {
  it("keeps the submitted payload without defaults or coercion", () => {
    const params = { temperature: 0, enabled: false, mode: "slow" };
    const result = validateActionParams(action, params);
    expect(result).toEqual({ ok: true, params });
    if (result.ok) expect(result.params).toBe(params);
  });
  it.each([
    {},
    { temperature: "20", enabled: true, mode: "slow" },
    { temperature: -1, enabled: false, mode: "slow" },
    { temperature: 121, enabled: false, mode: "slow" },
    { temperature: 20, enabled: "false", mode: "slow" },
    { temperature: 20, enabled: false, mode: "unknown" },
    { temperature: 20, enabled: false, mode: "slow", extra: 1 },
    { temperature: NaN, enabled: false, mode: "slow" },
  ])("rejects invalid declared parameters %j", (params) => {
    const result = validateActionParams(action, params);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
  });
  it("attributes required errors to the missing fields", () => {
    const result = validateActionParams(action, {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map(({ path }) => path)).toEqual([
        "/temperature",
        "/enabled",
        "/mode",
      ]);
    }
  });
  it("parses advanced JSON and reports malformed or non-object payloads", () => {
    expect(
      validateActionParams(
        { name: "custom", description: "" },
        '{"custom":42}',
      ),
    ).toEqual({ ok: true, params: { custom: 42 } });
    for (const params of ["{", "[]", "null", { nested: { value: Infinity } }])
      expect(validateActionParams(action, params).ok).toBe(false);
  });
  it("validates advanced nested schemas and fails closed for invalid schemas", () => {
    const nested = {
      ...action,
      params_schema: {
        type: "object",
        properties: {
          values: { type: "array", items: { type: "integer" }, minItems: 1 },
        },
        required: ["values"],
      },
    };
    expect(validateActionParams(nested, { values: [1] }).ok).toBe(true);
    expect(validateActionParams(nested, { values: [1.5] }).ok).toBe(false);
    expect(
      validateActionParams(
        { ...action, params_schema: { type: "nonsense" } },
        {},
      ).ok,
    ).toBe(false);
  });
});

describe("simulation action draft conversion", () => {
  const configurable = {
    ...action,
    params_schema: {
      ...action.params_schema,
      properties: {
        temperature: { type: "number" },
        enabled: { type: "boolean" },
        speed: { type: "integer", enum: [100, 200] },
        label: { type: "string" },
        untouched: { type: "string" },
      },
      required: ["temperature"],
    },
  } satisfies OsdlDeviceAction;
  it("round-trips numeric enums, false and explicit empty strings without adding absent optional fields", () => {
    const params = { temperature: 70, enabled: false, speed: 200, label: "" };
    const result = actionValuesFromJson(configurable, JSON.stringify(params));
    expect(result).toEqual({
      ok: true,
      values: {
        temperature: "70",
        enabled: "false",
        speed: "200",
        label: "",
      },
    });
    const form = actionForm(configurable);
    if (!result.ok || form.kind !== "fields")
      throw new Error("Expected field draft");
    expect(actionParamsFromFields(form.fields, result.values)).toEqual(params);
  });
  it("keeps partial field drafts available for JSON editing without inventing number or boolean values", () => {
    const form = actionForm(configurable);
    if (form.kind !== "fields") throw new Error("Expected fields");
    expect(
      actionParamsFromFields(form.fields, {
        temperature: "",
        label: "",
      }),
    ).toEqual({ label: "" });
  });
  it("rejects valid additional parameters that field inputs cannot preserve", () => {
    const openAction = {
      ...configurable,
      params_schema: {
        ...configurable.params_schema,
        additionalProperties: true,
      },
    };
    const result = actionValuesFromJson(
      openAction,
      '{"temperature":70,"extra":{"label":"sample"}}',
    );
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.issues).toEqual([
        {
          path: "",
          code: "fields-unrepresentable",
          message:
            "Keep editing in JSON: field inputs cannot represent these parameters",
        },
      ]);
  });
  it.each(["{", '{"temperature":"70"}', '{"temperature":null}', "{}"])(
    "rejects invalid JSON draft %s before field conversion",
    (json) => {
      expect(actionValuesFromJson(configurable, json).ok).toBe(false);
    },
  );
});
