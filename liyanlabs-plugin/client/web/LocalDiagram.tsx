import { useTranslation } from "react-i18next";
import {
  Camera,
  Check,
  FlaskConical,
  Monitor,
  Play,
  type LucideIcon,
} from "lucide-react";
import {
  ConnectionDiagram,
  DiagramMotion,
  DiagramPanel,
  LoopOpacity,
  diagramCycle,
  stageKeyTimes,
} from "./ConnectionDiagram";

const diagram = "app.devicesPanel.labServer.connectionGuide.local.diagram";

export function LocalDiagram() {
  const { t } = useTranslation();
  const ready = (
    <>
      <circle cx="413" cy="43" r="9" fill="#3eb498" />
      <Check
        x="407"
        y="37"
        width="12"
        height="12"
        color="#102a23"
        strokeWidth="2.5"
      />
    </>
  );

  return (
    <ConnectionDiagram
      title={t(`${diagram}.title`)}
      description={t(`${diagram}.description`)}
      steps={[
        t(`${diagram}.start`),
        t(`${diagram}.service`),
        t(`${diagram}.devices`),
      ]}
    >
      {(color) => (
        <g transform="translate(44 21)">
          <DiagramPanel
            icon={Monitor}
            title={t(`${diagram}.selectedComputer`)}
            width={432}
          >
            <path
              d="M121 68h43m104 0h43"
              fill="none"
              stroke={color}
              strokeWidth="1.5"
              strokeDasharray="3 3"
            />
            <LocalNode x={17} icon={Play} label="Liyan Runner" />
            <LocalNode x={164} icon={FlaskConical} label="OpenSDL" />
            <LocalNode
              x={311}
              icon={Camera}
              label={t(`${diagram}.localDevices`)}
            />
            <DiagramMotion fallback={ready}>
              <rect
                x="17"
                y="42"
                width="104"
                height="52"
                rx="8"
                fill="none"
                stroke={color}
                strokeWidth="1.5"
              >
                <animateTransform
                  attributeName="transform"
                  type="translate"
                  calcMode="discrete"
                  values="0 0;147 0;294 0;0 0"
                  keyTimes={stageKeyTimes}
                  dur={diagramCycle}
                  repeatCount="indefinite"
                />
              </rect>
              <g opacity="0">
                <LoopOpacity keyTimes="0;.68;.74;.96;1" values="0;0;1;1;0" />
                {ready}
              </g>
            </DiagramMotion>
          </DiagramPanel>
          <path
            d="M-9 108h450l-12 7H3Z"
            className="osdl:fill-muted osdl:stroke-border"
            strokeLinejoin="round"
          />
        </g>
      )}
    </ConnectionDiagram>
  );
}

function LocalNode({
  x,
  icon: Icon,
  label,
}: {
  x: number;
  icon: LucideIcon;
  label: string;
}) {
  return (
    <g transform={`translate(${x} 42)`}>
      <rect
        width="104"
        height="52"
        rx="8"
        className="osdl:fill-muted/55 osdl:stroke-border"
      />
      <Icon
        x="43"
        y="8"
        width="18"
        height="18"
        className="osdl:text-muted-foreground"
      />
      <text
        x="52"
        y="42"
        textAnchor="middle"
        fontSize="11.5"
        className="osdl:fill-foreground osdl:font-medium"
      >
        {label}
      </text>
    </g>
  );
}
