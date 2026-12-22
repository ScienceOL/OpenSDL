import { useTranslation } from "react-i18next";
import {
  AppWindow,
  Link2,
  ShieldCheck,
  Terminal,
  UserRound,
} from "lucide-react";
import {
  ConnectionDiagram,
  DiagramMotion,
  DiagramPanel,
  LoopOpacity,
} from "./ConnectionDiagram";

const diagram = "app.devicesPanel.labServer.connectionGuide.account.diagram";

export function AccountDiagram({ origin }: { origin: string }) {
  const { t } = useTranslation();
  const connected = (
    <DiagramPanel icon={Link2} title={t(`${diagram}.deviceCenter`)} width={456}>
      <rect
        x="16"
        y="47"
        width="240"
        height="42"
        rx="8"
        className="osdl:fill-muted/55 osdl:stroke-border"
      />
      <text
        x="30"
        y="72"
        fontSize="13"
        className="osdl:fill-foreground osdl:font-medium"
      >
        {t("app.devicesPanel.labServer.remoteEndpoint")}
      </text>
      <rect
        x="270"
        y="47"
        width="170"
        height="42"
        rx="8"
        fill="#3eb498"
        fillOpacity=".14"
      />
      <ShieldCheck x="282" y="58" width="20" height="20" color="#3eb498" />
      <text
        x="311"
        y="72"
        fontSize="13"
        className="osdl:fill-foreground osdl:font-medium"
      >
        {t(`${diagram}.accountBound`)}
      </text>
    </DiagramPanel>
  );
  return (
    <ConnectionDiagram
      title={t(`${diagram}.title`)}
      description={t(`${diagram}.description`)}
      steps={[
        t(`${diagram}.loginLink`),
        t(`${diagram}.approval`),
        t(`${diagram}.connect`),
      ]}
    >
      {(gradient) => (
        <g transform="translate(32 24)">
          <DiagramMotion fallback={connected}>
            <g>
              <LoopOpacity keyTimes="0;.23;.28;.96;1" values="1;1;0;0;1" />
              <DiagramPanel
                icon={Terminal}
                title={t(`${diagram}.labHost`)}
                width={456}
              >
                <text
                  x="16"
                  y="53"
                  fontSize="13"
                  className="osdl:fill-foreground osdl:font-mono"
                >
                  $ lab login
                </text>
                <rect
                  x="16"
                  y="62"
                  width="424"
                  height="29"
                  rx="6"
                  fill={gradient}
                  opacity=".18"
                />
                <text
                  x="28"
                  y="81"
                  fontSize="12"
                  className="osdl:fill-foreground osdl:font-mono"
                >
                  {origin}/#/osdl/authorize?…
                </text>
              </DiagramPanel>
            </g>
            <g opacity="0">
              <LoopOpacity
                keyTimes="0;.26;.31;.64;.69;1"
                values="0;0;1;1;0;0"
              />
              <DiagramPanel
                icon={AppWindow}
                title={t(`${diagram}.approvalPage`)}
                width={456}
              >
                <UserRound
                  x="18"
                  y="55"
                  width="21"
                  height="21"
                  className="osdl:text-muted-foreground"
                />
                <text
                  x="49"
                  y="70"
                  fontSize="13"
                  className="osdl:fill-foreground"
                >
                  {t(`${diagram}.sameAccount`)}
                </text>
                <rect
                  x="284"
                  y="49"
                  width="156"
                  height="35"
                  rx="6"
                  fill={gradient}
                  opacity=".3"
                />
                <text
                  x="362"
                  y="71"
                  textAnchor="middle"
                  fontSize="13"
                  className="osdl:fill-foreground osdl:font-semibold"
                >
                  {t(`${diagram}.approveAction`)}
                </text>
              </DiagramPanel>
            </g>
            <g opacity="0">
              <LoopOpacity keyTimes="0;.67;.72;.96;1" values="0;0;1;1;0" />
              {connected}
            </g>
          </DiagramMotion>
        </g>
      )}
    </ConnectionDiagram>
  );
}
