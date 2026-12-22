import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Cable,
  Clock3,
  Copy,
  Eye,
  Hand,
  KeyRound,
  Monitor,
  RotateCcw,
  Send,
  Server,
  ShieldCheck,
  Terminal,
  TicketCheck,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  StatefulButton,
} from "@liyanlabs/plugin-ui";
import {
  accountGrantCommand,
  accountLoginCommand,
  accountMemberCommands,
  connectionGuideKey,
  connectionGuides,
  pairInvitationCommand,
  type ConnectionMode,
} from "../shared/connectionPresentation";
import { useOpenSDL } from "../shared/runtime";
import { AccountDiagram } from "./AccountDiagram";
import { LocalDiagram } from "./LocalDiagram";
import { PairingDiagram } from "./PairingDiagram";

const accountRequestItems = [
  ["bindStepTitle", "requestHint"],
  ["approveTitle", "approveHint"],
  ["serveStepTitle", "serveStepHint"],
] as const;

const accountGrantItems = [
  ["grantIdStepTitle", "grantIdStepHint"],
  ["grantRoleStepTitle", "grantHint"],
] as const;

const pairedAccessChoices = [
  {
    icon: Eye,
    title: "readAccessTitle",
    hint: "readAccessHint",
    emphasized: false,
  },
  {
    icon: Hand,
    title: "operateAccessTitle",
    hint: "operateAccessHint",
    emphasized: true,
  },
] as const;

export function ConnectionGuide({ mode }: { mode: ConnectionMode }) {
  const { backendUrl } = useOpenSDL().environment;
  if (mode === "account") {
    return <AccountConnectionGuide backendUrl={backendUrl} />;
  }
  if (mode === "public_key") {
    return <PairedConnectionGuide />;
  }
  return <LocalConnectionGuide />;
}

function AccountConnectionGuide({ backendUrl }: { backendUrl: string }) {
  const { t } = useTranslation();
  const id = useId();
  const guide = `${connectionGuideKey}.account`;
  const loginCommand = accountLoginCommand(backendUrl);
  return (
    <div className="osdl:min-w-0 osdl:space-y-3">
      <div className="osdl:grid osdl:items-start osdl:gap-3 osdl:@[590px]/connection:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
        <section
          aria-labelledby={`${id}-client`}
          className="osdl:min-w-0 osdl:space-y-2.5 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:p-3"
        >
          <h4
            id={`${id}-client`}
            className="osdl:flex osdl:items-center osdl:gap-2 osdl:border-b osdl:border-border/70 osdl:pb-2 osdl:text-xs osdl:font-semibold"
          >
            <Monitor
              aria-hidden="true"
              className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground"
            />
            {t(`${guide}.clientTitle`)}
          </h4>
          <p className="osdl:text-xs osdl:leading-7 osdl:text-foreground">
            {t(`${guide}.connectLeadPrefix`)}{" "}
            <mark className="osdl:inline-block osdl:rounded-[3px] osdl:border osdl:border-border osdl:bg-muted osdl:px-1.5 osdl:py-0.5 osdl:font-medium osdl:leading-normal osdl:text-foreground">
              {t(`${guide}.boundAccountBadge`)}
            </mark>{" "}
            {t(`${guide}.connectLeadConjunction`)}{" "}
            <mark className="osdl:inline-block osdl:rounded-[3px] osdl:border osdl:border-border osdl:bg-muted osdl:px-1.5 osdl:py-0.5 osdl:font-medium osdl:leading-normal osdl:text-foreground">
              {t(`${guide}.approvedAccountBadge`)}
            </mark>{" "}
            {t(`${guide}.connectLeadSuffix`)}
          </p>
          <section
            aria-labelledby={`${id}-first-join`}
            className="osdl:space-y-2.5 osdl:border-t osdl:border-border/70 osdl:pt-2.5"
          >
            <h5
              id={`${id}-first-join`}
              className="osdl:text-xs osdl:font-semibold osdl:text-foreground"
            >
              {t(`${guide}.firstJoinTitle`)}
            </h5>
            <div className="osdl:space-y-1.5">
              <div className="osdl:flex osdl:items-center osdl:gap-1.5 osdl:text-xs osdl:font-medium osdl:text-foreground">
                <ShieldCheck
                  aria-hidden="true"
                  className="osdl:size-3.5 osdl:shrink-0 osdl:text-muted-foreground"
                />
                {t(`${guide}.adminRoleTitle`)}
              </div>
              <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
                {t(`${guide}.adminRoleHint`)}
              </p>
              <CopyCommand command={loginCommand} />
            </div>
            <div className="osdl:space-y-1.5 osdl:border-t osdl:border-border/60 osdl:pt-2.5">
              <div className="osdl:flex osdl:items-center osdl:gap-1.5 osdl:text-xs osdl:font-medium osdl:text-foreground">
                <UserRound
                  aria-hidden="true"
                  className="osdl:size-3.5 osdl:shrink-0 osdl:text-muted-foreground"
                />
                {t(`${guide}.memberRoleTitle`)}
              </div>
              <p className="osdl:rounded-sm osdl:border osdl:border-border/80 osdl:px-2 osdl:py-1 osdl:text-xs osdl:font-medium osdl:text-foreground">
                {t(`${guide}.memberIdPath`)}
              </p>
              <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
                {t(`${guide}.memberIdHint`)}
              </p>
            </div>
          </section>
        </section>
        <section
          aria-labelledby={`${id}-host`}
          className="osdl:min-w-0 osdl:space-y-2.5 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:p-3"
        >
          <h4
            id={`${id}-host`}
            className="osdl:flex osdl:items-center osdl:gap-2 osdl:border-b osdl:border-border/70 osdl:pb-2 osdl:text-xs osdl:font-semibold"
          >
            <Server
              aria-hidden="true"
              className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground"
            />
            {t(`${guide}.hostTitle`)}
          </h4>
          <Accordion
            type="single"
            defaultValue={connectionGuides.account.initialStep}
            collapsible
            className="osdl:space-y-2"
          >
            <GuideStep
              value="request"
              icon={Terminal}
              title={t(`${guide}.requestTitle`)}
              note={t(`${guide}.expired`)}
            >
              <ol className="osdl:list-decimal osdl:space-y-2 osdl:pl-4 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
                {accountRequestItems.map(([titleKey, hintKey]) => (
                  <li key={titleKey}>
                    <strong className="osdl:block osdl:font-medium osdl:text-foreground">
                      {t(`${guide}.${titleKey}`)}
                    </strong>
                    {t(`${guide}.${hintKey}`)}
                  </li>
                ))}
              </ol>
            </GuideStep>
            <GuideStep
              value="grant"
              icon={UsersRound}
              title={t(`${guide}.grantTitle`)}
            >
              <ol className="osdl:list-decimal osdl:space-y-2 osdl:pl-4 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
                {accountGrantItems.map(([titleKey, hintKey]) => (
                  <li key={titleKey}>
                    <strong className="osdl:block osdl:font-medium osdl:text-foreground">
                      {t(`${guide}.${titleKey}`)}
                    </strong>
                    {t(`${guide}.${hintKey}`)}
                  </li>
                ))}
              </ol>
              <CopyCommand command={accountGrantCommand} />
            </GuideStep>
            <GuideStep
              value="members"
              icon={UsersRound}
              title={t(`${guide}.membersTitle`)}
              hint={t(`${guide}.membersHint`)}
            >
              {accountMemberCommands.map((command) => (
                <CopyCommand key={command} command={command} />
              ))}
            </GuideStep>
          </Accordion>
        </section>
      </div>
      <AccountDiagram origin={new URL(backendUrl).origin} />
    </div>
  );
}

function PairedConnectionGuide() {
  const { t } = useTranslation();
  const id = useId();
  const guide = `${connectionGuideKey}.paired`;
  return (
    <div className="osdl:min-w-0 osdl:space-y-3">
      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2">
        <p className="osdl:text-xs osdl:text-muted-foreground">
          {t(`${guide}.subtitle`)}
        </p>
        <span className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-[3px] osdl:bg-muted/60 osdl:px-2 osdl:py-0.5 osdl:text-xs osdl:text-muted-foreground">
          <KeyRound aria-hidden="true" className="osdl:size-3.5" />
          {t(`${guide}.oneComputerBadge`)}
        </span>
      </div>
      <div className="osdl:grid osdl:items-center osdl:gap-2.5 osdl:@[690px]/connection:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <PairedLane
          id={`${id}-host`}
          icon={Server}
          role={t(`${guide}.hostRole`)}
          title={t(`${guide}.hostTitle`)}
          order={t(`${guide}.hostOrder`)}
        >
          <PairedTask step={1} title={t(`${guide}.requestTitle`)}>
            <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
              {t(`${guide}.requestHint`)}
            </p>
            <CopyCommand command={pairInvitationCommand} />
          </PairedTask>
          <PairedTask step={2} title={t(`${guide}.accessStepTitle`)}>
            <div className="osdl:grid osdl:grid-cols-2 osdl:gap-2">
              {pairedAccessChoices.map(
                ({ icon: ChoiceIcon, title, hint, emphasized }) => (
                  <div
                    key={title}
                    className={`osdl:flex osdl:items-start osdl:gap-2 osdl:rounded-sm osdl:border osdl:p-2 ${
                      emphasized
                        ? "osdl:border-ring/60 osdl:bg-muted/30"
                        : "osdl:border-border/80"
                    }`}
                  >
                    <ChoiceIcon
                      aria-hidden="true"
                      className={`osdl:mt-0.5 osdl:size-3.5 osdl:shrink-0 ${
                        emphasized
                          ? "osdl:text-foreground"
                          : "osdl:text-muted-foreground"
                      }`}
                    />
                    <div className="osdl:min-w-0">
                      <strong className="osdl:block osdl:text-xs osdl:font-medium">
                        {t(`${guide}.${title}`)}
                      </strong>
                      <span className="osdl:block osdl:text-2xs osdl:text-muted-foreground">
                        {t(`${guide}.${hint}`)}
                      </span>
                    </div>
                  </div>
                ),
              )}
            </div>
            <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
              {t(`${guide}.expired`)}
            </p>
          </PairedTask>
          <PairedTask step={3} title={t(`${guide}.shareStepTitle`)}>
            <div className="osdl:flex osdl:items-center osdl:gap-2.5 osdl:rounded-sm osdl:border osdl:border-dashed osdl:border-ring/60 osdl:p-2">
              <TicketCheck
                aria-hidden="true"
                className="osdl:size-4 osdl:shrink-0"
              />
              <div className="osdl:min-w-0">
                <strong className="osdl:block osdl:text-xs osdl:font-medium">
                  {t(`${guide}.ticketTitle`)}
                </strong>
                <code className="osdl:block osdl:text-2xs osdl:text-muted-foreground osdl:wrap-anywhere">
                  opensdl-pair-v1.••••••••••••
                </code>
              </div>
              <Send
                aria-hidden="true"
                className="osdl:ml-auto osdl:size-3.5 osdl:shrink-0 osdl:text-muted-foreground"
              />
            </div>
            <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
              {t(`${guide}.shareStepHint`)}
            </p>
          </PairedTask>
        </PairedLane>
        <div
          aria-hidden="true"
          className="osdl:flex osdl:items-center osdl:justify-center osdl:gap-1 osdl:text-xs osdl:text-muted-foreground osdl:@[690px]/connection:flex-col"
        >
          <ArrowRight className="osdl:size-4 osdl:rotate-90 osdl:@[690px]/connection:rotate-0" />
          <span>{t(`${guide}.handoffLabel`)}</span>
        </div>
        <PairedLane
          id={`${id}-client`}
          icon={Monitor}
          role={t(`${guide}.clientRole`)}
          title={t(`${guide}.clientTitle`)}
          order={t(`${guide}.clientOrder`)}
        >
          <PairedTask step={1} title={t(`${guide}.addressStepTitle`)}>
            <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
              {t(`${guide}.addressStepHint`)}
            </p>
          </PairedTask>
          <PairedTask step={2} title={t(`${guide}.pairTitle`)}>
            <div
              aria-hidden="true"
              className="osdl:space-y-2 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:p-2.5"
            >
              <div className="osdl:flex osdl:items-center osdl:gap-1.5 osdl:border-b osdl:border-border osdl:pb-2 osdl:text-xs osdl:font-medium">
                <KeyRound className="osdl:size-3.5 osdl:text-muted-foreground" />
                {t(`${guide}.promptTitle`)}
              </div>
              <div className="osdl:text-2xs osdl:font-medium">
                {t(`${guide}.promptLabel`)}
              </div>
              <div className="osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card osdl:px-2.5 osdl:py-2 osdl:text-xs osdl:text-muted-foreground">
                {t(`${guide}.promptPlaceholder`)}
              </div>
              <div className="osdl:flex osdl:justify-end">
                <span className="osdl:inline-flex osdl:items-center osdl:gap-1 osdl:rounded-sm osdl:bg-foreground osdl:px-2.5 osdl:py-1 osdl:text-xs osdl:font-medium osdl:text-background">
                  {t(`${guide}.promptAction`)}
                  <ArrowRight className="osdl:size-3" />
                </span>
              </div>
            </div>
            <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
              {t(`${guide}.pairHint`)}
            </p>
          </PairedTask>
          <div className="osdl:flex osdl:items-start osdl:gap-2.5 osdl:border-t osdl:border-border/60 osdl:pt-2.5">
            <ShieldCheck
              aria-hidden="true"
              className="osdl:mt-0.5 osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground"
            />
            <div className="osdl:space-y-0.5">
              <strong className="osdl:block osdl:text-xs osdl:font-medium">
                {t(`${guide}.confirmTitle`)}
              </strong>
              <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
                {t(`${guide}.confirmHint`)}
              </p>
            </div>
          </div>
        </PairedLane>
      </div>
      <footer className="osdl:flex osdl:items-start osdl:gap-2 osdl:border-t osdl:border-border osdl:pt-3 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
        <RotateCcw
          aria-hidden="true"
          className="osdl:mt-0.5 osdl:size-3.5 osdl:shrink-0"
        />
        <span>{t(`${guide}.rePairFooter`)}</span>
      </footer>
      <PairingDiagram />
    </div>
  );
}

function PairedTask({
  step,
  title,
  children,
}: {
  step: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="osdl:space-y-2">
      <h5 className="osdl:flex osdl:items-center osdl:gap-2 osdl:text-xs osdl:font-medium osdl:text-foreground">
        <span className="osdl:grid osdl:size-5 osdl:shrink-0 osdl:place-items-center osdl:rounded-full osdl:bg-muted osdl:text-2xs osdl:text-muted-foreground">
          {step}
        </span>
        {title}
      </h5>
      {children}
    </section>
  );
}

function PairedLane({
  id,
  icon: Icon,
  role,
  title,
  order,
  children,
}: {
  id: string;
  icon: LucideIcon;
  role: string;
  title: string;
  order: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="osdl:min-w-0 osdl:self-stretch osdl:rounded-sm osdl:border osdl:border-border/80"
    >
      <header className="osdl:flex osdl:items-center osdl:gap-2 osdl:border-b osdl:border-border/70 osdl:px-3 osdl:py-2.5">
        <Icon
          aria-hidden="true"
          className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground"
        />
        <div className="osdl:min-w-0">
          <span className="osdl:block osdl:text-2xs osdl:font-medium osdl:text-muted-foreground">
            {role}
          </span>
          <h4
            id={id}
            className="osdl:text-xs osdl:font-semibold osdl:text-foreground"
          >
            {title}
          </h4>
        </div>
        <span className="osdl:ml-auto osdl:text-xs osdl:text-muted-foreground">
          {order}
        </span>
      </header>
      <div className="osdl:space-y-3.5 osdl:p-3">{children}</div>
    </section>
  );
}

function LocalConnectionGuide() {
  const { t } = useTranslation();
  const { key, initialStep, sections } = connectionGuides.local;
  const guide = `${connectionGuideKey}.${key}`;
  const stepIcons = {
    start: Monitor,
    connect: Cable,
  } as const;
  return (
    <div className="osdl:min-w-0 osdl:space-y-3">
      <Accordion
        type="single"
        defaultValue={initialStep}
        collapsible
        className="osdl:space-y-2"
      >
        {sections[0].steps.map(({ id: step }) => (
          <GuideStep
            key={step}
            value={step}
            icon={stepIcons[step as keyof typeof stepIcons]}
            title={t(`${guide}.${step}Title`)}
            hint={t(`${guide}.${step}Hint`)}
          />
        ))}
      </Accordion>
      <LocalDiagram />
    </div>
  );
}

function GuideStep({
  value,
  icon: Icon,
  title,
  hint,
  note,
  children,
}: {
  value: string;
  icon: LucideIcon;
  title: string;
  hint?: string;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <AccordionItem
      value={value}
      className="osdl:rounded-sm osdl:border osdl:border-border/70 osdl:px-3"
    >
      <AccordionTrigger className="osdl:items-center osdl:py-2 osdl:hover:no-underline">
        <span className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-2">
          <Icon
            aria-hidden="true"
            className="osdl:size-4 osdl:shrink-0 osdl:text-muted-foreground"
          />
          {title}
        </span>
      </AccordionTrigger>
      <AccordionContent className="osdl:space-y-2 osdl:pb-2.5 osdl:pl-6">
        {hint && (
          <p className="osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
            {hint}
          </p>
        )}
        {children}
        {note && (
          <div className="osdl:flex osdl:items-start osdl:gap-2 osdl:rounded-sm osdl:bg-muted/50 osdl:p-2 osdl:text-xs osdl:leading-relaxed osdl:text-muted-foreground">
            <Clock3
              aria-hidden="true"
              className="osdl:mt-0.5 osdl:size-3.5 osdl:shrink-0"
            />
            <p>{note}</p>
          </div>
        )}
      </AccordionContent>
    </AccordionItem>
  );
}

function CopyCommand({ command }: { command: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [state, setState] = useState<"idle" | "loading" | "success" | "error">(
    "idle",
  );
  const copyCommand = async () => {
    setState("loading");
    try {
      await navigator.clipboard.writeText(command);
      setState("success");
    } catch {
      setState("error");
    }
  };
  return (
    <>
      <code
        id={id}
        className="osdl:block osdl:rounded-sm osdl:border osdl:border-border osdl:bg-background/75 osdl:p-2.5 osdl:font-mono osdl:text-xs osdl:leading-relaxed osdl:wrap-anywhere osdl:select-all"
      >
        {command}
      </code>
      <StatefulButton
        variant="outline"
        size="sm"
        icon={<Copy aria-hidden="true" />}
        aria-label={t(`${connectionGuideKey}.copyCommand`)}
        aria-describedby={id}
        state={state}
        loadingText={t(`${connectionGuideKey}.copying`)}
        successText={t(`${connectionGuideKey}.copied`)}
        errorText={t(`${connectionGuideKey}.copyFailed`)}
        onClick={() => void copyCommand()}
      >
        {t(`${connectionGuideKey}.copyCommand`)}
      </StatefulButton>
    </>
  );
}
