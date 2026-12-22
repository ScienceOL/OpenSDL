import { Button } from "@liyanlabs/plugin-ui";
import { ArrowRight, LoaderCircle, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";
import type {
  LaboratoryProfile,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../shared/contract";
import { LaboratoryProfileIcon } from "./LaboratoryIconPicker";
import {
  resolveConnectionDescription,
  resolveConnectionIcon,
  resolveConnectionTitle,
  resolveLaboratoryVisualMeta,
  type LaboratoryLiveFeed,
} from "./laboratoryPresentation";
import { useLaboratoryPoster } from "./laboratoryPosterRenderer";

export function LaboratoryHeroBackdrop({
  connection,
  isActiveConnected = false,
  liveProfile,
  simulationStatus = null,
  dark,
  reducedMotion,
  liveFeed,
}: {
  readonly connection: SavedLaboratoryConnection;
  readonly isActiveConnected?: boolean;
  readonly liveProfile?: LaboratoryProfile | null;
  readonly simulationStatus?: SimulationStatus | null;
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly liveFeed?: LaboratoryLiveFeed;
}) {
  const poster = useLaboratoryPoster({
    connection,
    isActiveConnected,
    simulationStatus: isActiveConnected ? simulationStatus : null,
    dark,
    visible: true,
    priority: "high",
    liveFeed,
  });
  const icon = resolveConnectionIcon(
    connection,
    isActiveConnected ? liveProfile : null,
  );

  return (
    <div
      data-slot="laboratory-hero-backdrop"
      data-lab-id={connection.id}
      aria-hidden="true"
      className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:z-0 osdl:overflow-hidden"
    >
      {!poster.url && (
        <div className="osdl:absolute osdl:inset-0 osdl:flex osdl:items-center osdl:justify-center osdl:pb-24">
          <LaboratoryProfileIcon
            icon={icon}
            className="osdl:size-44 osdl:text-white/[0.06]"
            imageClassName="osdl:block osdl:size-28 osdl:rounded-sm osdl:object-cover osdl:opacity-20"
          />
        </div>
      )}
      <AnimatePresence mode="sync" initial={false}>
        {poster.url && (
          <motion.img
            key={`${connection.id}:${dark ? "dark" : "light"}`}
            src={poster.url}
            alt=""
            draggable={false}
            data-slot="laboratory-hero-poster"
            data-lab-id={connection.id}
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0 : 0.36,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="osdl:absolute osdl:inset-0 osdl:size-full osdl:object-cover"
          />
        )}
      </AnimatePresence>
    </div>
  );
}

export function LaboratoryHeroShowcase({
  connection,
  isConnected = false,
  connectedState = "",
  liveProfile,
  simulationStatus = null,
  entering,
  busy,
  reducedMotion,
  liveDeviceCount,
  onSelect,
  onDelete,
}: {
  readonly connection: SavedLaboratoryConnection;
  readonly isConnected?: boolean;
  readonly connectedState?: string;
  readonly liveProfile?: LaboratoryProfile | null;
  readonly simulationStatus?: SimulationStatus | null;
  readonly entering: boolean;
  readonly busy: boolean;
  readonly reducedMotion: boolean;
  readonly liveDeviceCount: number;
  readonly onSelect: (connection: SavedLaboratoryConnection) => void;
  readonly onDelete: (connection: SavedLaboratoryConnection) => void;
}) {
  const { t: translate } = useTranslation();
  const activeProfile = isConnected ? liveProfile : null;
  const title = resolveConnectionTitle(connection, translate, activeProfile);
  const description = resolveConnectionDescription(connection, activeProfile);
  const icon = resolveConnectionIcon(connection, activeProfile);
  const visual = resolveLaboratoryVisualMeta({
    connection,
    isConnected,
    connectedState,
    simulationStatus: isConnected ? simulationStatus : null,
    liveDeviceCount,
    busy,
    translate,
  });

  return (
    <motion.div
      key={connection.id}
      data-slot="laboratory-hero-showcase"
      data-lab-id={connection.id}
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: reducedMotion ? 0 : 0.24,
        ease: [0.22, 1, 0.36, 1],
      }}
      className="osdl:max-w-xl osdl:space-y-3"
    >
      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2">
        <span className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:bg-black/45 osdl:px-2.5 osdl:py-1 osdl:text-[11px] osdl:font-medium osdl:tracking-[0.06em] osdl:uppercase osdl:ring-1 osdl:ring-inset osdl:ring-white/14 osdl:backdrop-blur-md">
          <LaboratoryProfileIcon
            icon={icon}
            className={`osdl:size-3.5 osdl:shrink-0 ${visual.accentTextClass}`}
            imageClassName="osdl:block osdl:size-3.5 osdl:shrink-0 osdl:rounded-[2px] osdl:object-cover"
          />
          <span className={visual.accentTextClass}>{visual.kindLabel}</span>
        </span>

        <span className="osdl:inline-flex osdl:items-center osdl:gap-1.5 osdl:rounded-sm osdl:bg-black/45 osdl:px-2.5 osdl:py-1 osdl:text-[11px] osdl:font-medium osdl:text-white/90 osdl:ring-1 osdl:ring-inset osdl:ring-white/14 osdl:backdrop-blur-md">
          <span
            aria-hidden="true"
            className={`osdl:size-1.5 osdl:shrink-0 osdl:rounded-full ${visual.statusDotClass}`}
          />
          <span>{visual.statusText}</span>
        </span>
      </div>

      <div className="osdl:space-y-1.5">
        <h1
          data-slot="laboratory-hero-title"
          className="osdl:text-2xl osdl:leading-[1.12] osdl:font-semibold osdl:tracking-tight osdl:text-white osdl:@[760px]/laboratory:text-[2.15rem]"
        >
          {title}
        </h1>
        {description && (
          <p className="osdl:line-clamp-2 osdl:text-sm osdl:leading-relaxed osdl:text-white/75">
            {description}
          </p>
        )}
        <p
          title={visual.metaLine}
          className="osdl:truncate osdl:font-mono osdl:text-xs osdl:text-white/65"
        >
          {visual.metaLine}
        </p>
      </div>

      <div className="osdl:flex osdl:flex-wrap osdl:items-center osdl:gap-2 osdl:pt-1">
        <Button
          type="button"
          size="sm"
          disabled={busy}
          data-slot="laboratory-hero-enter"
          onClick={() => onSelect(connection)}
          className="osdl:h-9 osdl:rounded-sm osdl:bg-white osdl:px-4 osdl:text-xs osdl:font-medium osdl:text-neutral-950 osdl:shadow-sm osdl:hover:bg-white/90"
        >
          {entering ? (
            <>
              <LoaderCircle
                aria-hidden="true"
                className="osdl:size-3.5 osdl:motion-safe:animate-spin"
              />
              <span>{translate("laboratories.entering")}</span>
            </>
          ) : (
            <>
              <span>{translate("laboratories.enterLaboratory")}</span>
              <ArrowRight aria-hidden="true" className="osdl:size-3.5" />
            </>
          )}
        </Button>

        {visual.canDelete && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={visual.deleteDisabled}
            title={visual.deleteTitle}
            onClick={() => onDelete(connection)}
            className="osdl:h-9 osdl:rounded-sm osdl:border-white/18 osdl:bg-black/40 osdl:px-3 osdl:text-xs osdl:text-white/90 osdl:backdrop-blur-md osdl:hover:border-red-400/40 osdl:hover:bg-red-500/25 osdl:hover:text-white"
          >
            <Trash2 aria-hidden="true" className="osdl:size-3.5" />
            <span>{translate("laboratories.deleteAction")}</span>
          </Button>
        )}
      </div>
    </motion.div>
  );
}
