import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  Globe,
  KeyRound,
  Link2,
  LoaderCircle,
  Monitor,
  Network,
  RotateCcw,
  Settings2,
  Unplug,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import {
  Button,
  StatefulButton,
  Input,
  FieldGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@liyanlabs/plugin-ui";
import { HUB_PRESETS } from "../shared/service/hubService";
import { useHubOriginDraft } from "../shared/hooks/useHubConfig";
import {
  connectionGuideKey,
  connectionGuides,
  connectionModes,
  type ConnectionMode,
} from "../shared/connectionPresentation";
import openSdlIcon from "../../assets/icon.png";
import {
  AnimatedTabs,
  AnimatedTabsContent,
  AnimatedTabsList,
  AnimatedTabsTrigger,
} from "./AnimatedTabs";
import { ConnectionGuide } from "./ConnectionGuide";
import {
  useRuntimeSettings,
  type RuntimeConfig,
} from "../shared/hooks/useRuntimeSettings";
import { savedConnectionOptions } from "../shared/translations";

const lab = "app.devicesPanel.labServer";

const modeIcons: Record<ConnectionMode, LucideIcon> = {
  account: UserRound,
  public_key: KeyRound,
  local: Monitor,
};

type Runtime = ReturnType<typeof useRuntimeSettings>;

export function RuntimeSettings() {
  const runtime = useRuntimeSettings();
  return (
    <>
      <RuntimeConnectionBar runtime={runtime} />
      <RuntimeSettingsForm runtime={runtime} />
    </>
  );
}

function RuntimeConnectionBar({ runtime }: { runtime: Runtime }) {
  const { t: translate } = useTranslation();
  const { addingConnection, busy, connections, inspectionStale } = runtime;
  if (!connections.length) return null;
  return (
    <div className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3 osdl:border-b osdl:border-border osdl:bg-muted/30 osdl:px-5 osdl:py-3">
      <div className="osdl:flex osdl:min-w-0 osdl:flex-1 osdl:flex-wrap osdl:items-center osdl:gap-3">
        <span className="osdl:shrink-0 osdl:text-xs osdl:font-medium osdl:text-muted-foreground">
          {translate("connections.label")}
        </span>
        <Select
          value={runtime.selectedProfileId ?? ""}
          disabled={busy || inspectionStale}
          onValueChange={(profileId) => {
            const profile = connections.find(
              (candidate) => candidate.id === profileId,
            );
            if (profile) void runtime.selectConnection(profile);
          }}
        >
          <SelectTrigger
            aria-label={translate("connections.label")}
            className="osdl:min-w-[220px] osdl:max-w-md osdl:flex-1 osdl:bg-background"
          >
            <SelectValue placeholder={translate("connections.label")} />
          </SelectTrigger>
          <SelectContent>
            {savedConnectionOptions(connections, translate).map(
              ({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
      </div>
      {addingConnection ? (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={runtime.cancelAddConnection}
        >
          {translate("connections.cancel")}
        </Button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={busy || inspectionStale}
          onClick={runtime.beginAddConnection}
        >
          {translate("connections.add")}
        </Button>
      )}
    </div>
  );
}

export function RuntimeSettingsForm({ runtime }: { runtime: Runtime }) {
  const {
    config,
    remote,
    attached,
    canRepair,
    state,
    busy,
    error,
    act,
    save,
    actionState,
  } = runtime;
  const { t } = useTranslation();
  const methodId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const helpId = `${methodId}-help`;
  const repairHintId = `${methodId}-repair`;
  const disconnecting = attached && !runtime.dirty;
  const operation = disconnecting ? "runtime.stop" : "runtime.connect";
  const [action, loading, success, ActionIcon] = remote
    ? disconnecting
      ? (["disconnect", "disconnecting", "disconnected", Unplug] as const)
      : (["connect", "connecting", "connected", ArrowRight] as const)
    : disconnecting
      ? (["stop", "stopping", "stopped", Unplug] as const)
      : (["start", "starting", "started", ArrowRight] as const);
  const StatusIcon = state === "running" ? Link2 : error ? CircleAlert : Unplug;
  const statusTone =
    state === "running" && !error
      ? "osdl:border osdl:border-emerald-500/30 osdl:bg-emerald-500/10 osdl:text-emerald-600 osdl:dark:text-emerald-400"
      : error
        ? "osdl:border osdl:border-destructive/30 osdl:bg-destructive/10 osdl:text-destructive"
        : "osdl:border osdl:border-border osdl:bg-muted osdl:text-muted-foreground";
  const mode =
    config?.connection.mode === "remote" ? config.connection.auth : "local";

  return (
    <section className="osdl:@container/connection osdl:w-full osdl:min-w-0 osdl:text-foreground">
      <header className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-3 osdl:border-b osdl:border-border osdl:px-5 osdl:py-4">
        <div className="osdl:flex osdl:items-center osdl:gap-3">
          <span className="osdl:grid osdl:size-11 osdl:shrink-0 osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-border osdl:bg-background/80">
            <img src={openSdlIcon} alt="OpenSDL" className="osdl:size-8" />
          </span>
          <div className="osdl:min-w-0 osdl:space-y-0.5">
            <h2 className="osdl:text-base osdl:font-semibold">
              {t(`${lab}.connectionTitle`)}
            </h2>
            <p className="osdl:truncate osdl:text-xs osdl:text-muted-foreground">
              {runtime.laboratory?.name?.trim() || t(`${lab}.connectHint`)}
            </p>
          </div>
        </div>
        {state && !busy && (
          <span
            role="status"
            className={`osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:px-2 osdl:py-1 osdl:text-xs osdl:font-medium ${statusTone}`}
          >
            <StatusIcon aria-hidden="true" className="osdl:size-3.5" />
            {t(`${lab}.states.${state}`, { defaultValue: state })}
          </span>
        )}
      </header>
      <div className="osdl:min-w-0 osdl:space-y-4 osdl:p-5">
        {!config && (
          <div
            role="status"
            className="osdl:flex osdl:items-center osdl:gap-2 osdl:py-6 osdl:text-sm osdl:text-muted-foreground"
          >
            <LoaderCircle
              aria-hidden="true"
              className="osdl:size-4 osdl:motion-safe:animate-spin"
            />
            {t(`${lab}.states.loading`)}
          </div>
        )}
        {(error || canRepair) && (
          <div className="osdl:space-y-2 osdl:rounded-sm osdl:bg-destructive/10 osdl:p-3 osdl:text-sm osdl:text-destructive">
            {error && (
              <div role="alert" className="osdl:space-y-2">
                {runtime.failure?.failureResult === "unconfirmed" && (
                  <p>{t(`${lab}.outputUnconfirmed`)}</p>
                )}
                <p>{t(`${lab}.errors.${error}`, { defaultValue: error })}</p>
              </div>
            )}
            {canRepair && (
              <>
                <p
                  id={repairHintId}
                  className="osdl:text-xs osdl:leading-relaxed osdl:text-foreground"
                >
                  {t(`${lab}.repairHint`)}
                </p>
                <StatefulButton
                  icon={<KeyRound aria-hidden="true" />}
                  state={actionState("runtime.pair")}
                  loadingText={t(`${lab}.pairing`)}
                  successText={t(`${lab}.paired`)}
                  errorText={t("common.tryAgain")}
                  aria-describedby={repairHintId}
                  disabled={busy}
                  onClick={() => void save("runtime.pair")}
                >
                  {t(`${lab}.repair`)}
                </StatefulButton>
              </>
            )}
          </div>
        )}
        {runtime.authorization && !canRepair && (
          <div className="osdl:flex osdl:items-center osdl:gap-2.5 osdl:rounded-sm osdl:border osdl:border-border osdl:bg-muted/35 osdl:px-3.5 osdl:py-2.5 osdl:text-xs osdl:text-muted-foreground">
            <KeyRound
              aria-hidden="true"
              className="osdl:size-3.5 osdl:shrink-0 osdl:text-foreground/70"
            />
            <p className="osdl:min-w-0 osdl:flex-1 osdl:leading-relaxed">
              {t(`${lab}.authorizationDetails`, {
                lab: runtime.authorization.lab_id,
                access: t(
                  runtime.authorization.access
                    ? `${lab}.access.${runtime.authorization.access}`
                    : `${lab}.accountMode`,
                ),
                expiry: new Date(
                  runtime.authorization.expires_at * 1000,
                ).toLocaleString(),
              })}
            </p>
          </div>
        )}
        {config && (
          <AnimatedTabs
            value={mode}
            onValueChange={runtime.setMode}
            className="osdl:space-y-4"
          >
            <div className="osdl:space-y-2">
              <p className="osdl:text-xs osdl:font-medium osdl:text-muted-foreground">
                {t(`${lab}.modeLabel`)}
              </p>
              <AnimatedTabsList
                size="sm"
                aria-label={t(`${lab}.modeLabel`)}
                className="osdl:max-w-full osdl:overflow-x-auto"
              >
                {connectionModes.map(({ value, tabLabel }) => {
                  const ModeIcon = modeIcons[value];
                  return (
                    <AnimatedTabsTrigger
                      key={value}
                      value={value}
                      disabled={busy}
                    >
                      <ModeIcon
                        aria-hidden="true"
                        className="osdl:size-3.5 osdl:shrink-0"
                      />
                      {t(`${lab}.${tabLabel}`)}
                    </AnimatedTabsTrigger>
                  );
                })}
              </AnimatedTabsList>
            </div>
            <AnimatedTabsContent value={mode} className="osdl:space-y-3">
              <ConnectionFields
                config={config}
                setConfig={runtime.setConfig}
                busy={busy}
              />
              <DisclosureCard
                id={helpId}
                open={helpOpen}
                onToggle={() => setHelpOpen((open) => !open)}
                icon={CircleHelp}
                title={t(`${lab}.connectionHelp`)}
                subtitle={t(
                  `${connectionGuideKey}.${connectionGuides[mode].key}.title`,
                )}
              >
                {helpOpen && <ConnectionGuide mode={mode} />}
              </DisclosureCard>
            </AnimatedTabsContent>
          </AnimatedTabs>
        )}
        {config && !canRepair && (
          <footer className="osdl:flex osdl:flex-wrap osdl:justify-end osdl:gap-2 osdl:border-t osdl:border-border osdl:pt-4">
            <StatefulButton
              icon={<ActionIcon aria-hidden="true" />}
              state={actionState(operation)}
              loadingText={t(`${lab}.${loading}`)}
              successText={t(`${lab}.${success}`)}
              errorText={t("common.tryAgain")}
              disabled={busy}
              onClick={() =>
                void (operation === "runtime.connect" ? save() : act(operation))
              }
            >
              {t(`${lab}.${action}`)}
            </StatefulButton>
          </footer>
        )}
        {runtime.hub && <HubSettingsCard runtime={runtime} />}
      </div>
    </section>
  );
}

export function HubSettingsCard({
  runtime,
  defaultOpen = false,
}: {
  runtime: Runtime;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const cardId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const {
    effectiveOrigin,
    defaultOrigin,
    isCustom,
    writable,
    draft,
    normalizedDraft,
    canSave,
    canReset,
    setDraft,
    submit,
    reset,
  } = useHubOriginDraft(runtime.hub, runtime.updateHubOrigin, runtime.hubBusy);
  const subtitle = effectiveOrigin
    ? t(`${lab}.hub.${isCustom ? "subtitleCustom" : "subtitleDefault"}`, {
        origin: effectiveOrigin,
      })
    : t(`${lab}.hub.subtitleFallback`);
  const hintId = `${cardId}-hint`;
  const controlsDisabled = runtime.hubBusy || !writable;

  return (
    <DisclosureCard
      id={cardId}
      open={open}
      onToggle={() => setOpen((current) => !current)}
      icon={Globe}
      title={t(`${lab}.hub.title`)}
      subtitle={subtitle}
    >
      {open && (
        <div className="osdl:space-y-3">
          {!writable && (
            <p
              role="status"
              className="osdl:rounded-sm osdl:border osdl:border-border osdl:bg-muted/40 osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-muted-foreground"
            >
              {t(`${lab}.hub.readOnlyHint`)}
            </p>
          )}
          <div className="osdl:space-y-1.5">
            <p className="osdl:text-xs osdl:font-medium osdl:text-muted-foreground">
              {t(`${lab}.hub.presetsLabel`)}
            </p>
            <div
              role="group"
              aria-label={t(`${lab}.hub.presetsLabel`)}
              className="osdl:flex osdl:flex-wrap osdl:gap-1.5"
            >
              {defaultOrigin && (
                <button
                  type="button"
                  disabled={controlsDisabled}
                  aria-pressed={normalizedDraft === defaultOrigin}
                  onClick={() => setDraft(defaultOrigin)}
                  className={`osdl:inline-flex osdl:items-center osdl:rounded-sm osdl:border osdl:px-2.5 osdl:py-1 osdl:text-xs osdl:font-medium osdl:transition-colors osdl:disabled:cursor-not-allowed osdl:disabled:opacity-50 ${
                    normalizedDraft === defaultOrigin
                      ? "osdl:border-ring osdl:bg-accent osdl:text-foreground"
                      : "osdl:border-border osdl:bg-background osdl:text-muted-foreground osdl:hover:text-foreground"
                  }`}
                >
                  {t(`${lab}.hub.presets.default`)}
                </button>
              )}
              {HUB_PRESETS.map((preset) => {
                const selected = normalizedDraft === preset.origin;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={controlsDisabled}
                    aria-pressed={selected}
                    onClick={() => setDraft(preset.origin)}
                    className={`osdl:inline-flex osdl:items-center osdl:rounded-sm osdl:border osdl:px-2.5 osdl:py-1 osdl:text-xs osdl:font-medium osdl:transition-colors osdl:disabled:cursor-not-allowed osdl:disabled:opacity-50 ${
                      selected
                        ? "osdl:border-ring osdl:bg-accent osdl:text-foreground"
                        : "osdl:border-border osdl:bg-background osdl:text-muted-foreground osdl:hover:text-foreground"
                    }`}
                  >
                    {t(`${lab}.hub.presets.${preset.id}`)}
                  </button>
                );
              })}
            </div>
          </div>
          <FieldGroup
            label={t(`${lab}.hub.originLabel`)}
            htmlFor={`${cardId}-origin`}
            hint={
              defaultOrigin
                ? `${t(`${lab}.hub.originHint`)} ${t(`${lab}.hub.defaultHint`, { origin: defaultOrigin })}`
                : t(`${lab}.hub.originHint`)
            }
            hintId={hintId}
          >
            <Input
              id={`${cardId}-origin`}
              aria-describedby={hintId}
              inputMode="url"
              readOnly={!writable}
              disabled={controlsDisabled}
              placeholder="https://hub.liyanlabs.com"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </FieldGroup>
          {runtime.hubError && (
            <div
              role="alert"
              className="osdl:rounded-sm osdl:bg-destructive/10 osdl:px-3 osdl:py-2 osdl:text-xs osdl:text-destructive"
            >
              {t(`${lab}.errors.${runtime.hubError}`, {
                defaultValue: runtime.hubError,
              })}
            </div>
          )}
          <div className="osdl:flex osdl:flex-wrap osdl:justify-end osdl:gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!canReset}
              onClick={() => void reset()}
            >
              <RotateCcw aria-hidden="true" className="osdl:size-3.5" />
              {t(`${lab}.hub.reset`)}
            </Button>
            <StatefulButton
              type="button"
              state={runtime.hubActionState}
              loadingText={t(`${lab}.hub.saving`)}
              successText={t(`${lab}.hub.saved`)}
              errorText={t("common.tryAgain")}
              disabled={!canSave}
              onClick={() => void submit()}
            >
              {t(`${lab}.hub.save`)}
            </StatefulButton>
          </div>
        </div>
      )}
    </DisclosureCard>
  );
}

function ConnectionFields({
  config,
  setConfig,
  busy,
}: {
  config: RuntimeConfig;
  setConfig: Runtime["setConfig"];
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [advanced, setAdvanced] = useState(false);
  const fieldsId = useId();
  const { connection } = config;
  if (connection.mode === "remote") {
    const hintId = `${fieldsId}-hint`;
    return (
      <FieldGroup
        label={
          <span className="osdl:font-semibold osdl:text-foreground">
            {t(`${lab}.remoteEndpoint`)}
          </span>
        }
        htmlFor={fieldsId}
        hint={t(`${lab}.remoteHint`)}
        hintId={hintId}
        className="osdl:rounded-sm osdl:border osdl:border-ring/50 osdl:bg-muted/40 osdl:p-4 osdl:focus-within:border-ring"
      >
        <Input
          id={fieldsId}
          aria-describedby={hintId}
          inputMode="url"
          value={connection.endpoint}
          disabled={busy}
          placeholder="100.64.0.1:50051"
          leading={
            <Network
              aria-hidden="true"
              className="osdl:size-4 osdl:text-muted-foreground"
            />
          }
          wrapperClassName="osdl:h-12 osdl:rounded-sm osdl:bg-background"
          className="osdl:text-base"
          onChange={(event) =>
            setConfig({
              ...config,
              connection: { ...connection, endpoint: event.target.value },
            })
          }
        />
      </FieldGroup>
    );
  }
  return (
    <DisclosureCard
      id={fieldsId}
      open={advanced}
      onToggle={() => setAdvanced((value) => !value)}
      icon={Settings2}
      title={t(`${lab}.advancedHardware`)}
      subtitle={t(`${lab}.advancedHardwareHint`)}
    >
      <FieldGroup
        label={t(`${lab}.registryLabel`)}
        htmlFor={`${fieldsId}-registry`}
      >
        <Input
          id={`${fieldsId}-registry`}
          disabled={busy}
          value={config.registry_path}
          onChange={(event) =>
            setConfig({ ...config, registry_path: event.target.value })
          }
        />
      </FieldGroup>
      <FieldGroup
        label={t(`${lab}.configLabel`)}
        htmlFor={`${fieldsId}-config`}
      >
        <Input
          id={`${fieldsId}-config`}
          disabled={busy}
          value={config.config_path ?? ""}
          onChange={(event) =>
            setConfig({ ...config, config_path: event.target.value || null })
          }
        />
      </FieldGroup>
      <FieldGroup label={t(`${lab}.portsLabel`)} htmlFor={`${fieldsId}-ports`}>
        <Input
          id={`${fieldsId}-ports`}
          disabled={busy}
          value={config.espnow_gateway_ports.join(", ")}
          onChange={(event) =>
            setConfig({
              ...config,
              espnow_gateway_ports: event.target.value
                .split(",")
                .map((value) => value.trim()),
            })
          }
        />
      </FieldGroup>
    </DisclosureCard>
  );
}

function DisclosureCard({
  id,
  open,
  onToggle,
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="osdl:rounded-sm osdl:border osdl:border-border">
      <Button
        type="button"
        size="standard"
        variant="ghost"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="osdl:w-full osdl:justify-start osdl:gap-3 osdl:px-3 osdl:py-2.5 osdl:text-left"
      >
        <span className="osdl:grid osdl:size-8 osdl:shrink-0 osdl:place-items-center osdl:rounded-sm osdl:bg-muted">
          <Icon aria-hidden="true" />
        </span>
        <span className="osdl:min-w-0 osdl:flex-1">
          <span className="osdl:block">{title}</span>
          <span className="osdl:block osdl:text-xs osdl:font-normal osdl:text-muted-foreground">
            {subtitle}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`osdl:text-muted-foreground osdl:motion-safe:transition-transform ${open ? "osdl:rotate-180" : ""}`}
        />
      </Button>
      <div
        id={id}
        hidden={!open}
        className="osdl:space-y-4 osdl:border-t osdl:border-border osdl:p-3.5"
      >
        {children}
      </div>
    </div>
  );
}
