import { useId, useState } from "react";
import {
  Button,
  FieldGroup,
  Input,
  StatefulButton,
  Textarea,
} from "@liyanlabs/plugin-ui";
import { Trash2, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  LaboratoryMember,
  SavedLaboratoryConnection,
} from "../shared/contract";
import { useLaboratoryProfile } from "../shared/hooks/useLaboratoryProfile";
import { useOpenSDLAccess } from "../shared/hooks/useOpenSDLAccess";
import type { useRuntimeSettings } from "../shared/hooks/useRuntimeSettings";
import { LaboratoryIconPicker } from "./LaboratoryIconPicker";
import { HubSettingsCard } from "./RuntimeSettings";

function MemberAvatar({ member }: { member: LaboratoryMember }) {
  const [failed, setFailed] = useState(false);
  const label = (member.username || member.subject).trim();
  const initial = [...label][0]?.toUpperCase() ?? "U";
  return (
    <span className="osdl:relative osdl:inline-flex osdl:size-9 osdl:shrink-0 osdl:items-center osdl:justify-center osdl:rounded-full osdl:bg-muted osdl:text-xs osdl:font-semibold">
      {member.avatar_url && !failed ? (
        <img
          src={member.avatar_url}
          alt=""
          className="osdl:size-9 osdl:rounded-full osdl:object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
      <span
        aria-hidden="true"
        className={`osdl:absolute osdl:-right-0.5 osdl:-bottom-0.5 osdl:size-2.5 osdl:rounded-full osdl:ring-2 osdl:ring-card ${
          member.online ? "osdl:bg-emerald-500" : "osdl:bg-muted-foreground/40"
        }`}
      />
    </span>
  );
}

export function LaboratorySettings({
  runtime,
  onDeleteProfile,
}: {
  runtime: ReturnType<typeof useRuntimeSettings>;
  onDeleteProfile?: (profile: SavedLaboratoryConnection) => void;
}) {
  const { t } = useTranslation();
  const access = useOpenSDLAccess();
  const profile = useLaboratoryProfile(runtime);
  const fieldId = useId();
  const lab = "app.devicesPanel.labServer";
  const labels = "app.devicesPanel.profile";
  const disconnectState = runtime.actionState("runtime.stop");
  const disconnect = runtime.remote ? "disconnect" : "stop";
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
    <div
      data-slot="laboratory-settings"
      className="osdl:mx-auto osdl:w-full osdl:max-w-7xl osdl:px-4 osdl:py-5 osdl:@[760px]/laboratory:px-6"
    >
      <div className="osdl:grid osdl:max-w-3xl osdl:gap-4">
        <section className="osdl:space-y-4 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:p-4 osdl:@[760px]/laboratory:p-5">
          <h2 className="osdl:text-base osdl:font-semibold">
            {t(`${labels}.details`)}
          </h2>
          {!runtime.laboratory ? (
            <p className="osdl:text-sm osdl:text-muted-foreground">
              {t(`${labels}.unavailable`)}
            </p>
          ) : (
            <form
              className="osdl:space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void profile.save();
              }}
            >
              {!profile.editable && (
                <p className="osdl:text-sm osdl:text-muted-foreground">
                  {t(`${labels}.readOnly`)}
                </p>
              )}
              <FieldGroup label={t(`${labels}.icon`)}>
                <LaboratoryIconPicker
                  value={profile.icon}
                  label={t(`${labels}.icon`)}
                  tone="neutral"
                  size="md"
                  disabled={!profile.editable || runtime.busy}
                  onChange={(nextIcon) => profile.edit("icon", nextIcon)}
                />
              </FieldGroup>
              <FieldGroup
                label={t(`${labels}.name`)}
                htmlFor={`${fieldId}-name`}
                hintId={`${fieldId}-name-error`}
                hint={
                  profile.nameInvalid ? t(`${labels}.invalidName`) : undefined
                }
              >
                <Input
                  id={`${fieldId}-name`}
                  value={profile.name}
                  readOnly={!profile.editable}
                  disabled={runtime.busy}
                  aria-invalid={profile.nameInvalid}
                  aria-describedby={
                    profile.nameInvalid ? `${fieldId}-name-error` : undefined
                  }
                  onChange={(event) => profile.edit("name", event.target.value)}
                />
              </FieldGroup>
              <FieldGroup
                label={t(`${labels}.description`)}
                htmlFor={`${fieldId}-description`}
                hintId={`${fieldId}-description-error`}
                hint={
                  profile.descriptionInvalid
                    ? t(`${labels}.invalidDescription`)
                    : undefined
                }
              >
                <Textarea
                  id={`${fieldId}-description`}
                  rows={4}
                  value={profile.description}
                  readOnly={!profile.editable}
                  disabled={runtime.busy}
                  aria-invalid={profile.descriptionInvalid}
                  aria-describedby={
                    profile.descriptionInvalid
                      ? `${fieldId}-description-error`
                      : undefined
                  }
                  onChange={(event) =>
                    profile.edit("description", event.target.value)
                  }
                />
              </FieldGroup>
              {profile.profileError && (
                <p role="alert" className="osdl:text-sm osdl:text-destructive">
                  {t(`${labels}.${profile.profileError}`)}
                </p>
              )}
              {profile.editable && (
                <div className="osdl:flex osdl:flex-wrap osdl:justify-end osdl:gap-2">
                  {profile.reload && (
                    <StatefulButton
                      type="button"
                      variant="outline"
                      state={profile.readState}
                      loadingText={t(`${labels}.reloading`)}
                      errorText={t("common.tryAgain")}
                      disabled={runtime.busy}
                      onClick={() => void profile.reload?.()}
                    >
                      {t(`${labels}.reload`)}
                    </StatefulButton>
                  )}
                  <StatefulButton
                    type="submit"
                    state={profile.saveState}
                    loadingText={t(`${labels}.saving`)}
                    successText={t(`${labels}.saved`)}
                    errorText={t("common.tryAgain")}
                    disabled={!profile.canSave}
                  >
                    {t(`${labels}.save`)}
                  </StatefulButton>
                </div>
              )}
            </form>
          )}
        </section>
        {showMembers && (
          <section
            data-slot="laboratory-members"
            className="osdl:space-y-4 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:p-4 osdl:@[760px]/laboratory:p-5"
          >
            <div className="osdl:space-y-1">
              <div className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-2">
                <h2 className="osdl:text-base osdl:font-semibold">
                  {t(`${labels}.members`)}
                </h2>
                {profile.members.length > 0 && (
                  <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-1.5 osdl:py-0.5 osdl:font-mono osdl:text-xs osdl:font-medium osdl:text-muted-foreground osdl:tabular-nums">
                    {profile.members.length}
                  </span>
                )}
              </div>
              <p className="osdl:text-sm osdl:text-muted-foreground">
                {t(`${labels}.membersHint`)}
              </p>
            </div>
            {profile.members.length === 0 ? (
              <p className="osdl:text-sm osdl:text-muted-foreground">
                {t(`${labels}.membersEmpty`)}
              </p>
            ) : (
              <ul className="osdl:divide-y osdl:divide-border osdl:rounded-sm osdl:border osdl:border-border">
                {profile.members.map((member) => (
                  <li
                    key={member.subject}
                    data-member-subject={member.subject}
                    className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3 osdl:px-3.5 osdl:py-2.5"
                  >
                    <div className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-3">
                      <MemberAvatar member={member} />
                      <div className="osdl:min-w-0">
                        <p className="osdl:truncate osdl:text-sm osdl:font-medium">
                          {member.username || member.subject}
                        </p>
                        {member.username &&
                          member.username !== member.subject && (
                            <p className="osdl:truncate osdl:font-mono osdl:text-xs osdl:text-muted-foreground">
                              {member.subject}
                            </p>
                          )}
                      </div>
                    </div>
                    <div className="osdl:flex osdl:items-center osdl:gap-2">
                      <span className="osdl:rounded-[3px] osdl:bg-muted osdl:px-2 osdl:py-0.5 osdl:text-xs osdl:font-medium">
                        {t(`${labels}.roles.${member.role}`)}
                      </span>
                      <span
                        className={`osdl:rounded-[3px] osdl:px-2 osdl:py-0.5 osdl:text-xs ${
                          member.online
                            ? "osdl:bg-emerald-500/15 osdl:text-emerald-600 osdl:dark:text-emerald-400"
                            : "osdl:bg-muted osdl:text-muted-foreground"
                        }`}
                      >
                        {t(
                          `${labels}.${member.online ? "memberOnline" : "memberOffline"}`,
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {access.canConfigureRuntime && runtime.hub && (
          <section
            data-slot="laboratory-hub-settings"
            className="osdl:rounded-sm osdl:bg-card"
          >
            <HubSettingsCard runtime={runtime} defaultOpen />
          </section>
        )}
        {access.canConfigureRuntime && (
          <section className="osdl:space-y-4 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:p-4 osdl:@[760px]/laboratory:p-5">
          <div className="osdl:space-y-1">
            <h2 className="osdl:text-base osdl:font-semibold">
              {t(`${labels}.connection`)}
            </h2>
            <p className="osdl:text-sm osdl:text-muted-foreground osdl:wrap-anywhere">
              {endpoint ?? t(`${lab}.localMode`)}
            </p>
          </div>
          {disconnectState === "error" && (
            <p role="alert" className="osdl:text-sm osdl:text-destructive">
              {t(`${lab}.errors.${runtime.error}`, {
                defaultValue: t(`${labels}.disconnectFailed`),
              })}
            </p>
          )}
          <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
            <StatefulButton
              icon={<Unplug aria-hidden="true" />}
              variant="outline"
              state={disconnectState}
              loadingText={t(
                `${lab}.${runtime.remote ? "disconnecting" : "stopping"}`,
              )}
              successText={t(
                `${lab}.${runtime.remote ? "disconnected" : "stopped"}`,
              )}
              errorText={t("common.tryAgain")}
              disabled={runtime.busy}
              onClick={() => void runtime.act("runtime.stop")}
            >
              {t(`${lab}.${disconnect}`)}
            </StatefulButton>
            {canDeleteProfile && selectedConnection && (
              <Button
                type="button"
                variant="destructive"
                disabled={runtime.busy}
                onClick={() => onDeleteProfile?.(selectedConnection)}
              >
                <Trash2 aria-hidden="true" className="osdl:size-4" />
                {t("laboratories.deleteProfileAction")}
              </Button>
            )}
          </div>
            {selectedConnection?.adopted && (
              <p className="osdl:text-xs osdl:text-muted-foreground">
                {t("laboratories.adoptedHint")}
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
