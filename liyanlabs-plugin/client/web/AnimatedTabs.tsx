import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotionConfig,
  type HTMLMotionProps,
  type Transition,
} from "motion/react";

export type AnimatedTabsListVariant = "pill" | "underline";
export type AnimatedTabsListSize = "xs" | "sm" | "md";
export type AnimatedTabsKeepMounted = "all" | "visited";

interface AnimatedTabsContextValue {
  readonly activeValue: string;
  readonly baseId: string;
  readonly tabStopValue: string | undefined;
  readonly panelValues: ReadonlySet<string>;
  readonly handleValueChange: (value: string) => void;
  readonly registerTrigger: (value: string) => () => void;
  readonly registerPanel: (value: string) => () => void;
}

interface AnimatedTabsListContextValue {
  readonly variant: AnimatedTabsListVariant;
  readonly size: AnimatedTabsListSize;
  readonly fullWidth: boolean;
  readonly mirror: boolean;
  readonly listScope: string;
  readonly highlightLayoutId: string;
}

const AnimatedTabsContext = createContext<AnimatedTabsContextValue | null>(
  null,
);
const AnimatedTabsListContext =
  createContext<AnimatedTabsListContextValue | null>(null);

interface TabVariantSizeSpec {
  readonly list: string;
  readonly trigger?: string;
  readonly inner: string;
}

interface TabVariantSpec {
  readonly list: string;
  readonly trigger: string;
  readonly inner?: string;
  readonly highlight: string;
  readonly sizes: Record<AnimatedTabsListSize, TabVariantSizeSpec>;
}

const TRIGGER_TEXT_SIZE_CLASSES: Record<AnimatedTabsListSize, string> = {
  xs: "osdl:text-2xs",
  sm: "osdl:text-xs",
  md: "osdl:text-sm",
};

const TAB_VARIANT_STYLES: Record<AnimatedTabsListVariant, TabVariantSpec> = {
  pill: {
    list: "osdl:items-center osdl:justify-center osdl:rounded-sm osdl:border osdl:border-border/60 osdl:bg-muted/75 osdl:p-[3px]",
    trigger: "osdl:h-full osdl:rounded-[3px]",
    highlight:
      "osdl:inset-0 osdl:z-0 osdl:rounded-[3px] osdl:border osdl:border-border/60 osdl:bg-background osdl:shadow-2xs osdl:dark:border-white/12 osdl:dark:bg-white/[0.08]",
    sizes: {
      xs: {
        list: "osdl:h-7",
        trigger: "osdl:px-2 osdl:py-0.5",
        inner: "osdl:gap-1.5",
      },
      sm: {
        list: "osdl:h-8",
        trigger: "osdl:px-2.5 osdl:py-1",
        inner: "osdl:gap-1.5",
      },
      md: {
        list: "osdl:h-9",
        trigger: "osdl:px-3 osdl:py-1",
        inner: "osdl:gap-1.5",
      },
    },
  },
  underline: {
    list: "osdl:items-stretch osdl:gap-1",
    trigger:
      "osdl:self-stretch osdl:rounded-none osdl:px-0.5 osdl:focus-visible:ring-inset",
    inner:
      "osdl:rounded-sm osdl:transition-colors osdl:duration-150 osdl:group-hover/tab:bg-accent/70 osdl:dark:group-hover/tab:bg-white/[0.06]",
    highlight:
      "osdl:inset-x-0.5 osdl:bottom-0 osdl:z-10 osdl:h-[2px] osdl:rounded-t-[1px] osdl:bg-foreground",
    sizes: {
      xs: { list: "osdl:min-h-9", inner: "osdl:gap-1.5 osdl:px-2 osdl:py-0.5" },
      sm: {
        list: "osdl:min-h-10",
        inner: "osdl:gap-1.5 osdl:px-2.5 osdl:py-1",
      },
      md: { list: "osdl:min-h-11", inner: "osdl:gap-2 osdl:px-3 osdl:py-1.5" },
    },
  },
};

const HIGHLIGHT_SPRING: Transition = {
  type: "spring",
  stiffness: 360,
  damping: 32,
  bounce: 0,
};
const SLIDE_SPRING: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 32,
  bounce: 0,
};
const INSTANT_TRANSITION: Transition = { duration: 0 };
const PANEL_OPACITY_TRANSITION: Transition = {
  duration: 0.2,
  ease: [0.22, 1, 0.36, 1],
};

function joinClasses(
  ...values: readonly (string | false | null | undefined)[]
): string {
  return values.filter(Boolean).join(" ");
}

function idFragment(value: string): string {
  return value.replace(
    /[^A-Za-z0-9_-]/g,
    (character) => `_${character.charCodeAt(0).toString(16)}`,
  );
}

const primaryTabId = (baseId: string, value: string) =>
  `${baseId}-tab-${idFragment(value)}`;
const mirrorTabId = (baseId: string, listScope: string, value: string) =>
  `${baseId}-mirror-${idFragment(listScope)}-trigger-${idFragment(value)}`;
const panelId = (baseId: string, value: string) =>
  `${baseId}-panel-${idFragment(value)}`;

function useTabs(): AnimatedTabsContextValue {
  const context = useContext(AnimatedTabsContext);
  if (!context) {
    throw new Error(
      "AnimatedTabs components must be rendered inside AnimatedTabs",
    );
  }
  return context;
}

function useTabsList(): AnimatedTabsListContextValue {
  const context = useContext(AnimatedTabsListContext);
  if (!context) {
    throw new Error(
      "AnimatedTabsTrigger must be rendered inside AnimatedTabsList",
    );
  }
  return context;
}

function isInstantTransition(transition: Transition): boolean {
  if (transition.type === false) return true;
  return (
    "duration" in transition && transition.duration === 0 && !transition.delay
  );
}

function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>): void {
  const current = event.currentTarget;
  const list = current.closest('[role="tablist"]');
  if (!list) return;
  const vertical = list.getAttribute("aria-orientation") === "vertical";
  const step =
    event.key === "ArrowRight" || (vertical && event.key === "ArrowDown")
      ? 1
      : event.key === "ArrowLeft" || (vertical && event.key === "ArrowUp")
        ? -1
        : event.key === "Home"
          ? "first"
          : event.key === "End"
            ? "last"
            : null;
  if (step === null) return;
  const tabs = Array.from(
    list.querySelectorAll<HTMLElement>('[role="tab"]'),
  ).filter(
    (candidate) =>
      candidate.closest('[role="tablist"]') === list &&
      !candidate.hasAttribute("disabled") &&
      candidate.getAttribute("aria-disabled") !== "true",
  );
  const currentIndex = tabs.indexOf(current);
  if (currentIndex === -1) return;
  const nextTab =
    step === "first"
      ? tabs[0]
      : step === "last"
        ? tabs[tabs.length - 1]
        : tabs[(currentIndex + step + tabs.length) % tabs.length];
  if (!nextTab) return;
  event.preventDefault();
  nextTab.focus();
  nextTab.click();
}

function extractPanelValue(node: ReactNode): string | null {
  if (!isValidElement<{ value?: unknown }>(node)) return null;
  return typeof node.props.value === "string" ? node.props.value : null;
}

export interface AnimatedTabsProps<TValue extends string = string> extends Omit<
  ComponentPropsWithoutRef<"div">,
  "defaultValue"
> {
  readonly value?: TValue;
  readonly defaultValue?: TValue;
  readonly onValueChange?: (value: TValue) => void;
  readonly children: ReactNode;
}

export function AnimatedTabs<TValue extends string = string>({
  value,
  defaultValue,
  onValueChange,
  className,
  children,
  ...props
}: AnimatedTabsProps<TValue>) {
  const baseId = useId();
  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState<
    string | undefined
  >(defaultValue);
  const [triggerValues, setTriggerValues] = useState<readonly string[]>([]);
  const [panelValues, setPanelValues] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const registerTrigger = useCallback((triggerValue: string) => {
    setTriggerValues((current) =>
      current.includes(triggerValue) ? current : [...current, triggerValue],
    );
    return () =>
      setTriggerValues((current) =>
        current.filter((entry) => entry !== triggerValue),
      );
  }, []);

  const registerPanel = useCallback((panelValue: string) => {
    setPanelValues((current) =>
      current.has(panelValue) ? current : new Set(current).add(panelValue),
    );
    return () =>
      setPanelValues((current) => {
        if (!current.has(panelValue)) return current;
        const next = new Set(current);
        next.delete(panelValue);
        return next;
      });
  }, []);

  useEffect(() => {
    if (!isControlled && uncontrolledValue === undefined && triggerValues[0]) {
      setUncontrolledValue(triggerValues[0]);
    }
  }, [isControlled, triggerValues, uncontrolledValue]);

  const resolvedValue = value ?? uncontrolledValue ?? triggerValues[0] ?? "";
  const tabStopValue =
    triggerValues.length === 0 || triggerValues.includes(resolvedValue)
      ? resolvedValue
      : triggerValues[0];

  const handleValueChange = useCallback(
    (nextValue: string) => {
      if (!isControlled) setUncontrolledValue(nextValue);
      onValueChange?.(nextValue as TValue);
    },
    [isControlled, onValueChange],
  );

  const contextValue = useMemo<AnimatedTabsContextValue>(
    () => ({
      activeValue: resolvedValue,
      baseId,
      tabStopValue,
      panelValues,
      handleValueChange,
      registerTrigger,
      registerPanel,
    }),
    [
      baseId,
      handleValueChange,
      panelValues,
      registerPanel,
      registerTrigger,
      resolvedValue,
      tabStopValue,
    ],
  );

  return (
    <AnimatedTabsContext.Provider value={contextValue}>
      <div data-slot="animated-tabs" className={className} {...props}>
        {children}
      </div>
    </AnimatedTabsContext.Provider>
  );
}

export interface AnimatedTabsListProps extends ComponentPropsWithRef<"div"> {
  readonly variant?: AnimatedTabsListVariant;
  readonly size?: AnimatedTabsListSize;
  readonly fullWidth?: boolean;
  readonly mirror?: boolean;
  readonly highlightId?: string;
  readonly children: ReactNode;
}

export function AnimatedTabsList({
  variant = "pill",
  size = "md",
  fullWidth = false,
  mirror = false,
  highlightId,
  className,
  children,
  ...props
}: AnimatedTabsListProps) {
  const { baseId } = useTabs();
  const listId = useId();
  const listScope = highlightId ?? listId;
  const highlightLayoutId = `${baseId}-highlight-${idFragment(listScope)}`;

  const listContext = useMemo<AnimatedTabsListContextValue>(
    () => ({
      variant,
      size,
      fullWidth,
      mirror,
      listScope,
      highlightLayoutId,
    }),
    [fullWidth, highlightLayoutId, listScope, mirror, size, variant],
  );
  const variantStyle = TAB_VARIANT_STYLES[variant];

  return (
    <AnimatedTabsListContext.Provider value={listContext}>
      <div
        role="tablist"
        data-slot="animated-tabs-list"
        data-variant={variant}
        data-size={size}
        className={joinClasses(
          "osdl:relative osdl:inline-flex osdl:text-muted-foreground",
          variantStyle.list,
          variantStyle.sizes[size].list,
          fullWidth ? "osdl:w-full" : "osdl:w-fit",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </AnimatedTabsListContext.Provider>
  );
}

export interface AnimatedTabsTriggerProps extends Omit<
  ComponentPropsWithoutRef<"button">,
  "value"
> {
  readonly value: string;
  readonly children: ReactNode;
}

export function AnimatedTabsTrigger({
  value,
  disabled,
  className,
  onClick,
  onKeyDown,
  children,
  ...props
}: AnimatedTabsTriggerProps) {
  const {
    activeValue,
    baseId,
    tabStopValue,
    panelValues,
    handleValueChange,
    registerTrigger,
  } = useTabs();
  const { variant, size, fullWidth, mirror, listScope, highlightLayoutId } =
    useTabsList();
  const reducedMotion = Boolean(useReducedMotionConfig());
  const isActive = activeValue === value;
  const variantStyle = TAB_VARIANT_STYLES[variant];
  const sizeStyle = variantStyle.sizes[size];

  useEffect(
    () => (mirror ? undefined : registerTrigger(value)),
    [mirror, registerTrigger, value],
  );

  const triggerId = mirror
    ? mirrorTabId(baseId, listScope, value)
    : primaryTabId(baseId, value);

  return (
    <button
      type="button"
      role="tab"
      id={triggerId}
      data-slot="animated-tabs-trigger"
      data-variant={variant}
      data-state={isActive ? "active" : "inactive"}
      aria-selected={isActive}
      aria-controls={
        panelValues.has(value) ? panelId(baseId, value) : undefined
      }
      tabIndex={value === tabStopValue ? 0 : -1}
      disabled={disabled}
      className={joinClasses(
        "osdl:group/tab osdl:relative osdl:inline-flex osdl:cursor-pointer osdl:items-center osdl:justify-center osdl:whitespace-nowrap osdl:font-medium osdl:transition-colors osdl:duration-150 osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-ring/50 osdl:disabled:pointer-events-none osdl:disabled:opacity-50",
        variantStyle.trigger,
        isActive
          ? "osdl:text-foreground"
          : "osdl:text-muted-foreground osdl:hover:text-foreground",
        fullWidth ? "osdl:min-w-0 osdl:flex-1" : "osdl:shrink-0",
        TRIGGER_TEXT_SIZE_CLASSES[size],
        sizeStyle.trigger,
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) handleValueChange(value);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!event.defaultPrevented) moveTabFocus(event);
      }}
      {...props}
    >
      {isActive && (
        <motion.span
          layoutId={highlightLayoutId}
          aria-hidden="true"
          data-slot="animated-tabs-highlight"
          data-highlight-id={highlightLayoutId}
          transition={reducedMotion ? INSTANT_TRANSITION : HIGHLIGHT_SPRING}
          className={joinClasses(
            "osdl:pointer-events-none osdl:absolute",
            variantStyle.highlight,
          )}
        />
      )}
      <span
        className={joinClasses(
          "osdl:relative osdl:z-10 osdl:inline-flex osdl:min-w-0 osdl:items-center osdl:justify-center",
          variantStyle.inner,
          sizeStyle.inner,
        )}
      >
        {children}
      </span>
    </button>
  );
}

export interface AnimatedTabsContentsProps extends Omit<
  ComponentPropsWithoutRef<"div">,
  "children"
> {
  readonly keepMounted?: AnimatedTabsKeepMounted;
  readonly fillHeight?: boolean;
  readonly transition?: Transition;
  readonly children: ReactNode;
}

export function AnimatedTabsContents({
  keepMounted = "all",
  fillHeight = false,
  transition,
  className,
  style,
  children,
  ...props
}: AnimatedTabsContentsProps) {
  const { activeValue } = useTabs();
  const reducedMotion = Boolean(useReducedMotionConfig());
  const childrenArray = Children.toArray(children);
  const matchedIndex = childrenArray.findIndex(
    (child) => extractPanelValue(child) === activeValue,
  );
  const resolvedIndex = matchedIndex >= 0 ? matchedIndex : 0;
  const resolvedPanelValue =
    extractPanelValue(childrenArray[resolvedIndex]) ?? activeValue;
  const targetX = `${resolvedIndex * -100}%`;

  const [visitedValues, setVisitedValues] = useState<ReadonlySet<string>>(() =>
    keepMounted === "visited" && resolvedPanelValue
      ? new Set([resolvedPanelValue])
      : new Set(),
  );
  const [isSliding, setIsSliding] = useState(false);
  const trackX = useMotionValue(targetX);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const transitionRef = useRef<Transition>(transition ?? SLIDE_SPRING);
  const previousActiveRef = useRef({
    value: activeValue,
    index: resolvedIndex,
  });
  const activeRunRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    transitionRef.current = transition ?? SLIDE_SPRING;
  }, [transition]);

  useEffect(() => () => activeRunRef.current?.(), []);

  useEffect(() => {
    if (keepMounted !== "visited" || !resolvedPanelValue) return;
    setVisitedValues((current) => {
      if (current.has(resolvedPanelValue)) return current;
      const next = new Set(current);
      next.add(resolvedPanelValue);
      return next;
    });
  }, [keepMounted, resolvedPanelValue]);

  useLayoutEffect(() => {
    const previous = previousActiveRef.current;
    previousActiveRef.current = { value: activeValue, index: resolvedIndex };
    const snapToTarget = () => {
      activeRunRef.current?.();
      activeRunRef.current = null;
      trackX.jump(targetX);
      if (trackRef.current) {
        trackRef.current.style.transform = `translateX(${targetX})`;
      }
      setIsSliding(false);
    };

    const activeTransition = transitionRef.current;
    if (
      reducedMotion ||
      isInstantTransition(activeTransition) ||
      (previous.value === activeValue && previous.index !== resolvedIndex)
    ) {
      snapToTarget();
      return;
    }

    if (previous.value === activeValue || previous.index === resolvedIndex) {
      if (previous.value !== activeValue && activeRunRef.current) {
        snapToTarget();
      }
      return;
    }

    activeRunRef.current?.();
    let cancelled = false;
    const animation = animate(trackX, targetX, activeTransition);
    const cancel = () => {
      cancelled = true;
      animation.stop();
    };
    activeRunRef.current = cancel;
    setIsSliding(true);
    void animation.finished.then(
      () => {
        if (cancelled) return;
        if (activeRunRef.current === cancel) activeRunRef.current = null;
        setIsSliding(false);
      },
      () => {
        if (activeRunRef.current === cancel) activeRunRef.current = null;
      },
    );
  }, [activeValue, reducedMotion, resolvedIndex, targetX, trackX]);

  const effectiveSliding = isSliding && !reducedMotion;

  return (
    <div
      data-slot="animated-tabs-contents"
      style={{ overflowX: "clip", ...style }}
      className={joinClasses(
        "osdl:w-full",
        fillHeight
          ? "osdl:flex osdl:min-h-0 osdl:flex-1 osdl:flex-col osdl:overflow-y-hidden"
          : "osdl:shrink-0",
        className,
      )}
      {...props}
    >
      <motion.div
        ref={trackRef}
        data-slot="animated-tabs-track"
        data-active-index={resolvedIndex}
        data-track-x={targetX}
        data-sliding={effectiveSliding ? "true" : "false"}
        className={joinClasses(
          "osdl:flex",
          fillHeight
            ? "osdl:min-h-0 osdl:flex-1 osdl:items-stretch"
            : "osdl:items-start",
        )}
        style={{ x: trackX }}
      >
        {childrenArray.map((child, index) => {
          const panelValue = extractPanelValue(child);
          const isResolvedSlot = index === resolvedIndex;
          const shouldMount =
            keepMounted === "all" ||
            panelValue === null ||
            isResolvedSlot ||
            visitedValues.has(panelValue);
          const collapseInactive =
            !isResolvedSlot && !effectiveSliding && panelValue !== null;

          return (
            <div
              key={panelValue ?? index}
              data-slot="animated-tabs-slot"
              data-value={panelValue ?? undefined}
              data-state={isResolvedSlot ? "active" : "inactive"}
              className={joinClasses(
                "osdl:w-full osdl:min-w-0 osdl:shrink-0",
                fillHeight &&
                  !collapseInactive &&
                  "osdl:flex osdl:min-h-0 osdl:flex-col",
                collapseInactive && "osdl:h-0 osdl:overflow-hidden",
              )}
            >
              {shouldMount ? child : null}
            </div>
          );
        })}
      </motion.div>
    </div>
  );
}

export interface AnimatedTabsContentProps extends Omit<
  HTMLMotionProps<"div">,
  "children"
> {
  readonly value: string;
  readonly children: ReactNode;
}

export function AnimatedTabsContent({
  value,
  className,
  children,
  ...props
}: AnimatedTabsContentProps) {
  const { activeValue, baseId, registerPanel } = useTabs();
  const reducedMotion = Boolean(useReducedMotionConfig());
  const isActive = activeValue === value;

  useEffect(() => registerPanel(value), [registerPanel, value]);

  return (
    <motion.div
      role="tabpanel"
      id={panelId(baseId, value)}
      aria-labelledby={primaryTabId(baseId, value)}
      data-slot="animated-tabs-content"
      data-state={isActive ? "active" : "inactive"}
      aria-hidden={!isActive}
      inert={!isActive}
      initial={false}
      animate={{ opacity: isActive ? 1 : 0.45 }}
      transition={reducedMotion ? INSTANT_TRANSITION : PANEL_OPACITY_TRANSITION}
      className={joinClasses("osdl:outline-none", className)}
      {...props}
    >
      {children}
    </motion.div>
  );
}
