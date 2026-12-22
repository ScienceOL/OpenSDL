import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Box,
  Cpu,
  LayoutGrid,
  Settings,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { motion, useReducedMotionConfig } from "motion/react";
import { useTranslation } from "react-i18next";
import { isCustomLaboratoryIcon } from "../shared/contract";
import {
  ViewActiveProvider,
  useSurfacePaneActive,
  useSurfacePaneVisible,
} from "../shared/core/viewActive";
import {
  AnimatedTabs,
  AnimatedTabsContent,
  AnimatedTabsContents,
  AnimatedTabsList,
  AnimatedTabsTrigger,
} from "./AnimatedTabs";
import { LaboratoryProfileIcon } from "./LaboratoryIconPicker";

const SCROLL_FLOAT_THRESHOLD_PX = 56;
const TAB_SCROLL_EDGE_EPSILON_PX = 1;
const TAB_SCROLL_FADE_PX = 20;

export type LaboratoryDetailTab =
  | "overview"
  | "devices"
  | "simulation"
  | "workflow"
  | "settings";

export interface LaboratoryDetailTabItem<TTab extends string> {
  readonly id: TTab;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly count?: number;
}

export interface LaboratoryDetailPanelItem<TTab extends string> {
  readonly id: TTab;
  readonly content: ReactNode;
  readonly layout?: "scroll" | "viewport";
}

export function buildLaboratoryDetailTabs(
  translate: (key: string) => string,
  options: {
    readonly hasPhysical: boolean;
    readonly deviceCount?: number;
  },
): readonly LaboratoryDetailTabItem<LaboratoryDetailTab>[] {
  const { hasPhysical, deviceCount } = options;
  const sharedTabs: LaboratoryDetailTabItem<LaboratoryDetailTab>[] = [
    {
      id: "simulation",
      label: translate("laboratories.tabs.simulation"),
      icon: Box,
    },
    {
      id: "workflow",
      label: translate("laboratories.tabs.workflow"),
      icon: Workflow,
    },
    {
      id: "settings",
      label: translate("laboratories.tabs.settings"),
      icon: Settings,
    },
  ];
  if (!hasPhysical) {
    return sharedTabs;
  }
  return [
    {
      id: "overview",
      label: translate("laboratories.tabs.overview"),
      icon: LayoutGrid,
    },
    {
      id: "devices",
      label: translate("laboratories.tabs.devices"),
      icon: Cpu,
      count: deviceCount,
    },
    ...sharedTabs,
  ];
}

export interface LaboratoryDetailShellProps<TTab extends string = string> {
  readonly slotName?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: string;
  readonly badge?: {
    readonly label: string;
    readonly tone: "physical" | "virtual";
  };
  readonly status?: {
    readonly label: string;
    readonly tone: "online" | "starting" | "offline";
  };
  readonly tabs?: readonly LaboratoryDetailTabItem<TTab>[];
  readonly activeTab?: TTab;
  readonly onTabChange?: (tab: TTab) => void;
  readonly panels?: readonly LaboratoryDetailPanelItem<TTab>[];
  readonly actions?: ReactNode;
  readonly alerts?: ReactNode;
  readonly onBack?: () => void;
  readonly backLabel?: string;
  readonly children?: ReactNode;
}

function statusDotClass(tone: "online" | "starting" | "offline"): string {
  if (tone === "online") {
    return "osdl:bg-emerald-500 osdl:dark:bg-emerald-400";
  }
  if (tone === "starting") {
    return "osdl:bg-amber-500 osdl:motion-safe:animate-pulse osdl:dark:bg-amber-400";
  }
  return "osdl:bg-muted-foreground/45";
}

function iconTileClass(tone?: "physical" | "virtual"): string {
  if (tone === "virtual") {
    return "osdl:border-indigo-500/25 osdl:bg-indigo-500/10 osdl:text-indigo-600 osdl:dark:border-indigo-400/25 osdl:dark:text-indigo-300";
  }
  if (tone === "physical") {
    return "osdl:border-emerald-500/25 osdl:bg-emerald-500/10 osdl:text-emerald-700 osdl:dark:border-emerald-400/25 osdl:dark:text-emerald-300";
  }
  return "osdl:border-border osdl:bg-muted osdl:text-foreground";
}

function badgeToneClass(tone: "physical" | "virtual"): string {
  if (tone === "virtual") {
    return "osdl:border-indigo-500/25 osdl:bg-indigo-500/[0.08] osdl:text-indigo-700 osdl:dark:border-indigo-400/25 osdl:dark:bg-indigo-400/[0.12] osdl:dark:text-indigo-300";
  }
  return "osdl:border-emerald-500/25 osdl:bg-emerald-500/[0.08] osdl:text-emerald-700 osdl:dark:border-emerald-400/25 osdl:dark:bg-emerald-400/[0.12] osdl:dark:text-emerald-300";
}

function horizontalScrollMask(
  left: boolean,
  right: boolean,
): string | undefined {
  if (!left && !right) return undefined;
  const start = left
    ? `transparent 0, black ${TAB_SCROLL_FADE_PX}px`
    : "black 0";
  const end = right
    ? `black calc(100% - ${TAB_SCROLL_FADE_PX}px), transparent 100%`
    : "black 100%";
  return `linear-gradient(to right, ${start}, ${end})`;
}

function scrollActiveTabIntoHorizontalView(
  list: HTMLElement,
  trigger: HTMLElement,
  smooth: boolean,
): void {
  const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
  if (maxScroll <= TAB_SCROLL_EDGE_EPSILON_PX) return;
  const listRect = list.getBoundingClientRect();
  const triggerRect = trigger.getBoundingClientRect();
  if (listRect.width <= 0 || triggerRect.width <= 0) return;
  const inset = Math.min(
    TAB_SCROLL_FADE_PX,
    Math.max(0, (list.clientWidth - triggerRect.width) / 2),
  );
  const relativeLeft = triggerRect.left - listRect.left + list.scrollLeft;
  const relativeRight = relativeLeft + triggerRect.width;
  let nextScrollLeft: number | null = null;
  if (relativeLeft < list.scrollLeft + inset) {
    nextScrollLeft = Math.max(0, relativeLeft - inset);
  } else if (relativeRight > list.scrollLeft + list.clientWidth - inset) {
    nextScrollLeft = Math.min(
      maxScroll,
      relativeRight - list.clientWidth + inset,
    );
  }
  if (
    nextScrollLeft === null ||
    Math.abs(nextScrollLeft - list.scrollLeft) < 1
  ) {
    return;
  }
  if (typeof list.scrollTo === "function") {
    list.scrollTo({
      left: nextScrollLeft,
      behavior: smooth ? "smooth" : "auto",
    });
  } else {
    list.scrollLeft = nextScrollLeft;
  }
}

function useHorizontalTabScroll({
  activeTab,
  reveal,
  tabSignature,
}: {
  readonly activeTab: string | undefined;
  readonly reveal: boolean;
  readonly tabSignature: string;
}) {
  const reducedMotion = Boolean(useReducedMotionConfig());
  const listRef = useRef<HTMLDivElement | null>(null);
  const wasRevealedRef = useRef(false);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  const syncScrollEdges = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const left = list.scrollLeft > TAB_SCROLL_EDGE_EPSILON_PX;
    const right =
      list.scrollWidth - list.clientWidth - list.scrollLeft >
      TAB_SCROLL_EDGE_EPSILON_PX;
    setScrollEdges((current) =>
      current.left === left && current.right === right
        ? current
        : { left, right },
    );
  }, []);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    syncScrollEdges();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncScrollEdges);
    observer.observe(list);
    return () => observer.disconnect();
  }, [syncScrollEdges]);

  useLayoutEffect(() => {
    syncScrollEdges();
  }, [syncScrollEdges, tabSignature]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const handleWheel = (event: WheelEvent) => {
      const maxScroll = list.scrollWidth - list.clientWidth;
      if (maxScroll <= TAB_SCROLL_EDGE_EPSILON_PX) return;
      if (
        event.deltaY === 0 ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX)
      ) {
        return;
      }
      const deltaPx =
        event.deltaMode === 1
          ? event.deltaY * 16
          : event.deltaMode === 2
            ? event.deltaY * list.clientWidth
            : event.deltaY;
      const nextScrollLeft = Math.max(
        0,
        Math.min(maxScroll, list.scrollLeft + deltaPx),
      );
      if (Math.abs(nextScrollLeft - list.scrollLeft) < 0.5) {
        return;
      }
      event.preventDefault();
      list.scrollLeft = nextScrollLeft;
      syncScrollEdges();
    };
    list.addEventListener("wheel", handleWheel, { passive: false });
    return () => list.removeEventListener("wheel", handleWheel);
  }, [syncScrollEdges]);

  useLayoutEffect(() => {
    const alreadyVisible = wasRevealedRef.current;
    wasRevealedRef.current = reveal;
    if (!reveal) return;
    const list = listRef.current;
    if (!list) return;
    const activeTrigger = list.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    if (activeTrigger) {
      scrollActiveTabIntoHorizontalView(
        list,
        activeTrigger,
        alreadyVisible && !reducedMotion,
      );
    }
    syncScrollEdges();
  }, [activeTab, reducedMotion, reveal, syncScrollEdges]);

  const maskImage = horizontalScrollMask(scrollEdges.left, scrollEdges.right);
  return {
    listRef,
    scrollEdges,
    syncScrollEdges,
    maskStyle: maskImage
      ? { maskImage, WebkitMaskImage: maskImage }
      : undefined,
  };
}

function DetailBackButton({
  label,
  size,
  onClick,
}: {
  readonly label: string;
  readonly size: "sm" | "md";
  readonly onClick: () => void;
}) {
  const buttonSizeClass =
    size === "md"
      ? "osdl:size-9 osdl:border osdl:border-border/70 osdl:bg-background osdl:hover:border-border osdl:hover:bg-accent/70"
      : "osdl:size-7 osdl:hover:bg-accent";
  const iconSizeClass = size === "md" ? "osdl:size-4" : "osdl:size-3.5";
  return (
    <button
      type="button"
      data-slot="laboratory-back-button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`osdl:grid osdl:shrink-0 osdl:cursor-pointer osdl:place-items-center osdl:rounded-sm osdl:text-muted-foreground osdl:transition-colors osdl:hover:text-foreground osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring ${buttonSizeClass}`}
    >
      <ArrowLeft aria-hidden="true" className={iconSizeClass} />
    </button>
  );
}

function DetailTabList<TTab extends string>({
  tabs,
  activeTab,
  reveal = true,
  label,
  highlightId,
  size,
  showCounts,
  mirror = false,
}: {
  readonly tabs: readonly LaboratoryDetailTabItem<TTab>[];
  readonly activeTab?: TTab;
  readonly reveal?: boolean;
  readonly label: string;
  readonly highlightId: string;
  readonly size: "sm" | "md";
  readonly showCounts: boolean;
  readonly mirror?: boolean;
}) {
  const tabSignature = tabs
    .map(
      (tab) => `${tab.id}:${tab.label}:${showCounts ? (tab.count ?? "") : ""}`,
    )
    .join("|");
  const { listRef, scrollEdges, syncScrollEdges, maskStyle } =
    useHorizontalTabScroll({
      activeTab,
      reveal,
      tabSignature,
    });

  return (
    <AnimatedTabsList
      ref={listRef}
      variant="underline"
      size={size}
      mirror={mirror}
      highlightId={highlightId}
      aria-label={label}
      onScroll={syncScrollEdges}
      data-scroll-left={scrollEdges.left ? "true" : "false"}
      data-scroll-right={scrollEdges.right ? "true" : "false"}
      style={maskStyle}
      className="osdl:max-w-full osdl:overflow-x-auto osdl:overflow-y-hidden osdl:touch-pan-x osdl:[scrollbar-width:none]"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <AnimatedTabsTrigger
            key={tab.id}
            value={tab.id}
            data-tab={tab.id}
            aria-label={tab.label}
          >
            <Icon
              aria-hidden="true"
              className={`${
                size === "md" ? "osdl:size-4" : "osdl:size-3.5"
              } osdl:shrink-0 osdl:opacity-75 osdl:transition-opacity osdl:group-hover/tab:opacity-100 osdl:group-aria-selected/tab:opacity-100`}
            />
            <span>{tab.label}</span>
            {showCounts && tab.count !== undefined && (
              <span className="osdl:rounded-[3px] osdl:bg-foreground/[0.07] osdl:px-1.5 osdl:py-px osdl:font-mono osdl:text-[11px] osdl:leading-tight osdl:text-muted-foreground osdl:tabular-nums osdl:transition-colors osdl:group-aria-selected/tab:bg-foreground/[0.12] osdl:group-aria-selected/tab:text-foreground">
                {tab.count}
              </span>
            )}
          </AnimatedTabsTrigger>
        );
      })}
    </AnimatedTabsList>
  );
}

export function LaboratoryDetailShell<TTab extends string = string>({
  slotName = "laboratory-detail-shell",
  title,
  subtitle,
  icon,
  badge,
  status,
  tabs,
  activeTab,
  onTabChange,
  panels,
  actions,
  alerts,
  onBack,
  backLabel,
  children,
}: LaboratoryDetailShellProps<TTab>) {
  const { t: translate } = useTranslation();
  const reducedMotion = Boolean(useReducedMotionConfig());
  const parentPaneVisible = useSurfacePaneVisible();
  const parentPaneActive = useSurfacePaneActive();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [floating, setFloating] = useState(false);
  const resolvedBackLabel =
    backLabel ?? translate("laboratories.backToGallery");
  const customIcon = isCustomLaboratoryIcon(icon);
  const floatingLogoLabel = status ? `${title} · ${status.label}` : title;
  const visibleTabs = tabs && tabs.length > 0 && onTabChange ? tabs : null;
  const resolvedActiveTab = activeTab ?? visibleTabs?.[0]?.id;
  const activePanelIsViewport = Boolean(
    panels?.some(
      (panel) => panel.id === resolvedActiveTab && panel.layout === "viewport",
    ),
  );
  const previousActiveTabRef = useRef(resolvedActiveTab);

  useLayoutEffect(() => {
    if (previousActiveTabRef.current === resolvedActiveTab) return;
    previousActiveTabRef.current = resolvedActiveTab;
    if (scrollRef.current && scrollRef.current.scrollTop > 0) {
      scrollRef.current.scrollTop = 0;
      setFloating(false);
    }
  }, [resolvedActiveTab]);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const shouldFloat = container.scrollTop > SCROLL_FLOAT_THRESHOLD_PX;
    setFloating((current) => (current === shouldFloat ? current : shouldFloat));
  }, []);

  const setScrollContainer = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    if (!node) {
      setFloating(false);
    }
  }, []);

  const handleSelectTab = useCallback(
    (nextTab: TTab) => {
      if (nextTab === resolvedActiveTab) return;
      onTabChange?.(nextTab);
    },
    [onTabChange, resolvedActiveTab],
  );

  const rootClassName =
    "osdl:relative osdl:flex osdl:min-h-0 osdl:flex-1 osdl:flex-col osdl:overflow-hidden osdl:bg-muted/25";

  const shellContent = (
    <>
      <div
        ref={setScrollContainer}
        data-slot="laboratory-detail-scroll"
        onScroll={handleScroll}
        className="custom-scrollbar osdl:flex osdl:min-h-0 osdl:flex-1 osdl:flex-col osdl:overflow-y-auto"
        style={{ scrollbarGutter: "stable" }}
      >
        <header
          data-slot="laboratory-detail-header"
          className="osdl:shrink-0 osdl:border-b osdl:border-border/80 osdl:bg-background"
        >
          <div
            className={`osdl:mx-auto osdl:w-full osdl:max-w-7xl osdl:px-4 osdl:pt-4 osdl:@[760px]/laboratory:px-6 osdl:@[760px]/laboratory:pt-5 ${
              visibleTabs ? "osdl:pb-0" : "osdl:pb-5"
            }`}
          >
            <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-x-6 osdl:gap-y-3">
              <div
                data-slot="laboratory-header-identity"
                className="osdl:flex osdl:min-w-0 osdl:flex-[1_1_240px] osdl:items-center osdl:gap-3"
              >
                {onBack && (
                  <DetailBackButton
                    label={resolvedBackLabel}
                    size="md"
                    onClick={onBack}
                  />
                )}
                <span
                  data-slot="laboratory-header-logo"
                  className={`osdl:grid osdl:size-10 osdl:shrink-0 osdl:place-items-center osdl:overflow-hidden osdl:rounded-sm osdl:border ${
                    customIcon
                      ? "osdl:border-border/80 osdl:bg-muted/30"
                      : iconTileClass(badge?.tone)
                  }`}
                >
                  <LaboratoryProfileIcon
                    icon={icon}
                    fill
                    className="osdl:size-5"
                  />
                </span>
                <div className="osdl:min-w-0">
                  <div className="osdl:flex osdl:min-w-0 osdl:items-center osdl:gap-2">
                    <h1
                      title={title}
                      className="osdl:truncate osdl:text-lg osdl:font-semibold osdl:tracking-tight osdl:text-foreground osdl:@[760px]/laboratory:text-xl"
                    >
                      {title}
                    </h1>
                    {badge && (
                      <span
                        className={`osdl:shrink-0 osdl:rounded-[3px] osdl:border osdl:px-1.5 osdl:py-0.5 osdl:text-[11px] osdl:leading-none osdl:font-medium ${badgeToneClass(
                          badge.tone,
                        )}`}
                      >
                        {badge.label}
                      </span>
                    )}
                  </div>
                  {(status || subtitle) && (
                    <p className="osdl:mt-1 osdl:flex osdl:items-center osdl:gap-1.5 osdl:text-xs osdl:text-muted-foreground">
                      {status && (
                        <>
                          <span
                            aria-hidden="true"
                            className={`osdl:size-1.5 osdl:shrink-0 osdl:rounded-full ${statusDotClass(
                              status.tone,
                            )}`}
                          />
                          <span className="osdl:shrink-0">{status.label}</span>
                        </>
                      )}
                      {subtitle && (
                        <span className="osdl:truncate" title={subtitle}>
                          {status ? `· ${subtitle}` : subtitle}
                        </span>
                      )}
                    </p>
                  )}
                </div>
              </div>

              {actions && (
                <div
                  role="group"
                  aria-label={title}
                  className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-center osdl:gap-2"
                >
                  {actions}
                </div>
              )}
            </div>

            {visibleTabs && (
              <div className="osdl:mt-4 osdl:-mb-px osdl:-mx-0.5 osdl:flex osdl:min-w-0">
                <DetailTabList
                  tabs={visibleTabs}
                  activeTab={resolvedActiveTab}
                  label={title}
                  highlightId="header"
                  size="md"
                  showCounts
                />
              </div>
            )}
          </div>
        </header>

        {alerts}
        {visibleTabs && panels && panels.length > 0 ? (
          <AnimatedTabsContents
            keepMounted="visited"
            fillHeight={activePanelIsViewport}
            style={activePanelIsViewport ? { minHeight: 440 } : undefined}
          >
            {panels.map((panel) => {
              const isActive = panel.id === resolvedActiveTab;
              const isViewport = panel.layout === "viewport";
              return (
                <AnimatedTabsContent
                  key={panel.id}
                  value={panel.id}
                  className={
                    isViewport
                      ? "osdl:flex osdl:min-h-[440px] osdl:flex-1 osdl:flex-col"
                      : undefined
                  }
                >
                  <ViewActiveProvider
                    visible={parentPaneVisible && isActive}
                    active={parentPaneActive && isActive}
                  >
                    {panel.content}
                  </ViewActiveProvider>
                </AnimatedTabsContent>
              );
            })}
          </AnimatedTabsContents>
        ) : (
          children
        )}
      </div>

      <div
        data-slot="laboratory-floating-nav"
        data-floating={floating ? "true" : "false"}
        aria-hidden={!floating}
        inert={!floating}
        className="osdl:@container/floating-nav osdl:pointer-events-none osdl:absolute osdl:inset-x-0 osdl:top-3 osdl:z-30 osdl:flex osdl:justify-center osdl:px-3 osdl:@[760px]/laboratory:px-4"
      >
        <motion.div
          initial={false}
          animate={
            floating
              ? { opacity: 1, y: 0, scale: 1 }
              : { opacity: 0, y: -12, scale: 0.98 }
          }
          transition={{
            duration: reducedMotion ? 0 : 0.2,
            ease: [0.22, 1, 0.36, 1],
          }}
          className={`${
            floating ? "osdl:pointer-events-auto" : "osdl:pointer-events-none"
          } osdl:flex osdl:min-h-11 osdl:w-full osdl:max-w-7xl osdl:items-stretch osdl:justify-between osdl:gap-2 osdl:@[600px]/floating-nav:gap-3 osdl:@[760px]/floating-nav:gap-4 osdl:rounded-sm osdl:border osdl:border-border/80 osdl:bg-background/90 osdl:px-2 osdl:@[600px]/floating-nav:px-2.5 osdl:@[760px]/floating-nav:px-3 osdl:shadow-[0_10px_28px_-10px_rgba(0,0,0,0.2)] osdl:backdrop-blur-xl osdl:dark:border-white/12 osdl:dark:bg-card/92 osdl:dark:shadow-[0_14px_36px_-12px_rgba(0,0,0,0.72)]`}
        >
          <div className="osdl:flex osdl:min-w-0 osdl:shrink-0 osdl:@[760px]/floating-nav:shrink osdl:items-center osdl:gap-1.5 osdl:@[760px]/floating-nav:gap-2 osdl:py-1.5">
            {onBack && (
              <DetailBackButton
                label={resolvedBackLabel}
                size="sm"
                onClick={onBack}
              />
            )}
            <span
              role="img"
              data-slot="laboratory-floating-logo"
              title={floatingLogoLabel}
              aria-label={floatingLogoLabel}
              className={`osdl:relative osdl:grid osdl:size-7 osdl:shrink-0 osdl:place-items-center osdl:rounded-sm osdl:border ${
                customIcon
                  ? "osdl:border-border/80 osdl:bg-muted/30"
                  : iconTileClass(badge?.tone)
              }`}
            >
              <span className="osdl:grid osdl:size-full osdl:place-items-center osdl:overflow-hidden osdl:rounded-[inherit]">
                <LaboratoryProfileIcon
                  icon={icon}
                  fill
                  className="osdl:size-3.5"
                />
              </span>
              {status && (
                <span
                  aria-hidden="true"
                  className={`osdl:absolute osdl:-right-0.5 osdl:-bottom-0.5 osdl:size-2 osdl:rounded-full osdl:ring-2 osdl:ring-background osdl:dark:ring-card ${statusDotClass(
                    status.tone,
                  )}`}
                />
              )}
            </span>
            <span
              data-slot="laboratory-floating-title"
              title={title}
              className="osdl:hidden osdl:max-w-[150px] osdl:truncate osdl:text-xs osdl:font-semibold osdl:text-foreground osdl:@[760px]/floating-nav:inline osdl:@[920px]/floating-nav:max-w-[220px] osdl:@[920px]/floating-nav:text-sm"
            >
              {title}
            </span>
          </div>

          {visibleTabs && (
            <div className="osdl:flex osdl:min-w-0 osdl:flex-1 osdl:items-stretch osdl:justify-center osdl:-mb-px">
              <DetailTabList
                tabs={visibleTabs}
                activeTab={resolvedActiveTab}
                reveal={floating}
                label={title}
                highlightId="floating"
                size="sm"
                showCounts={false}
                mirror
              />
            </div>
          )}

          {actions && (
            <div className="osdl:flex osdl:shrink-0 osdl:items-center osdl:gap-1.5 osdl:py-1.5">
              {actions}
            </div>
          )}
        </motion.div>
      </div>
    </>
  );

  if (visibleTabs) {
    return (
      <AnimatedTabs
        value={resolvedActiveTab}
        onValueChange={handleSelectTab}
        data-slot={slotName}
        className={rootClassName}
      >
        {shellContent}
      </AnimatedTabs>
    );
  }

  return (
    <div data-slot={slotName} className={rootClassName}>
      {shellContent}
    </div>
  );
}
