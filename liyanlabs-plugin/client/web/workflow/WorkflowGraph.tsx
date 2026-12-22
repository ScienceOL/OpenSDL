import { useEffect, useRef, type ReactNode } from "react";
import { ArrowDown, Check, Circle, Play, TriangleAlert } from "lucide-react";
import { Button } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { StepState, WorkflowStep } from "../../shared/workflow/contract";

export function WorkflowGraph({
  steps,
  states,
  active,
  selected,
  follow,
  select,
  detail,
}: {
  steps: WorkflowStep[];
  states: StepState[];
  active?: string;
  selected?: string;
  follow: boolean;
  select: (step?: string) => void;
  detail?: ReactNode;
}) {
  const { t } = useTranslation();
  const activeNode = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active && follow)
      activeNode.current?.scrollIntoView({ block: "nearest" });
  }, [active, follow]);
  return (
    <ol
      className="osdl:m-0 osdl:space-y-0 osdl:p-0"
      aria-label={t("workflow.studio.graph")}
    >
      {steps.map((step, position) => {
        const status = states[position]?.status;
        const live = step.id === active;
        const activeClass = live
          ? "osdl:border-primary osdl:bg-primary/10"
          : selected === step.id
            ? "osdl:border-foreground/50 osdl:bg-muted"
            : "osdl:border-border osdl:bg-background";
        const Mark =
          status === "succeeded"
            ? Check
            : live
              ? Play
              : status === "failed" || status === "unknown"
                ? TriangleAlert
                : Circle;
        return (
          <li key={step.id} ref={live ? activeNode : undefined}>
            {position > 0 && (
              <ArrowDown
                aria-hidden
                className="osdl:ml-5 osdl:h-3.5 osdl:w-3.5 osdl:text-muted-foreground/55"
              />
            )}
            <Button
              variant="ghost"
              onClick={() => select(selected === step.id ? undefined : step.id)}
              aria-expanded={selected === step.id}
              aria-current={live ? "step" : undefined}
              className={`osdl:h-auto osdl:w-full osdl:justify-start osdl:gap-2 osdl:rounded-sm osdl:border osdl:px-2.5 osdl:py-2 osdl:text-left osdl:whitespace-normal ${activeClass}`}
            >
              <span className="osdl:flex osdl:size-7 osdl:shrink-0 osdl:items-center osdl:justify-center osdl:font-mono osdl:text-xs osdl:text-muted-foreground">
                {String(position + 1).padStart(2, "0")}
              </span>
              <span className="osdl:min-w-0 osdl:flex-1 osdl:text-sm osdl:font-medium">
                {step.label || t(`workflow.kind.${step.kind}`)}
              </span>
              {status && (
                <span
                  className={`osdl:shrink-0 ${status === "succeeded" ? "osdl:text-emerald-600 osdl:dark:text-emerald-400" : live ? "osdl:text-primary" : "osdl:text-muted-foreground"}`}
                  title={t(`workflow.status.${status}`)}
                >
                  <Mark
                    className="osdl:size-4"
                    aria-label={t(`workflow.status.${status}`)}
                  />
                </span>
              )}
            </Button>
            {selected === step.id && detail}
          </li>
        );
      })}
    </ol>
  );
}
