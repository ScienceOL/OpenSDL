import Ajv from "ajv";
import type { OsdlDeviceAction } from "../contract";

export interface ActionField {
  key: string;
  type: "number" | "integer" | "boolean" | "string";
  required: boolean;
  unit?: string;
  enum?: (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
}
export type ActionForm =
  | { kind: "fields"; fields: ActionField[] }
  | { kind: "json" };
export interface ActionIssue {
  path: string;
  code: string;
  message: string;
}
export type ActionValidation =
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; issues: ActionIssue[] };
export type ActionFieldConversion =
  | { ok: true; values: Record<string, string> }
  | { ok: false; issues: ActionIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A typed editor is only offered for explicitly declared primitive fields. */
export function actionForm(action: OsdlDeviceAction): ActionForm {
  const schema = action.params_schema;
  if (
    !isRecord(schema) ||
    schema.type !== "object" ||
    !isRecord(schema.properties)
  )
    return { kind: "json" };
  const properties = schema.properties;
  if (
    isRecord(schema.additionalProperties) ||
    (Array.isArray(schema.required) &&
      schema.required.some(
        (key) => typeof key !== "string" || !Object.hasOwn(properties, key),
      ))
  )
    return { kind: "json" };
  if (
    [
      "oneOf",
      "anyOf",
      "allOf",
      "$ref",
      "if",
      "dependencies",
      "patternProperties",
    ].some((key) => key in schema)
  )
    return { kind: "json" };
  const fields: ActionField[] = [];
  for (const [key, property] of Object.entries(properties)) {
    if (!isRecord(property)) return { kind: "json" };
    const type = property.type;
    if (
      type !== "number" &&
      type !== "integer" &&
      type !== "boolean" &&
      type !== "string"
    )
      return { kind: "json" };
    if (
      ["oneOf", "anyOf", "allOf", "$ref", "if"].some(
        (constraint) => constraint in property,
      )
    )
      return { kind: "json" };
    const field: ActionField = {
      key,
      type,
      required: Array.isArray(schema.required) && schema.required.includes(key),
    };
    if (typeof property.unit === "string") field.unit = property.unit;
    if (Array.isArray(property.enum)) {
      if (
        !property.enum.every(
          (value) =>
            typeof value === "string" ||
            typeof value === "boolean" ||
            (typeof value === "number" && Number.isFinite(value)),
        )
      )
        return { kind: "json" };
      field.enum = property.enum;
    }
    for (const bound of [
      "minimum",
      "maximum",
      "exclusiveMinimum",
      "exclusiveMaximum",
      "multipleOf",
    ] as const) {
      const value = property[bound];
      if (typeof value === "number" && Number.isFinite(value))
        field[bound] = value;
    }
    fields.push(field);
  }
  return { kind: "fields", fields };
}

/** Encode a partial field draft; schema validation belongs to submission. */
export function actionParamsFromFields(
  fields: ActionField[],
  values: Record<string, string>,
): Record<string, unknown> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const value = values[field.key];
      if (value === undefined || (value === "" && field.type !== "string"))
        return [];
      const encoded = field.enum
        ? (field.enum.find((option) => JSON.stringify(option) === value) ??
          value)
        : field.type === "boolean" && (value === "true" || value === "false")
          ? value === "true"
          : field.type === "number" || field.type === "integer"
            ? Number(value)
            : value;
      return [[field.key, encoded]];
    }),
  );
}

/** Convert only valid JSON that field inputs can preserve without key removal. */
export function actionValuesFromJson(
  action: OsdlDeviceAction,
  json: string,
): ActionFieldConversion {
  const result = validateActionParams(action, json);
  if (!result.ok) return result;
  return actionValuesFromParams(action, result.params);
}

/** Partial drafts may omit required keys, but field conversion must preserve types and every key. */
export function actionValuesFromParams(
  action: OsdlDeviceAction,
  params: Record<string, unknown>,
): ActionFieldConversion {
  const form = actionForm(action);
  if (
    form.kind !== "fields" ||
    Object.keys(params).some(
      (key) =>
        !form.fields.some(
          (field) =>
            field.key === key &&
            (field.enum
              ? field.enum.includes(params[key] as string | number | boolean)
              : typeof params[key] ===
                (field.type === "integer" ? "number" : field.type)),
        ),
    )
  ) {
    return failure(
      "fields-unrepresentable",
      "Keep editing in JSON: field inputs cannot represent these parameters",
    );
  }
  return {
    ok: true,
    values: Object.fromEntries(
      form.fields.flatMap((field) => {
        if (!Object.hasOwn(params, field.key)) return [];
        const value = params[field.key];
        return [
          [field.key, field.enum ? JSON.stringify(value) : String(value)],
        ];
      }),
    ),
  };
}

function failure(
  code: string,
  message: string,
): { ok: false; issues: ActionIssue[] } {
  return { ok: false, issues: [{ path: "", code, message }] };
}

/** Validate the original payload; no default insertion, key removal or coercion. */
export function validateActionParams(
  action: OsdlDeviceAction,
  submitted: unknown,
): ActionValidation {
  let params: unknown = submitted;
  try {
    if (typeof params === "string") params = JSON.parse(params);
  } catch {
    return failure("invalid-json", "Invalid JSON");
  }
  if (!isRecord(params))
    return failure("object-required", "Parameters must be a JSON object");
  try {
    JSON.stringify(params, (_key, value: unknown) => {
      if (
        value === undefined ||
        typeof value === "function" ||
        typeof value === "symbol" ||
        typeof value === "bigint" ||
        (typeof value === "number" && !Number.isFinite(value))
      )
        throw new Error("Invalid JSON value");
      return value;
    });
  } catch {
    return failure(
      "invalid-value",
      "Parameters must contain finite JSON values",
    );
  }
  if (action.params_schema === undefined || action.params_schema === null)
    return { ok: true, params };
  const schema = action.params_schema;
  if (!isRecord(schema) && typeof schema !== "boolean")
    return failure("invalid-schema", "The action schema is invalid");
  try {
    // Polling replaces schema objects. Keep Ajv's strong schema cache bounded to
    // one validation instead of retaining every previous world snapshot.
    const ajv = new Ajv({ allErrors: true, strictTypes: false });
    ajv.addKeyword({ keyword: "unit", schemaType: "string", valid: true });
    const validate = ajv.compile(schema);
    if (validate(params)) return { ok: true, params };
    return {
      ok: false,
      issues: (validate.errors ?? []).map((issue) => {
        const missing = issue.params.missingProperty;
        const path =
          issue.keyword === "required" && typeof missing === "string"
            ? issue.instancePath +
              "/" +
              missing.replaceAll("~", "~0").replaceAll("/", "~1")
            : issue.instancePath;
        return {
          path,
          code: issue.keyword,
          message: issue.message ?? "Invalid parameter",
        };
      }),
    };
  } catch {
    return failure("invalid-schema", "The action schema cannot be validated");
  }
}
