import { View, Text, Image } from "react-native";
import { Button, Input, Pressable, useThemeColors } from "@liyanlabs/plugin-ui";
import { useTranslation } from "react-i18next";
import {
  laboratoryIcons,
  type SavedLaboratoryConnection,
} from "../shared/contract";
import { useLaboratoryProfile } from "../shared/hooks/useLaboratoryProfile";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import type { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";
import { LaboratoryCustomIconBadge } from "./LaboratoryCustomIconBadge";
import { NativeHubSettingsCard } from "./RuntimeSettings";

export function LaboratorySettings({
  runtime,
  onDeleteProfile,
}: {
  runtime: ReturnType<typeof useRuntimeSettings>;
  onDeleteProfile?: (profile: SavedLaboratoryConnection) => void;
}) {
  const { t: translate } = useTranslation();
  const { colors } = useThemeColors();
  const access = useOpenSDLAccess();
  const profile = useLaboratoryProfile(runtime);
  const lab = "app.devicesPanel.labServer";
  const labels = "app.devicesPanel.profile";
  const disconnectState = runtime.actionState("runtime.stop");
  const endpoint =
    runtime.config?.connection.mode === "remote"
      ? runtime.config.connection.endpoint
      : undefined;
  const selectedConnection = runtime.selectedConnection;
  const canDeleteProfile = Boolean(
    selectedConnection && !selectedConnection.adopted && onDeleteProfile,
  );
  const showMembers =
    runtime.hasPhysical || runtime.remote || profile.members.length > 0;

  return (
    <View
      style={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 12 }}
    >
      <View
        style={{
          padding: 16,
          borderWidth: 1,
          borderColor: colors.separatorStrong,
          borderRadius: 12,
          gap: 12,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ color: colors.text, fontWeight: "600" }}
        >
          {translate(`${labels}.details`)}
        </Text>
        {!runtime.laboratory ? (
          <Text style={{ color: colors.textSecondary }}>
            {translate(`${labels}.unavailable`)}
          </Text>
        ) : (
          <>
            {!profile.editable && (
              <Text style={{ color: colors.textSecondary }}>
                {translate(`${labels}.readOnly`)}
              </Text>
            )}
            <View style={{ gap: 6 }}>
              <Text
                style={{ color: colors.text, fontSize: 13, fontWeight: "500" }}
              >
                {translate(`${labels}.icon`)}
              </Text>
              <LaboratoryCustomIconBadge icon={profile.icon} />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {laboratoryIcons.map((item) => {
                  const selected = profile.icon === item;
                  return (
                    <Pressable
                      key={item}
                      accessibilityRole="radio"
                      accessibilityState={{
                        checked: selected,
                        disabled: !profile.editable || runtime.busy,
                      }}
                      disabled={!profile.editable || runtime.busy}
                      onPress={() => profile.edit("icon", item)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: selected
                          ? colors.accent
                          : colors.separatorStrong,
                      }}
                    >
                      <Text
                        style={{
                          color: selected
                            ? colors.accent
                            : colors.textSecondary,
                          fontSize: 12,
                        }}
                      >
                        {translate(`${labels}.icons.${item}`)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <Input
              label={translate(`${labels}.name`)}
              value={profile.name}
              editable={profile.editable && !runtime.busy}
              error={
                profile.nameInvalid
                  ? translate(`${labels}.invalidName`)
                  : undefined
              }
              onChangeText={(value) => profile.edit("name", value)}
            />
            <Input
              label={translate(`${labels}.description`)}
              value={profile.description}
              editable={profile.editable && !runtime.busy}
              multiline
              inputStyle={{
                minHeight: 84,
                textAlignVertical: "top",
                paddingVertical: 8,
              }}
              error={
                profile.descriptionInvalid
                  ? translate(`${labels}.invalidDescription`)
                  : undefined
              }
              onChangeText={(value) => profile.edit("description", value)}
            />
            {profile.profileError && (
              <Text accessibilityRole="alert" style={{ color: colors.error }}>
                {translate(`${labels}.${profile.profileError}`)}
              </Text>
            )}
            {profile.editable && (
              <>
                {profile.reload && (
                  <Button
                    variant="secondary"
                    disabled={runtime.busy}
                    loading={profile.readState === "loading"}
                    onPress={() => void profile.reload?.()}
                  >
                    {translate(`${labels}.reload`)}
                  </Button>
                )}
                <Button
                  disabled={!profile.canSave}
                  loading={profile.saveState === "loading"}
                  onPress={() => void profile.save()}
                >
                  {translate(
                    `${labels}.${profile.saveState === "success" ? "saved" : "save"}`,
                  )}
                </Button>
              </>
            )}
          </>
        )}
      </View>
      {showMembers && (
        <View
          style={{
            padding: 16,
            borderWidth: 1,
            borderColor: colors.separatorStrong,
            borderRadius: 12,
            gap: 12,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ color: colors.text, fontWeight: "600" }}
          >
            {translate(`${labels}.members`)}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
            {translate(`${labels}.membersHint`)}
          </Text>
          {profile.members.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {translate(`${labels}.membersEmpty`)}
            </Text>
          ) : (
            profile.members.map((member) => (
              <View
                key={member.subject}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  paddingVertical: 6,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    flex: 1,
                  }}
                >
                  {member.avatar_url ? (
                    <Image
                      source={{ uri: member.avatar_url }}
                      style={{ width: 32, height: 32, borderRadius: 16 }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 16,
                        backgroundColor: colors.surfaceRaised,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ color: colors.text, fontWeight: "600" }}>
                        {[
                          ...(member.username || member.subject),
                        ][0]?.toUpperCase() ?? "U"}
                      </Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.text, fontWeight: "500" }}
                    >
                      {member.username || member.subject}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.textSecondary, fontSize: 12 }}
                    >
                      {translate(`${labels}.roles.${member.role}`)} ·{" "}
                      {translate(
                        `${labels}.${member.online ? "memberOnline" : "memberOffline"}`,
                      )}
                    </Text>
                  </View>
                </View>
              </View>
            ))
          )}
        </View>
      )}
      {access.canConfigureRuntime && runtime.hub && (
        <NativeHubSettingsCard runtime={runtime} defaultOpen />
      )}
      {access.canConfigureRuntime && (
        <View
          style={{
            padding: 16,
            borderWidth: 1,
            borderColor: colors.separatorStrong,
            borderRadius: 12,
            gap: 12,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ color: colors.text, fontWeight: "600" }}
          >
            {translate(`${labels}.connection`)}
          </Text>
          <Text selectable style={{ color: colors.textSecondary }}>
            {endpoint ?? translate(`${lab}.localMode`)}
          </Text>
          {disconnectState === "error" && (
            <Text accessibilityRole="alert" style={{ color: colors.error }}>
              {translate(`${lab}.errors.${runtime.error}`, {
                defaultValue: translate(`${labels}.disconnectFailed`),
              })}
            </Text>
          )}
          <Button
            variant="danger"
            disabled={runtime.busy}
            loading={disconnectState === "loading"}
            onPress={() => void runtime.act("runtime.stop")}
          >
            {translate(`${lab}.${runtime.remote ? "disconnect" : "stop"}`)}
          </Button>
          {canDeleteProfile && selectedConnection && (
            <Button
              variant="danger"
              disabled={runtime.busy}
              onPress={() => onDeleteProfile?.(selectedConnection)}
            >
              {translate("laboratories.deleteProfileAction")}
            </Button>
          )}
          {selectedConnection?.adopted && (
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {translate("laboratories.adoptedHint")}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
