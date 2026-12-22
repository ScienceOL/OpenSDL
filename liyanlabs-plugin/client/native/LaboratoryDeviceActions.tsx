import { useState } from "react";
import { Text, View } from "react-native";
import { Button, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { laboratoryActionLayout } from "../shared/core/pipettingControls";
import type { useSimulationWorld } from "../shared/hooks/useSimulationWorld";
import { SimulationActionForm } from "./SimulationActionForm";

export function LaboratoryDeviceActions({
  online,
  layout: { primary, additional },
  world,
}: {
  online: boolean;
  layout: ReturnType<typeof laboratoryActionLayout>;
  world: Pick<
    ReturnType<typeof useSimulationWorld>,
    | "available"
    | "command"
    | "dispatchAction"
    | "feedback"
    | "selectAction"
    | "selectedActionName"
  >;
}) {
  const { t } = useTranslation();
  const { colors } = useThemeColors();
  const [advanced, setAdvanced] = useState(false);
  const grouped = primary.length > 0;
  const disabled = !world.available || !online || world.command.isPending;
  const label = (key: string) => t(`app.devicesPanel.pipetting.${key}`);
  const action =
    additional.find(
      (candidate) => candidate.name === world.selectedActionName,
    ) ?? additional[0];
  const editor = {
    disabled,
    feedback: world.feedback,
    onSubmit: world.dispatchAction,
  };

  return (
    <View style={{ gap: 12 }}>
      {primary.map((group) => {
        const selected = group.controls.find(
          (control) =>
            !control.compact &&
            control.action.name === world.selectedActionName,
        );
        return (
          <View
            key={group.label}
            style={{
              gap: 8,
              padding: 12,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.separator,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{ color: colors.text, fontWeight: "600" }}
            >
              {label(group.label)}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {group.controls.map(({ action, label: key, compact }) =>
                compact ? (
                  <SimulationActionForm
                    key={action.name}
                    action={action}
                    compact
                    destructive={key === "stop"}
                    submitLabel={label(key)}
                    {...editor}
                  />
                ) : (
                  <Button
                    key={action.name}
                    size="sm"
                    fullWidth={false}
                    variant={
                      selected?.action.name === action.name
                        ? "primary"
                        : "secondary"
                    }
                    disabled={disabled}
                    onPress={() => world.selectAction(action.name)}
                  >
                    {label(key)}
                  </Button>
                ),
              )}
            </View>
            {selected && (
              <SimulationActionForm
                key={selected.action.name}
                action={selected.action}
                destructive={selected.label === "stop"}
                {...editor}
              />
            )}
          </View>
        );
      })}
      {grouped && action && (
        <Button
          size="sm"
          variant="ghost"
          onPress={() => setAdvanced(!advanced)}
        >
          {t(
            advanced
              ? "app.devicesPanel.pipetting.hideAdvanced"
              : "app.devicesPanel.moreActions",
          )}
        </Button>
      )}
      {action && (!grouped || advanced) && (
        <View style={{ gap: 8 }}>
          <Select
            label={t("capsule.simulation.selectAction")}
            value={action.name}
            disabled={disabled}
            options={additional.map((candidate) => ({
              value: candidate.name,
              label: t(`capsule.simulation.actions.${candidate.name}`, {
                defaultValue: candidate.name.replaceAll("_", " "),
              }),
            }))}
            onChange={world.selectAction}
          />
          <SimulationActionForm key={action.name} action={action} {...editor} />
        </View>
      )}
    </View>
  );
}
