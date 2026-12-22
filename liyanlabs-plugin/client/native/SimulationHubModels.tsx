import React from "react";
import { Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button, Select, useThemeColors } from "@liyanlabs/plugin-ui";
import {
  useSimulationHubAssets,
  type SimulationHubModelsProps,
} from "../shared/hooks/useSimulationHubAssets";
import { simulationStyles as s } from "./simulationStyles";

export function SimulationHubModels(props: SimulationHubModelsProps) {
  const picker = useSimulationHubAssets(props);
  const { t } = useTranslation();
  const { colors: c } = useThemeColors();
  return (
    <View style={{ gap: 8 }}>
      <Text style={[s.subtitle, { color: c.text }]}>
        {t("capsule.simulation.hubModel")}
      </Text>
      <Text style={[s.text, { color: c.textSecondary }]}>
        {t("capsule.simulation.boundModel")}: {picker.current}
      </Text>
      <TextInput
        accessibilityLabel={t("capsule.simulation.searchHubModels")}
        placeholder={t("capsule.simulation.searchHubModels")}
        placeholderTextColor={c.textTertiary}
        value={picker.search}
        onChangeText={picker.setSearch}
        style={[s.input, { color: c.text, borderColor: c.separator }]}
      />
      {picker.query.isLoading && (
        <Text style={[s.text, { color: c.textSecondary }]}>
          {t("capsule.simulation.modelLoading")}
        </Text>
      )}
      {picker.query.isError && (
        <>
          <Text accessibilityRole="alert" style={[s.text, { color: c.error }]}>
            {t("capsule.simulation.hubLoadFailed")}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            onPress={() => void picker.query.refetch()}
          >
            {t("capsule.simulation.retryHub")}
          </Button>
        </>
      )}
      {!picker.query.isLoading &&
        !picker.query.isError &&
        !picker.hasAssets && (
          <Text style={[s.text, { color: c.textSecondary }]}>
            {t("capsule.simulation.hubEmpty")}
          </Text>
        )}
      <View
        pointerEvents={
          props.disabled || picker.state === "loading" ? "none" : "auto"
        }
      >
        <Select
          label={t("capsule.simulation.selectHubModel")}
          value={picker.key}
          options={picker.options}
          onChange={picker.select}
        />
      </View>
      <Button
        disabled={!picker.canApply}
        loading={picker.state === "loading"}
        onPress={() => void picker.apply()}
      >
        {t(
          `capsule.simulation.${picker.state === "success" ? (picker.restoring ? "commandSent" : "modelApplied") : picker.state === "error" ? "tryAgain" : picker.restoring ? "restoreSavedPreview" : "applyHubModel"}`,
        )}
      </Button>
      {picker.state === "error" && (
        <Text accessibilityRole="alert" style={[s.text, { color: c.error }]}>
          {t("capsule.simulation.assetFailed")}
        </Text>
      )}
    </View>
  );
}
