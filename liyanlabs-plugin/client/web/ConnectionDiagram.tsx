import { createContext, useContext, useId, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { ShieldCheck, Terminal, type LucideIcon } from "lucide-react";
import { useViewportVisibility } from "./useViewportVisibility";

export const diagramCycle = "9.6s";
export const stageKeyTimes = "0;.26;.68;1";
const transferPath = "M196 100C228 100 233 65 260 65s32 35 64 35";
const DiagramAnimatedContext = createContext(false);

export function ConnectionDiagram({
  title,
  description,
  steps,
  children,
}: {
  title: string;
  description: string;
  steps: readonly [string, string, string];
  children: (gradient: string) => ReactNode;
}) {
  const id = useId();
  const gradient = `${id}-gradient`;
  const grid = `${id}-grid`;
  const color = `url(#${gradient})`;
  const reducedMotion = Boolean(useReducedMotion());
  const { ref: svgRef, visible: viewportVisible } =
    useViewportVisibility<SVGSVGElement>();
  const animated = viewportVisible && !reducedMotion;

  return (
    <figure className="osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:border-border/80">
      <figcaption className="osdl:px-3 osdl:pt-3 osdl:text-xs osdl:font-semibold">
        {title}
      </figcaption>
      <svg
        ref={svgRef}
        viewBox="0 0 520 168"
        role="img"
        aria-labelledby={id}
        className="osdl:block osdl:h-auto osdl:w-full"
      >
        <title id={id}>{description}</title>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="0.8">
            <stop offset="0" stopColor="#8b7bf7" />
            <stop offset=".53" stopColor="#6aa3ef" />
            <stop offset="1" stopColor="#3eb498" />
          </linearGradient>
          <pattern
            id={grid}
            width="14"
            height="14"
            patternUnits="userSpaceOnUse"
          >
            <circle
              cx="1"
              cy="1"
              r=".75"
              className="osdl:fill-muted-foreground/25"
            />
          </pattern>
        </defs>
        <rect
          x="8"
          y="8"
          width="504"
          height="143"
          rx="16"
          fill={color}
          opacity=".13"
        />
        <rect
          x="8"
          y="8"
          width="504"
          height="143"
          rx="16"
          fill={`url(#${grid})`}
        />

        <DiagramAnimatedContext.Provider value={animated}>
          {children(color)}
          <g className="osdl:fill-border">
            <rect x="20" y="159" width="134" height="3" rx="1.5" />
            <rect x="193" y="159" width="134" height="3" rx="1.5" />
            <rect x="366" y="159" width="134" height="3" rx="1.5" />
          </g>
          <DiagramMotion>
            <rect x="20" y="159" width="134" height="3" rx="1.5" fill={color}>
              <animateTransform
                attributeName="transform"
                type="translate"
                calcMode="discrete"
                values="0 0;173 0;346 0;0 0"
                keyTimes={stageKeyTimes}
                dur={diagramCycle}
                repeatCount="indefinite"
              />
            </rect>
          </DiagramMotion>
        </DiagramAnimatedContext.Provider>
      </svg>
      <div
        aria-hidden="true"
        className="osdl:grid osdl:grid-cols-3 osdl:gap-1 osdl:px-2 osdl:pt-0.5 osdl:pb-3 osdl:text-center osdl:text-xs osdl:leading-tight osdl:text-muted-foreground"
      >
        {steps.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </figure>
  );
}

export function DiagramPanel({
  icon: Icon,
  title,
  width = 176,
  children,
}: {
  icon: LucideIcon;
  title: string;
  width?: number;
  children: ReactNode;
}) {
  return (
    <>
      <rect
        x="3"
        y="4"
        width={width}
        height="106"
        rx="12"
        className="osdl:fill-background"
        opacity=".6"
      />
      <rect
        width={width}
        height="106"
        rx="12"
        className="osdl:fill-card osdl:stroke-border"
      />
      <Icon
        x="12"
        y="9"
        width="15"
        height="15"
        className="osdl:text-muted-foreground"
      />
      <text
        x="34"
        y="21"
        fontSize="12"
        className="osdl:fill-foreground osdl:font-medium"
      >
        {title}
      </text>
      <path d={`M1 32h${width - 2}`} className="osdl:stroke-border" />
      {children}
    </>
  );
}

export function DiagramTerminal({
  title,
  color,
  command,
  output,
}: {
  title: string;
  color: string;
  command: string;
  output: string;
}) {
  return (
    <g transform="translate(20 24)">
      <DiagramPanel icon={Terminal} title={title}>
        <text
          x="15"
          y="52"
          fontSize="12"
          className="osdl:fill-muted-foreground osdl:font-mono"
        >
          $ {command}
        </text>
        <rect
          x="12"
          y="63"
          width="152"
          height="28"
          rx="6"
          fill={color}
          opacity=".15"
        />
        <DiagramMotion>
          <g opacity="0">
            <LoopOpacity keyTimes="0;.07;.15;.25;.35;1" values="0;0;1;1;0;0" />
            <rect
              x="12"
              y="63"
              width="152"
              height="28"
              rx="6"
              fill="none"
              stroke={color}
            />
          </g>
        </DiagramMotion>
        <path
          d="m21 74 4 3-4 3"
          fill="none"
          stroke="#8b7bf7"
          strokeWidth="1.5"
        />
        <text
          x="32"
          y="81"
          fontSize="11.5"
          className="osdl:fill-foreground osdl:font-mono"
        >
          {output}
        </text>
      </DiagramPanel>
    </g>
  );
}

export function DiagramMotion({
  fallback,
  children,
}: {
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const animated = useContext(DiagramAnimatedContext);
  return animated ? <>{children}</> : fallback ? <>{fallback}</> : null;
}

export function DiagramTransfer({
  color,
  children,
}: {
  color: string;
  children: ReactNode;
}) {
  return (
    <>
      <path
        d={transferPath}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeDasharray="3 4"
      />
      <circle cx="196" cy="100" r="3" fill="#8b7bf7" />
      <circle cx="324" cy="100" r="3" fill="#3eb498" />
      <DiagramMotion fallback={<g transform="translate(260 65)">{children}</g>}>
        <g opacity="0">
          <animateMotion
            path={transferPath}
            calcMode="linear"
            keyPoints="0;0;1;1"
            keyTimes="0;.26;.55;1"
            dur={diagramCycle}
            repeatCount="indefinite"
          />
          <LoopOpacity keyTimes="0;.23;.28;.52;.57;1" values="0;0;1;1;0;0" />
          {children}
        </g>
      </DiagramMotion>
    </>
  );
}

export function DiagramConfirmation({
  title,
  detail,
}: {
  title: string;
  detail: string;
}) {
  return (
    <>
      <rect
        x="12"
        y="46"
        width="152"
        height="45"
        rx="8"
        fill="#3eb498"
        fillOpacity=".12"
      />
      <ShieldCheck x="23" y="56" width="22" height="22" color="#3eb498" />
      <text
        x="53"
        y="65"
        fontSize="12.5"
        className="osdl:fill-foreground osdl:font-semibold"
      >
        {title}
      </text>
      <text
        x="53"
        y="81"
        fontSize="10.5"
        className="osdl:fill-muted-foreground"
      >
        {detail}
      </text>
    </>
  );
}

export function LoopOpacity({
  keyTimes,
  values,
}: {
  keyTimes: string;
  values: string;
}) {
  return (
    <animate
      attributeName="opacity"
      dur={diagramCycle}
      repeatCount="indefinite"
      keyTimes={keyTimes}
      values={values}
    />
  );
}
