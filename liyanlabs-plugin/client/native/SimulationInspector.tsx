import { instrumentName } from "../shared/core/simulationSceneDisplay";
import React from "react";
import { Text, View } from "react-native";
import { instrumentShortcuts } from "../shared/core/instrumentShortcuts";
import { Button } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import { Select, useThemeColors } from "@liyanlabs/plugin-ui";
import type { SimulationEntity } from "../shared/core/simulationWorld";
import { simulationInspectorActions } from "../shared/core/osdlSimulation";
import {
  SimulationActionForm,
  type SimulationActionFormProps,
} from "./SimulationActionForm";
import { simulationStyles as s } from "./simulationStyles";
export function SimulationInspector({
  entity,
  actionName,
  onSelectAction,
  available,
  disabled,
  canOperate,
  feedback,
  onSubmit,
  children,
}: Omit<SimulationActionFormProps, "action"> & {
  entity: SimulationEntity;
  actionName: string;
  onSelectAction: (name: string) => void;
  available: boolean;
  canOperate: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  const [settings, setSettings] = React.useState(false);
  const actions = simulationInspectorActions(entity.device.actions);
  const action =
    actions.find((candidate) => candidate.name === actionName) ?? actions[0];
  const states = entity.modelState?.values ?? {};
  const channels = [...new Set([...entity.conditions, ...Object.keys(states)])];
  const measurements = [
    { key: "temperature", value: entity.temperature, unit: "°C" },
    { key: "targetTemperature", value: entity.targetTemperature, unit: "°C" },
    { key: "speed", value: entity.speed, unit: "rpm" },
  ].filter((item) => item.value !== null);
  if (settings && children)
    return (
      <View style={{ gap: 12 }}>
        <Button variant="secondary" onPress={() => setSettings(false)}>
          {t("capsule.simulation.backToInstrument")}
        </Button>
        <Text style={[s.subtitle, { color: c.text }]}>
          {instrumentName(t, entity)}
        </Text>
        {children}
      </View>
    );
  return (
    <View
      style={s.stack}
      accessibilityLabel={t("capsule.simulation.inspector")}
    >
      <Text style={[s.subtitle, { color: c.text }]}>
        {instrumentName(t, entity)}
      </Text>
      <Text
        style={[s.text, { color: available ? c.success : c.textSecondary }]}
      >
        {t(`capsule.simulation.${available ? "online" : "offline"}`)}
      </Text>
      <View style={s.row}>
        {measurements.map((item) => (
          <Text key={item.key} style={[s.text, { color: c.text }]}>
            {t(`capsule.simulation.${item.key}`)}:{" "}
            {Number(item.value?.toFixed(1))} {item.unit}
          </Text>
        ))}
      </View>
      {entity.valveOpen !== null && (
        <Text style={[s.text, { color: c.text }]}>
          {t(
            `capsule.simulation.${entity.valveOpen ? "valveOpen" : "valveClosed"}`,
          )}
        </Text>
      )}
      {canOperate && (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {instrumentShortcuts(actions).map(({ action, label, params }) => (
              <Button
                fullWidth={false}
                key={label + (params.door ?? "")}
                size="sm"
                variant="secondary"
                disabled={disabled}
                onPress={() => void onSubmit(action, params)}
              >
                {t("capsule.simulation.actions." + label, {
                  defaultValue: label.replaceAll("_", " "),
                  door: t("capsule.simulation.doors." + params.door, {
                    defaultValue: params.door,
                  }),
                })}
              </Button>
            ))}
          </View>
          {action ? (
            <>
              <View pointerEvents={disabled ? "none" : "auto"}>
                <Select
                  label={t("capsule.simulation.selectAction")}
                  value={action.name}
                  onChange={(name) => {
                    if (!disabled) onSelectAction(name);
                  }}
                  options={actions.map((candidate) => ({
                    value: candidate.name,
                    label: t(`capsule.simulation.actions.${candidate.name}`, {
                      defaultValue: candidate.name.replaceAll("_", " "),
                    }),
                  }))}
                />
              </View>
              <SimulationActionForm
                key={action.name}
                action={action}
                disabled={disabled}
                feedback={feedback}
                onSubmit={onSubmit}
              />
            </>
          ) : (
            <Text style={[s.text, { color: c.textSecondary }]}>
              {t("capsule.simulation.noActions")}
            </Text>
          )}
        </>
      )}
      {channels.map((key) => (
        <Text key={key} style={[s.text, { color: c.textSecondary }]}>
          {t("capsule.simulation.conditions." + key, {
            defaultValue: key.replaceAll("_", " "),
          })}{" "}
          ·{" "}
          {states[key] == null
            ? t("capsule.simulation.unknownChannels")
            : t("capsule.simulation.values." + states[key], {
                defaultValue: String(states[key]),
              })}
        </Text>
      ))}
      {children && (
        <Button variant="secondary" onPress={() => setSettings(true)}>
          {t("capsule.simulation.modelSettings")}
        </Button>
      )}
    </View>
  );
}
