import { useState } from "react";
import { View, Text } from "react-native";
import {
  Button,
  Input,
  Pressable,
  Select,
  spacing,
  typography,
  useThemeColors,
} from "@liyanlabs/plugin-ui";
import {
  connectionGuideKey,
  connectionGuides,
  connectionModes,
} from "../shared/connectionPresentation";
import { ConnectionGuide } from "./ConnectionGuide";
import { LaboratoryConnections } from "./LaboratoryConnections";
import { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";
import { useHubOriginDraft } from "../shared/hooks/useHubConfig";
import { HUB_PRESETS } from "../shared/service/hubService";
import { useTranslation } from "react-i18next";
export function RuntimeSettings() {
  const runtime = useRuntimeSettings();
  return (
    <>
      <LaboratoryConnections runtime={runtime} />
      <RuntimeSettingsForm runtime={runtime} />
    </>
  );
}

export function NativeHubSettingsCard({
  runtime,
  defaultOpen = false,
}: {
  runtime: ReturnType<typeof useRuntimeSettings>;
  defaultOpen?: boolean;
}) {
  const { colors } = useThemeColors();
  const { t: translate } = useTranslation();
  const [hubOpen, setHubOpen] = useState(defaultOpen);
  const {
    effectiveOrigin: effectiveHubOrigin,
    defaultOrigin: defaultHubOrigin,
    isCustom: isCustomHub,
    writable,
    draft: hubDraft,
    normalizedDraft: normalizedHubDraft,
    canSave: canSaveHub,
    canReset: canResetHub,
    setDraft: setHubDraft,
    submit: submitHubOrigin,
    reset: resetHubOrigin,
  } = useHubOriginDraft(runtime.hub, runtime.updateHubOrigin, runtime.hubBusy);

  if (!runtime.hub) return null;

  const controlDisabled = runtime.hubBusy || !writable;

  return (
    <View
      testID="native-hub-settings-card"
      style={{
        borderRadius: spacing.md,
        borderWidth: 1,
        borderColor: colors.separator,
        backgroundColor: colors.surface,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: hubOpen }}
        onPress={() => setHubOpen((open) => !open)}
        style={{
          minHeight: 44,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: spacing.sm,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={[typography.bodySemibold, { color: colors.text }]}>
            {translate("app.devicesPanel.labServer.hub.title")}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {effectiveHubOrigin
              ? translate(
                  `app.devicesPanel.labServer.hub.${isCustomHub ? "subtitleCustom" : "subtitleDefault"}`,
                  { origin: effectiveHubOrigin },
                )
              : translate("app.devicesPanel.labServer.hub.subtitleFallback")}
          </Text>
        </View>
        <Text accessible={false} style={{ color: colors.textSecondary }}>
          {hubOpen ? "▴" : "▾"}
        </Text>
      </Pressable>
      {hubOpen && (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.separator,
            padding: spacing.md,
            gap: spacing.sm,
          }}
        >
          {!writable && (
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {translate("app.devicesPanel.labServer.hub.readOnlyHint")}
            </Text>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {defaultHubOrigin ? (
              <Button
                variant={
                  normalizedHubDraft === defaultHubOrigin
                    ? "primary"
                    : "secondary"
                }
                fullWidth={false}
                disabled={controlDisabled}
                onPress={() => setHubDraft(defaultHubOrigin)}
              >
                {translate("app.devicesPanel.labServer.hub.presets.default")}
              </Button>
            ) : null}
            {HUB_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                variant={
                  normalizedHubDraft === preset.origin ? "primary" : "secondary"
                }
                fullWidth={false}
                disabled={controlDisabled}
                onPress={() => setHubDraft(preset.origin)}
              >
                {translate(
                  `app.devicesPanel.labServer.hub.presets.${preset.id}`,
                )}
              </Button>
            ))}
          </View>
          <Input
            editable={!controlDisabled}
            label={translate("app.devicesPanel.labServer.hub.originLabel")}
            value={hubDraft}
            placeholder="https://hub.liyanlabs.com"
            onChangeText={setHubDraft}
          />
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {defaultHubOrigin
              ? `${translate("app.devicesPanel.labServer.hub.originHint")} ${translate("app.devicesPanel.labServer.hub.defaultHint", { origin: defaultHubOrigin })}`
              : translate("app.devicesPanel.labServer.hub.originHint")}
          </Text>
          {runtime.hubError ? (
            <Text accessibilityRole="alert" style={{ color: colors.text }}>
              {translate(
                `app.devicesPanel.labServer.errors.${runtime.hubError}`,
                {
                  defaultValue: runtime.hubError,
                },
              )}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              variant="secondary"
              fullWidth={false}
              disabled={!canResetHub}
              onPress={() => void resetHubOrigin()}
            >
              {translate("app.devicesPanel.labServer.hub.reset")}
            </Button>
            <Button
              fullWidth={false}
              loading={runtime.hubActionState === "loading"}
              disabled={!canSaveHub}
              onPress={() => void submitHubOrigin()}
            >
              {translate(
                `app.devicesPanel.labServer.hub.${runtime.hubActionState === "loading" ? "saving" : runtime.hubActionState === "success" ? "saved" : "save"}`,
              )}
            </Button>
          </View>
        </View>
      )}
    </View>
  );
}

export function RuntimeSettingsForm({
  runtime,
}: {
  runtime: ReturnType<typeof useRuntimeSettings>;
}) {
  const {
      config,
      setConfig,
      setMode,
      remote,
      attached,
      canRepair,
      state,
      busy,
      error,
      act,
      save,
      actionState,
    } = runtime,
    { colors } = useThemeColors(),
    { t: translate } = useTranslation();
  const [advanced, setAdvanced] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const mode =
    config?.connection.mode === "remote" ? config.connection.auth : "local";
  const operation =
    attached && !runtime.dirty ? "runtime.stop" : "runtime.connect";
  const action =
    attached && !runtime.dirty
      ? remote
        ? "disconnect"
        : "stop"
      : remote
        ? "connect"
        : "start";
  const loading =
    attached && !runtime.dirty
      ? remote
        ? "disconnecting"
        : "stopping"
      : remote
        ? "connecting"
        : "starting";
  const success =
    attached && !runtime.dirty
      ? remote
        ? "disconnected"
        : "stopped"
      : remote
        ? "connected"
        : "started";
  return (
    <View
      style={{ gap: 16, width: "100%", maxWidth: 720, alignSelf: "center" }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: colors.text, fontWeight: "600" }}>
          {translate("app.devicesPanel.labServer.connectionTitle")}
        </Text>
        <Text style={{ color: colors.textSecondary }}>
          {state &&
            translate(`app.devicesPanel.labServer.states.${state}`, {
              defaultValue: state,
            })}
        </Text>
      </View>
      {error && (
        <View accessibilityRole="alert" style={{ gap: 8 }}>
          {runtime.failure?.failureResult === "unconfirmed" && (
            <Text style={{ color: colors.text }}>
              {translate("app.devicesPanel.labServer.outputUnconfirmed")}
            </Text>
          )}
          <Text style={{ color: colors.text }}>
            {translate(`app.devicesPanel.labServer.errors.${error}`, {
              defaultValue: error,
            })}
          </Text>
        </View>
      )}
      {canRepair && (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.textSecondary }}>
            {translate("app.devicesPanel.labServer.repairHint")}
          </Text>
          <Button
            loading={actionState("runtime.pair") === "loading"}
            disabled={busy}
            onPress={() => void save("runtime.pair")}
          >
            {translate(
              `app.devicesPanel.labServer.${actionState("runtime.pair") === "loading" ? "pairing" : "repair"}`,
            )}
          </Button>
        </View>
      )}
      {runtime.authorization && !canRepair && (
        <Text style={{ color: colors.textSecondary }}>
          {translate("app.devicesPanel.labServer.authorizationDetails", {
            lab: runtime.authorization.lab_id,
            access: runtime.authorization.access
              ? translate(
                  `app.devicesPanel.labServer.access.${runtime.authorization.access}`,
                )
              : translate("app.devicesPanel.labServer.accountMode"),
            expiry: new Date(
              runtime.authorization.expires_at * 1000,
            ).toLocaleString(),
          })}
        </Text>
      )}
      {config && (
        <>
          <Select
            label={translate("app.devicesPanel.labServer.modeLabel")}
            value={mode}
            disabled={busy}
            options={connectionModes.map(({ value, label }) => ({
              value,
              label: translate(`app.devicesPanel.labServer.${label}`),
            }))}
            onChange={setMode}
          />
          {config.connection.mode === "remote" ? (
            <>
              <Input
                editable={!busy}
                label={translate("app.devicesPanel.labServer.remoteEndpoint")}
                value={config.connection.endpoint}
                placeholder="100.64.0.9:50051"
                onChangeText={(endpoint) => {
                  if (config.connection.mode === "remote")
                    setConfig({
                      ...config,
                      connection: { ...config.connection, endpoint },
                    });
                }}
              />
            </>
          ) : advanced ? (
            <>
              <Input
                editable={!busy}
                label={translate("app.devicesPanel.labServer.registryLabel")}
                value={config.registry_path}
                onChangeText={(registry_path) =>
                  setConfig({ ...config, registry_path })
                }
              />
              <Input
                editable={!busy}
                label={translate("app.devicesPanel.labServer.configLabel")}
                value={config.config_path ?? ""}
                onChangeText={(config_path) =>
                  setConfig({ ...config, config_path: config_path || null })
                }
              />
              <Input
                editable={!busy}
                label={translate(
                  "app.devicesPanel.labServer.portsLabel",
                  "Gateway ports",
                )}
                value={config.espnow_gateway_ports.join(", ")}
                onChangeText={(value) =>
                  setConfig({
                    ...config,
                    espnow_gateway_ports: value
                      .split(",")
                      .map((portItem) => portItem.trim()),
                  })
                }
              />
            </>
          ) : null}
        </>
      )}
      {config && !remote && (
        <Button variant="secondary" onPress={() => setAdvanced(!advanced)}>
          {translate("app.devicesPanel.labServer.advancedHardware")}
        </Button>
      )}
      {config && (
        <View
          style={{
            borderRadius: spacing.md,
            borderWidth: 1,
            borderColor: colors.separator,
            backgroundColor: colors.surface,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: helpOpen }}
            onPress={() => setHelpOpen((open) => !open)}
            style={{
              minHeight: 44,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: spacing.sm,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={[typography.bodySemibold, { color: colors.text }]}>
                {translate("app.devicesPanel.labServer.connectionHelp")}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {translate(
                  `${connectionGuideKey}.${connectionGuides[mode].key}.title`,
                )}
              </Text>
            </View>
            <Text accessible={false} style={{ color: colors.textSecondary }}>
              {helpOpen ? "▴" : "▾"}
            </Text>
          </Pressable>
          {helpOpen && (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: colors.separator,
                padding: spacing.md,
              }}
            >
              <ConnectionGuide mode={mode} />
            </View>
          )}
        </View>
      )}
      {!canRepair && (
        <Button
          loading={actionState(operation) === "loading"}
          disabled={busy || !config}
          onPress={() =>
            void (operation === "runtime.connect" ? save() : act(operation))
          }
        >
          {translate(
            `app.devicesPanel.labServer.${actionState(operation) === "loading" ? loading : actionState(operation) === "success" ? success : action}`,
          )}
        </Button>
      )}
      {runtime.hub && <NativeHubSettingsCard runtime={runtime} />}
    </View>
  );
}
