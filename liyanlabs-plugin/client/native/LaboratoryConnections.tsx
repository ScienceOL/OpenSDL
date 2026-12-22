import { View } from "react-native";
import { Button, Select } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import type { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";
import { savedConnectionOptions } from "../shared/translations";

export function LaboratoryConnections({
  runtime,
}: {
  runtime: ReturnType<typeof useRuntimeSettings>;
}) {
  const { t } = useTranslation();
  const { addingConnection, busy, connections, inspectionStale } = runtime;
  if (!connections.length) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 8,
        padding: 12,
      }}
    >
      <Select
        label={t("connections.label")}
        value={runtime.selectedProfileId ?? ""}
        options={savedConnectionOptions(connections, t)}
        style={{ flex: 1, minWidth: 0 }}
        disabled={busy || inspectionStale}
        onChange={(id) => {
          const profile = connections.find((candidate) => candidate.id === id);
          if (profile) void runtime.selectConnection(profile);
        }}
      />
      <Button
        variant="secondary"
        fullWidth={false}
        size="sm"
        disabled={busy || (!addingConnection && inspectionStale)}
        onPress={
          addingConnection
            ? runtime.cancelAddConnection
            : runtime.beginAddConnection
        }
      >
        {t(addingConnection ? "connections.cancel" : "connections.add")}
      </Button>
    </View>
  );
}
