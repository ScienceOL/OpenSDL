import { useTranslation } from "react-i18next";
import { ClipboardPaste, FileKey2, Monitor } from "lucide-react";
import {
  ConnectionDiagram,
  DiagramConfirmation,
  DiagramMotion,
  DiagramPanel,
  DiagramTerminal,
  DiagramTransfer,
  LoopOpacity,
} from "./ConnectionDiagram";

const diagram = "app.devicesPanel.labServer.connectionGuide.paired.diagram";
const invitation = "opensdl-pair-v1.…";

export function PairingDiagram() {
  const { t } = useTranslation();
  return (
    <ConnectionDiagram
      title={t(`${diagram}.title`)}
      description={t(`${diagram}.description`)}
      steps={[
        t(`${diagram}.lab`),
        t(`${diagram}.invitation`),
        t(`${diagram}.computer`),
      ]}
    >
      {(color) => (
        <>
          <DiagramTerminal
            title={t(`${diagram}.labHost`)}
            color={color}
            command="lab auth invite"
            output={invitation}
          />
          <DiagramTransfer color={color}>
            <InvitationTicket />
          </DiagramTransfer>
          <g transform="translate(324 24)">
            <DiagramPanel
              icon={Monitor}
              title={t(diagram + ".selectedComputer")}
            >
              <ComputerSteps />
            </DiagramPanel>
            <path
              d="M-8 108h192l-11 7H3Z"
              className="osdl:fill-muted osdl:stroke-border"
              strokeLinejoin="round"
            />
          </g>
        </>
      )}
    </ConnectionDiagram>
  );
}

function InvitationTicket() {
  return (
    <>
      <rect
        x="-17"
        y="-22"
        width="34"
        height="44"
        rx="8"
        className="osdl:fill-card"
        stroke="#8b7bf7"
      />
      <FileKey2 x="-10" y="-12" width="20" height="20" color="#8b7bf7" />
      <path
        d="M-6 13H6"
        stroke="#8b7bf7"
        strokeOpacity=".65"
        strokeLinecap="round"
      />
    </>
  );
}

function ComputerSteps() {
  const { t } = useTranslation();
  const confirmation = (
    <DiagramConfirmation
      title={t(`${diagram}.pairedStatus`)}
      detail={t(`${diagram}.grantSaved`)}
    />
  );
  return (
    <DiagramMotion fallback={confirmation}>
      <g>
        <LoopOpacity keyTimes="0;.47;.53;.96;1" values="1;1;0;0;1" />
        <rect
          x="12"
          y="48"
          width="152"
          height="40"
          rx="7"
          fill="none"
          className="osdl:stroke-border"
          strokeDasharray="4 3"
        />
        <ClipboardPaste
          x="22"
          y="58"
          width="18"
          height="18"
          className="osdl:text-muted-foreground"
        />
        <text
          x="47"
          y="72"
          fontSize="11.5"
          className="osdl:fill-muted-foreground"
        >
          {t(diagram + ".waitingInvite")}
        </text>
      </g>
      <g opacity="0">
        <LoopOpacity keyTimes="0;.5;.55;.65;.69;1" values="0;0;1;1;0;0" />
        <rect
          x="12"
          y="48"
          width="152"
          height="40"
          rx="7"
          fill="#8b7bf7"
          fillOpacity=".14"
          stroke="#8b7bf7"
          strokeOpacity=".64"
        />
        <ClipboardPaste x="21" y="60" width="16" height="16" color="#8b7bf7" />
        <text
          x="43"
          y="73"
          fontSize="10.8"
          className="osdl:fill-foreground osdl:font-mono"
        >
          {invitation}
        </text>
      </g>
      <g opacity="0">
        <LoopOpacity keyTimes="0;.66;.72;.96;1" values="0;0;1;1;0" />
        {confirmation}
      </g>
    </DiagramMotion>
  );
}
