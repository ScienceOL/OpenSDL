import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { Button } from "@liyanlabs/plugin-ui";
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Maximize2,
  Minimize2,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

const labels = "app.devicesPanel.dashboard";

const KEYBOARD_ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export interface DashboardPanelEditor {
  readonly earlier?: () => void;
  readonly later?: () => void;
  readonly resize?: () => void;
  readonly remove: () => void;
}

export function DashboardPanelFrame({
  panelId,
  wide,
  canResizeWidth = true,
  title,
  subtitle,
  ariaLabel,
  icon,
  headerExtra,
  onDragHandlePointerDown,
  onKeyboardStep,
  editor,
  children,
}: {
  panelId: string;
  wide: boolean;
  canResizeWidth?: boolean;
  title: string;
  subtitle?: string;
  ariaLabel?: string;
  icon?: ReactNode;
  headerExtra?: ReactNode;
  onDragHandlePointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyboardStep: (deltaX: number, deltaY: number, resize: boolean) => void;
  editor?: DashboardPanelEditor;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const widthLabel = wide ? "standardWidth" : "wide";
  const dragHint = t(`${labels}.gridHint`);

  function handleGripKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const direction = KEYBOARD_ARROWS[event.key];
    if (!direction) return;
    event.preventDefault();
    onKeyboardStep(direction[0], direction[1], event.shiftKey);
  }

  return (
    <section
      data-panel-id={panelId}
      data-panel-width={wide ? "wide" : "standard"}
      aria-label={ariaLabel ?? title}
      className="osdl:flex osdl:h-full osdl:w-full osdl:min-w-0 osdl:flex-col osdl:overflow-hidden osdl:rounded-sm osdl:border osdl:border-border osdl:bg-card"
    >
      <header
        onPointerDown={onDragHandlePointerDown}
        className="osdl:flex osdl:shrink-0 osdl:cursor-grab osdl:touch-none osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-2 osdl:border-b osdl:border-border/60 osdl:px-3 osdl:py-2.5 osdl:select-none osdl:active:cursor-grabbing"
      >
        <div className="osdl:flex osdl:min-w-0 osdl:flex-1 osdl:items-center osdl:gap-2">
          <button
            type="button"
            data-drag-handle="true"
            aria-label={dragHint}
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight"
            title={dragHint}
            onKeyDown={handleGripKeyDown}
            className="osdl:grid osdl:size-6 osdl:shrink-0 osdl:cursor-grab osdl:place-items-center osdl:rounded-[3px] osdl:text-muted-foreground osdl:transition-colors osdl:hover:bg-muted osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring osdl:active:cursor-grabbing"
          >
            <GripVertical aria-hidden="true" className="osdl:size-4" />
          </button>
          {icon}
          <div className="osdl:min-w-0">
            <h3
              title={title}
              className="osdl:truncate osdl:text-sm osdl:font-semibold"
            >
              {title}
            </h3>
            {subtitle && (
              <p
                title={subtitle}
                className="osdl:truncate osdl:font-mono osdl:text-2xs osdl:text-muted-foreground"
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {(headerExtra || editor) && (
          <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
            {headerExtra}
            {editor && (
              <div
                role="group"
                aria-label={t(`${labels}.panelActions`)}
                className="osdl:flex osdl:items-center osdl:gap-1"
              >
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={t(`${labels}.earlier`)}
                  title={t(`${labels}.earlier`)}
                  disabled={!editor.earlier}
                  onClick={editor.earlier}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={t(`${labels}.later`)}
                  title={t(`${labels}.later`)}
                  disabled={!editor.later}
                  onClick={editor.later}
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
                {canResizeWidth && editor.resize && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    aria-label={t(`${labels}.${widthLabel}`)}
                    title={t(`${labels}.${widthLabel}`)}
                    onClick={editor.resize}
                  >
                    {wide ? (
                      <Minimize2 aria-hidden="true" />
                    ) : (
                      <Maximize2 aria-hidden="true" />
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label={t(`${labels}.remove`)}
                  title={t(`${labels}.remove`)}
                  onClick={editor.remove}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            )}
          </div>
        )}
      </header>
      {children}
    </section>
  );
}
