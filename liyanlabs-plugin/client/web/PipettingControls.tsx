import { Button } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { PipettingControlGroup } from "../shared/core/pipettingControls";
import type { useSimulationWorld } from "../shared/hooks/useSimulationWorld";
import { SimulationActionForm } from "./simulation/SimulationActionForm";

export function PipettingControls({
  groups,
  world,
  disabled,
}: {
  groups: PipettingControlGroup[];
  world: Pick<
    ReturnType<typeof useSimulationWorld>,
    "dispatchAction" | "feedback" | "selectAction" | "selectedActionName"
  >;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const label = (key: string) => t(`app.devicesPanel.pipetting.${key}`);
  return (
    <div className="osdl:space-y-3">
      {groups.map((group) => {
        const selected = group.controls.find(
          (control) =>
            !control.compact &&
            control.action.name === world.selectedActionName,
        );
        return (
          <section
            key={group.label}
            aria-label={label(group.label)}
            className="osdl:space-y-3 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:p-3"
          >
            <h3 className="osdl:text-sm osdl:font-medium">
              {label(group.label)}
            </h3>
            <div className="osdl:flex osdl:flex-wrap osdl:items-start osdl:gap-2">
              {group.controls.map(({ action, label: key, compact }) =>
                compact ? (
                  <SimulationActionForm
                    key={action.name}
                    action={action}
                    compact
                    destructive={key === "stop"}
                    submitLabel={label(key)}
                    disabled={disabled}
                    feedback={world.feedback}
                    onSubmit={world.dispatchAction}
                  />
                ) : (
                  <Button
                    key={action.name}
                    type="button"
                    size="sm"
                    variant={
                      selected?.action.name === action.name
                        ? "secondary"
                        : "outline"
                    }
                    aria-pressed={selected?.action.name === action.name}
                    disabled={disabled}
                    onClick={() => world.selectAction(action.name)}
                  >
                    {label(key)}
                  </Button>
                ),
              )}
            </div>
            {selected && (
              <div className="osdl:border-t osdl:border-border osdl:pt-3">
                <SimulationActionForm
                  key={selected.action.name}
                  action={selected.action}
                  destructive={selected.label === "stop"}
                  submitLabel={label(selected.label)}
                  disabled={disabled}
                  feedback={world.feedback}
                  onSubmit={world.dispatchAction}
                />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
