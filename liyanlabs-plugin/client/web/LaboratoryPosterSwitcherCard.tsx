import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { LoaderCircle, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import type {
  LaboratoryProfile,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../shared/contract";
import { LaboratoryProfileIcon } from "./LaboratoryIconPicker";
import {
  liveFeedDeviceCount,
  posterFallbackBackdropStyle,
  resolveConnectionIcon,
  resolveConnectionTitle,
  resolveLaboratoryVisualMeta,
  type LaboratoryLiveFeed,
} from "./laboratoryPresentation";
import { useLaboratoryPoster } from "./laboratoryPosterRenderer";

export type SwitcherKeyDirection = "prev" | "next" | "first" | "last";

export interface LaboratoryPosterSwitcherCardProps {
  readonly connection: SavedLaboratoryConnection;
  readonly active: boolean;
  readonly connectedState?: string;
  readonly liveProfile?: LaboratoryProfile | null;
  readonly simulationStatus?: SimulationStatus | null;
  readonly focused: boolean;
  readonly entering: boolean;
  readonly busy: boolean;
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly liveFeed?: LaboratoryLiveFeed;
  readonly onRegisterButton?: (
    laboratoryId: string,
    node: HTMLButtonElement | null,
  ) => void;
  readonly onFocus: (connection: SavedLaboratoryConnection) => void;
  readonly onSelect: (connection: SavedLaboratoryConnection) => void;
  readonly onDelete: (connection: SavedLaboratoryConnection) => void;
  readonly onKeyNavigate: (
    laboratoryId: string,
    direction: SwitcherKeyDirection,
  ) => void;
}

export function LaboratoryPosterSwitcherCard({
  connection,
  active,
  connectedState = "",
  liveProfile,
  simulationStatus = null,
  focused,
  entering,
  busy,
  dark,
  reducedMotion,
  liveFeed,
  onRegisterButton,
  onFocus,
  onSelect,
  onDelete,
  onKeyNavigate,
}: LaboratoryPosterSwitcherCardProps) {
  const { t: translate } = useTranslation();
  const cardRef = useRef<HTMLElement | null>(null);
  const wasFocusedOnPointerDownRef = useRef<boolean | null>(null);
  const [inViewport, setInViewport] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    if (inViewport) return;
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setInViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inViewport]);

  const poster = useLaboratoryPoster({
    connection,
    isActiveConnected: active && connectedState === "running",
    simulationStatus: active ? simulationStatus : null,
    dark,
    visible: inViewport || focused,
    priority: focused ? "high" : "normal",
    liveFeed,
  });

  const activeProfile = active ? liveProfile : null;
  const title = resolveConnectionTitle(connection, translate, activeProfile);
  const icon = resolveConnectionIcon(connection, activeProfile);
  const visual = resolveLaboratoryVisualMeta({
    connection,
    isConnected: active,
    connectedState,
    simulationStatus: active ? simulationStatus : null,
    liveDeviceCount: liveFeedDeviceCount(liveFeed),
    busy,
    translate,
  });

  const attachButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      onRegisterButton?.(connection.id, node);
    },
    [connection.id, onRegisterButton],
  );

  const handleActionClick = (
    event: MouseEvent<HTMLButtonElement>,
    callback: (target: SavedLaboratoryConnection) => void,
  ) => {
    event.stopPropagation();
    callback(connection);
  };

  const handleCardKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onKeyNavigate(connection.id, "prev");
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onKeyNavigate(connection.id, "next");
    } else if (event.key === "Home") {
      event.preventDefault();
      onKeyNavigate(connection.id, "first");
    } else if (event.key === "End") {
      event.preventDefault();
      onKeyNavigate(connection.id, "last");
    }
  };

  return (
    <motion.article
      ref={cardRef}
      data-slot="laboratory-card"
      data-lab-id={connection.id}
      data-lab-kind={connection.has_physical ? "physical" : "virtual"}
      data-active={active ? "true" : "false"}
      data-focused={focused ? "true" : "false"}
      animate={
        reducedMotion
          ? undefined
          : { y: focused ? -10 : 0, scale: focused ? 1.015 : 0.99 }
      }
      whileHover={
        reducedMotion
          ? undefined
          : { y: focused ? -12 : -7, scale: focused ? 1.02 : 1.01 }
      }
      transition={{
        duration: reducedMotion ? 0 : 0.24,
        ease: [0.22, 1, 0.36, 1],
      }}
      className={`osdl:group/poster osdl:relative osdl:h-[148px] osdl:w-[264px] osdl:shrink-0 osdl:snap-start osdl:overflow-hidden osdl:rounded-sm osdl:bg-neutral-950/82 osdl:backdrop-blur-xl osdl:transition-[opacity,box-shadow] osdl:duration-200 osdl:@[760px]/laboratory:h-[164px] osdl:@[760px]/laboratory:w-[300px] osdl:@[1120px]/laboratory:h-[176px] osdl:@[1120px]/laboratory:w-[328px] ${
        focused
          ? "osdl:opacity-100 osdl:shadow-[0_28px_56px_-14px_rgba(0,0,0,0.92),0_12px_24px_-8px_rgba(0,0,0,0.72),0_0_0_1px_rgba(255,255,255,0.28)] osdl:ring-1 osdl:ring-inset osdl:ring-white/80"
          : "osdl:opacity-88 osdl:shadow-[0_18px_36px_-14px_rgba(0,0,0,0.78),0_6px_14px_-6px_rgba(0,0,0,0.58)] osdl:ring-1 osdl:ring-inset osdl:ring-white/22 osdl:hover:opacity-100 osdl:hover:shadow-[0_24px_46px_-14px_rgba(0,0,0,0.88),0_10px_20px_-8px_rgba(0,0,0,0.68)] osdl:hover:ring-white/48"
      }`}
      style={posterFallbackBackdropStyle(connection.has_physical, dark)}
    >
      {!poster.url && (
        <div
          aria-hidden="true"
          className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:flex osdl:items-center osdl:justify-end osdl:pr-5"
        >
          <LaboratoryProfileIcon
            icon={icon}
            className="osdl:size-14 osdl:text-white/[0.10]"
            imageClassName="osdl:block osdl:size-12 osdl:rounded-sm osdl:object-cover osdl:opacity-25"
          />
        </div>
      )}

      {poster.url && (
        <img
          src={poster.url}
          alt=""
          aria-hidden="true"
          draggable={false}
          data-slot="laboratory-poster-image"
          className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:size-full osdl:object-cover osdl:transition-transform osdl:duration-500 osdl:ease-out osdl:group-hover/poster:scale-[1.04]"
        />
      )}

      <div
        aria-hidden="true"
        className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:bg-gradient-to-t osdl:from-black/86 osdl:via-black/32 osdl:to-black/8"
      />

      <div
        aria-hidden="true"
        className={`osdl:pointer-events-none osdl:absolute osdl:inset-x-0 osdl:top-0 osdl:z-20 osdl:h-px osdl:bg-gradient-to-r osdl:from-transparent osdl:to-transparent ${
          focused ? "osdl:via-white/80" : "osdl:via-white/35"
        }`}
      />

      <button
        ref={attachButtonRef}
        type="button"
        disabled={busy}
        aria-pressed={active}
        aria-current={focused ? "true" : undefined}
        onKeyDown={handleCardKeyDown}
        onPointerDown={() => {
          wasFocusedOnPointerDownRef.current = focused;
        }}
        onPointerCancel={() => {
          wasFocusedOnPointerDownRef.current = null;
        }}
        onBlur={() => {
          wasFocusedOnPointerDownRef.current = null;
        }}
        onFocus={() => {
          if (!focused) {
            onFocus(connection);
          }
        }}
        onClick={() => {
          const wasFocused = wasFocusedOnPointerDownRef.current ?? focused;
          wasFocusedOnPointerDownRef.current = null;
          if (wasFocused) {
            onSelect(connection);
          } else {
            onFocus(connection);
          }
        }}
        className="osdl:relative osdl:z-10 osdl:flex osdl:size-full osdl:cursor-pointer osdl:flex-col osdl:justify-between osdl:border-0 osdl:bg-transparent osdl:p-4 osdl:text-left osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-white/85 osdl:focus-visible:ring-inset osdl:disabled:cursor-not-allowed"
      >
        <span className="osdl:flex osdl:items-center osdl:justify-between osdl:gap-1.5 osdl:pr-20">
          <span className="osdl:inline-flex osdl:max-w-full osdl:items-center osdl:gap-1.5 osdl:rounded-[3px] osdl:bg-black/50 osdl:px-2 osdl:py-0.5 osdl:text-[11px] osdl:font-medium osdl:text-white/92 osdl:ring-1 osdl:ring-inset osdl:ring-white/14 osdl:backdrop-blur-md">
            <span
              aria-hidden="true"
              className={`osdl:size-1.5 osdl:shrink-0 osdl:rounded-full ${visual.statusDotClass}`}
            />
            <span className="osdl:truncate">{visual.statusText}</span>
          </span>
        </span>

        <span className="osdl:block osdl:min-w-0 osdl:space-y-1">
          <span className="osdl:flex osdl:items-center osdl:gap-1.5">
            <LaboratoryProfileIcon
              icon={icon}
              className={`osdl:size-3.5 osdl:shrink-0 ${visual.accentTextClass}`}
              imageClassName="osdl:block osdl:size-3.5 osdl:shrink-0 osdl:rounded-[2px] osdl:object-cover"
            />
            <span
              className={`osdl:text-[11px] osdl:font-medium osdl:tracking-[0.06em] osdl:uppercase ${visual.accentTextClass}`}
            >
              {visual.kindLabel}
            </span>
          </span>

          <span
            title={title}
            className="osdl:block osdl:truncate osdl:text-[15px] osdl:leading-snug osdl:font-semibold osdl:tracking-tight osdl:text-white"
          >
            {title}
          </span>

          <span
            title={visual.metaLine}
            className="osdl:block osdl:truncate osdl:font-mono osdl:text-[11px] osdl:text-white/72"
          >
            {visual.metaLine}
          </span>
        </span>
      </button>

      {visual.canDelete && (
        <div
          role="group"
          aria-label={title}
          onClick={(event) => event.stopPropagation()}
          className="osdl:absolute osdl:top-3 osdl:right-3 osdl:z-20 osdl:flex osdl:items-center osdl:gap-0.5 osdl:rounded-sm osdl:bg-black/55 osdl:p-0.5 osdl:opacity-0 osdl:ring-1 osdl:ring-inset osdl:ring-white/16 osdl:backdrop-blur-md osdl:transition-opacity osdl:duration-150 osdl:group-focus-within/poster:opacity-100 osdl:group-hover/poster:opacity-100"
        >
          <button
            type="button"
            disabled={visual.deleteDisabled}
            aria-label={translate("laboratories.deleteAction")}
            title={visual.deleteTitle}
            onClick={(event) => handleActionClick(event, onDelete)}
            className="osdl:grid osdl:size-7 osdl:cursor-pointer osdl:place-items-center osdl:rounded-[3px] osdl:text-white/82 osdl:transition-colors osdl:hover:bg-destructive/80 osdl:hover:text-white osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-white/80 osdl:disabled:cursor-not-allowed osdl:disabled:opacity-40"
          >
            <Trash2 aria-hidden="true" className="osdl:size-3.5" />
          </button>
        </div>
      )}

      {entering && (
        <div
          role="status"
          className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:z-30 osdl:flex osdl:items-center osdl:justify-center osdl:gap-1.5 osdl:bg-black/55 osdl:text-xs osdl:font-medium osdl:text-white osdl:backdrop-blur-xs"
        >
          <LoaderCircle
            aria-hidden="true"
            className="osdl:size-3.5 osdl:motion-safe:animate-spin"
          />
          <span>{translate("laboratories.entering")}</span>
        </div>
      )}

      {active && (
        <span
          aria-hidden="true"
          data-slot="laboratory-card-active-bar"
          className={`osdl:pointer-events-none osdl:absolute osdl:inset-x-5 osdl:bottom-0 osdl:z-20 osdl:h-[2.5px] osdl:rounded-full ${visual.activeBarClass}`}
        />
      )}
    </motion.article>
  );
}
