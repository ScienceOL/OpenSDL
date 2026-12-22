import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@liyanlabs/plugin-ui";
import { StatefulButton } from "@liyanlabs/plugin-ui";
import { Input } from "@liyanlabs/plugin-ui";
import { Textarea } from "@liyanlabs/plugin-ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@liyanlabs/plugin-ui";
import {
  useSimulationActionEditor,
  type SimulationActionFormOptions,
} from "../../shared/hooks/useSimulationActionEditor";
export type SimulationActionFormProps = SimulationActionFormOptions;

export function SimulationActionForm(props: SimulationActionFormProps) {
  const { action, compact, submitLabel, destructive } = props;
  const { t } = useTranslation();
  const id = useId();
  const {
    form,
    draft,
    feedback: scoped,
    disabled,
    state,
    visibleIssues,
    editField: edit,
    editJson,
    switchEditor,
    submit,
  } = useSimulationActionEditor(props);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="osdl:space-y-3"
    >
      {!compact && action.description && (
        <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
          {action.description}
        </p>
      )}
      {compact ? null : draft.kind === "json" ? (
        <div className="osdl:space-y-1.5">
          <label
            htmlFor={`${id}-json`}
            className="osdl:text-xs osdl:font-medium"
          >
            {t("capsule.simulation.params")}
          </label>
          <Textarea
            id={`${id}-json`}
            value={draft.text}
            disabled={disabled}
            aria-invalid={visibleIssues.length > 0}
            onChange={(event) => editJson(event.target.value)}
            className="osdl:min-h-24 osdl:font-mono osdl:text-xs"
          />
        </div>
      ) : (
        form.kind === "fields" &&
        form.fields.map((field) => {
          const label = t(`capsule.simulation.fields.${field.key}`, {
            defaultValue: field.key.replaceAll("_", " "),
          });
          const fieldId = `${id}-${field.key}`;
          return (
            <div key={field.key} className="osdl:space-y-1.5">
              <label
                htmlFor={fieldId}
                className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2 osdl:text-xs osdl:font-medium"
              >
                <span>
                  {label}
                  {field.required && (
                    <span
                      aria-hidden="true"
                      className="osdl:ml-1 osdl:text-destructive"
                    >
                      *
                    </span>
                  )}
                </span>
                {field.unit && (
                  <span className="osdl:font-mono osdl:text-2xs osdl:text-muted-foreground">
                    {field.unit}
                  </span>
                )}
              </label>
              {field.enum || field.type === "boolean" ? (
                <Select
                  value={draft.values[field.key] ?? ""}
                  disabled={disabled}
                  onValueChange={(value) => edit(field.key, value)}
                >
                  <SelectTrigger id={fieldId} className="osdl:h-9 osdl:text-xs">
                    <SelectValue
                      placeholder={t("capsule.simulation.chooseValue")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {(field.enum ?? [true, false]).map((value) => (
                      <SelectItem
                        key={JSON.stringify(value)}
                        value={JSON.stringify(value)}
                      >
                        {typeof value === "boolean"
                          ? t(`capsule.simulation.${value ? "on" : "off"}`)
                          : typeof value === "number"
                            ? String(value)
                            : t("capsule.simulation.values." + value, {
                                defaultValue: String(value),
                              })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id={fieldId}
                  name={field.key}
                  type={field.type === "string" ? "text" : "number"}
                  required={field.required}
                  min={field.minimum}
                  max={field.maximum}
                  step={
                    field.type === "integer" ? 1 : (field.multipleOf ?? "any")
                  }
                  value={draft.values[field.key] ?? ""}
                  disabled={disabled}
                  aria-invalid={visibleIssues.length > 0}
                  onChange={(event) => edit(field.key, event.target.value)}
                  wrapperClassName="h-9"
                  className="osdl:text-xs"
                />
              )}
            </div>
          );
        })
      )}
      {!compact && form.kind === "fields" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="osdl:h-6 osdl:px-0 osdl:text-2xs osdl:text-muted-foreground"
          disabled={disabled}
          onClick={switchEditor}
        >
          {t(
            `capsule.simulation.${draft.kind === "json" ? "typedFields" : "advancedJson"}`,
          )}
        </Button>
      )}
      {visibleIssues.length > 0 && (
        <ul
          role="alert"
          className="osdl:space-y-1 osdl:text-xs osdl:text-destructive"
        >
          {visibleIssues.map((issue, index) => (
            <li key={`${issue.path}:${issue.code}:${index}`}>
              {issue.path && (
                <span className="osdl:font-mono">{issue.path.slice(1)}: </span>
              )}
              {t(`capsule.simulation.validation.${issue.code}`, {
                defaultValue: t("capsule.simulation.validation.schema"),
              })}
            </li>
          ))}
        </ul>
      )}
      {scoped.status === "error" && !visibleIssues.length && (
        <p role="alert" className="osdl:text-xs osdl:text-destructive">
          {scoped.code === "unavailable"
            ? t("capsule.simulation.deviceUnavailable")
            : scoped.message || t("capsule.simulation.actionFailed")}
        </p>
      )}
      <StatefulButton
        type="submit"
        aria-label={submitLabel}
        variant={destructive ? "destructive" : undefined}
        state={state}
        disabled={disabled}
        loadingText={t("capsule.simulation.running")}
        successText={t(
          `capsule.simulation.${scoped.status === "accepted" ? "commandSent" : "actionSucceeded"}`,
        )}
        errorText={t("capsule.simulation.tryAgain")}
        className={
          compact
            ? "osdl:h-9 osdl:text-xs"
            : "osdl:h-9 osdl:w-full osdl:text-xs"
        }
      >
        {submitLabel ?? t("capsule.simulation.runAction")}
      </StatefulButton>
    </form>
  );
}
