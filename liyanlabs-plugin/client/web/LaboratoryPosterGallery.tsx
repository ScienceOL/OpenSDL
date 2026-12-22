import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, useIsDarkMode } from "@liyanlabs/plugin-ui";
import {
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  LoaderCircle,
  Plus,
  RefreshCw,
  Server,
} from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useTranslation } from "react-i18next";
import type {
  LaboratoryProfile,
  SavedLaboratoryConnection,
  SimulationStatus,
} from "../shared/contract";
import {
  LaboratoryHeroBackdrop,
  LaboratoryHeroShowcase,
} from "./LaboratoryHeroStage";
import {
  LaboratoryPosterSwitcherCard,
  type SwitcherKeyDirection,
} from "./LaboratoryPosterSwitcherCard";
import {
  liveFeedDeviceCount,
  posterFallbackBackdropStyle,
  resolveLaboratoryLiveFeed,
  type LivePhysicalLabDevices,
} from "./laboratoryPresentation";

export interface LaboratoryPosterGalleryProps {
  readonly connections: readonly SavedLaboratoryConnection[];
  readonly activeProfileId: string | null;
  readonly connectedState?: string;
  readonly liveProfile?: LaboratoryProfile | null;
  readonly simulationStatus?: SimulationStatus | null;
  readonly enteringProfileId?: string | null;
  readonly livePhysicalLab?: LivePhysicalLabDevices | null;
  readonly busy?: boolean;
  readonly loading?: boolean;
  readonly directoryError?: boolean;
  readonly directoryFetching?: boolean;
  readonly selectionError?: string;
  readonly onRetryDirectory?: () => void;
  readonly onSelect: (connection: SavedLaboratoryConnection) => void;
  readonly onCreateSimulation: () => void;
  readonly onAddPhysical?: () => void;
  readonly onDelete: (connection: SavedLaboratoryConnection) => void;
}

export function LaboratoryPosterGallery({
  connections,
  activeProfileId,
  connectedState = "",
  liveProfile = null,
  simulationStatus = null,
  enteringProfileId = null,
  livePhysicalLab = null,
  busy = false,
  loading = false,
  directoryError = false,
  directoryFetching = false,
  selectionError = "",
  onRetryDirectory,
  onSelect,
  onCreateSimulation,
  onAddPhysical,
  onDelete,
}: LaboratoryPosterGalleryProps) {
  const { t: translate } = useTranslation();
  const dark = useIsDarkMode();
  const reducedMotion = Boolean(useReducedMotion());
  const railRef = useRef<HTMLDivElement | null>(null);
  const cardButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [previewSelection, setPreviewSelection] = useState<{
    readonly activeKey: string | null;
    readonly labId: string;
  } | null>(null);
  const hasConnections = connections.length > 0;

  const previewLabId =
    previewSelection?.activeKey === activeProfileId
      ? previewSelection.labId
      : null;

  const focusedConnection = useMemo(
    () =>
      connections.find((connection) => connection.id === previewLabId) ??
      connections.find((connection) => connection.id === activeProfileId) ??
      connections[0] ??
      null,
    [activeProfileId, connections, previewLabId],
  );

  const activeCount = useMemo(
    () => (activeProfileId && connectedState === "running" ? 1 : 0),
    [activeProfileId, connectedState],
  );

  const updateRailScrollState = useCallback(() => {
    const rail = railRef.current;
    if (!rail) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
    setCanScrollLeft(rail.scrollLeft > 8);
    setCanScrollRight(maxScroll - rail.scrollLeft > 8);
  }, []);

  useEffect(() => {
    updateRailScrollState();
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => updateRailScrollState());
    observer.observe(rail);
    return () => observer.disconnect();
  }, [connections.length, updateRailScrollState]);

  const scrollRailBy = useCallback(
    (direction: -1 | 1) => {
      const rail = railRef.current;
      if (!rail) return;
      const step = Math.max(340, Math.round(rail.clientWidth * 0.68));
      rail.scrollBy({
        left: direction * step,
        behavior: reducedMotion ? "auto" : "smooth",
      });
    },
    [reducedMotion],
  );

  const handleFocusLab = useCallback(
    (connection: SavedLaboratoryConnection) => {
      setPreviewSelection({ activeKey: activeProfileId, labId: connection.id });
    },
    [activeProfileId],
  );

  const registerCardButton = useCallback(
    (labId: string, node: HTMLButtonElement | null) => {
      if (node) {
        cardButtonRefs.current.set(labId, node);
      } else {
        cardButtonRefs.current.delete(labId);
      }
    },
    [],
  );

  const handleKeyNavigate = useCallback(
    (currentLabId: string, direction: SwitcherKeyDirection) => {
      if (connections.length === 0) return;
      const currentIndex = connections.findIndex(
        (connection) => connection.id === currentLabId,
      );
      if (currentIndex < 0) return;
      const nextIndex =
        direction === "first"
          ? 0
          : direction === "last"
            ? connections.length - 1
            : (currentIndex +
                (direction === "prev" ? -1 : 1) +
                connections.length) %
              connections.length;
      const nextConnection = connections[nextIndex];
      if (!nextConnection) return;
      setPreviewSelection({
        activeKey: activeProfileId,
        labId: nextConnection.id,
      });
      const nextButton = cardButtonRefs.current.get(nextConnection.id);
      nextButton?.focus();
      if (typeof nextButton?.scrollIntoView === "function") {
        nextButton.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          behavior: reducedMotion ? "auto" : "smooth",
        });
      }
    },
    [activeProfileId, connections, reducedMotion],
  );

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const handleWheel = (event: globalThis.WheelEvent) => {
      if (rail.scrollWidth <= rail.clientWidth + 1) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const maxScroll = rail.scrollWidth - rail.clientWidth;
      const nextScroll = Math.max(
        0,
        Math.min(maxScroll, rail.scrollLeft + event.deltaY),
      );
      if (Math.abs(nextScroll - rail.scrollLeft) < 0.5) return;
      rail.scrollLeft = nextScroll;
      event.preventDefault();
    };
    rail.addEventListener("wheel", handleWheel, { passive: false });
    return () => rail.removeEventListener("wheel", handleWheel);
  }, [hasConnections]);

  const summaryLabel =
    activeCount > 0
      ? translate("laboratories.gallerySummaryActive", {
          total: connections.length,
          active: activeCount,
        })
      : translate("laboratories.gallerySummary", {
          total: connections.length,
        });

  const focusedLiveFeed = focusedConnection
    ? resolveLaboratoryLiveFeed(livePhysicalLab, focusedConnection.id)
    : undefined;
  const focusedIsActive = Boolean(
    focusedConnection && focusedConnection.id === activeProfileId,
  );

  return (
    <div
      data-slot="laboratory-poster-gallery"
      className="osdl:relative osdl:flex osdl:h-full osdl:min-h-0 osdl:min-w-0 osdl:flex-1 osdl:flex-col osdl:overflow-hidden osdl:bg-neutral-950 osdl:text-white"
      style={posterFallbackBackdropStyle(
        focusedConnection?.has_physical ?? false,
        dark,
      )}
    >
      {focusedConnection && (
        <LaboratoryHeroBackdrop
          connection={focusedConnection}
          isActiveConnected={focusedIsActive && connectedState === "running"}
          liveProfile={liveProfile}
          simulationStatus={focusedIsActive ? simulationStatus : null}
          dark={dark}
          reducedMotion={reducedMotion}
          liveFeed={focusedLiveFeed}
        />
      )}

      <div
        aria-hidden="true"
        className="osdl:pointer-events-none osdl:absolute osdl:inset-x-0 osdl:top-0 osdl:z-10 osdl:h-24 osdl:bg-gradient-to-b osdl:from-black/50 osdl:via-black/16 osdl:to-transparent"
      />
      <div
        aria-hidden="true"
        className="osdl:pointer-events-none osdl:absolute osdl:inset-y-0 osdl:left-0 osdl:z-10 osdl:w-[44%] osdl:bg-gradient-to-r osdl:from-black/46 osdl:via-black/16 osdl:to-transparent"
      />
      <div
        aria-hidden="true"
        className="osdl:pointer-events-none osdl:absolute osdl:inset-x-0 osdl:bottom-0 osdl:z-10 osdl:h-[48%] osdl:bg-gradient-to-t osdl:from-black/84 osdl:via-black/38 osdl:to-transparent"
      />

      <div className="custom-scrollbar osdl:relative osdl:z-20 osdl:flex osdl:min-h-0 osdl:w-full osdl:min-w-0 osdl:flex-1 osdl:flex-col osdl:overflow-x-hidden osdl:overflow-y-auto osdl:px-6 osdl:pt-5 osdl:pb-6 osdl:@[760px]/laboratory:px-10 osdl:@[760px]/laboratory:pt-7 osdl:@[760px]/laboratory:pb-8">
        <header className="osdl:flex osdl:shrink-0 osdl:flex-wrap osdl:items-center osdl:justify-between osdl:gap-x-6 osdl:gap-y-3">
          <div className="osdl:min-w-0">
            {connections.length > 0 ? (
              <p
                data-slot="laboratory-gallery-summary"
                className="osdl:text-[11px] osdl:font-medium osdl:tracking-[0.14em] osdl:text-white/72 osdl:uppercase osdl:tabular-nums"
              >
                {summaryLabel}
              </p>
            ) : (
              <h1 className="osdl:text-xl osdl:font-semibold osdl:tracking-tight osdl:text-white">
                {translate("laboratories.galleryTitle")}
              </h1>
            )}
          </div>

          <GalleryActionButtons
            busy={busy}
            onCreateSimulation={onCreateSimulation}
            onAddPhysical={onAddPhysical}
          />
        </header>

        {directoryError && (
          <div
            role="alert"
            data-slot="laboratory-directory-error"
            className="osdl:mt-4 osdl:flex osdl:items-center osdl:justify-between osdl:gap-3 osdl:rounded-sm osdl:border osdl:border-red-400/35 osdl:bg-red-950/65 osdl:px-4 osdl:py-2.5 osdl:text-xs osdl:text-red-100 osdl:backdrop-blur-md"
          >
            <span>{translate("laboratories.loadError")}</span>
            {onRetryDirectory && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={directoryFetching}
                onClick={onRetryDirectory}
                className="osdl:border-white/20 osdl:bg-white/10 osdl:text-white osdl:hover:bg-white/20"
              >
                <RefreshCw aria-hidden="true" className="osdl:size-3.5" />
                {translate("common.tryAgain")}
              </Button>
            )}
          </div>
        )}

        {selectionError && (
          <p
            role="alert"
            data-slot="laboratory-selection-error"
            className="osdl:mt-4 osdl:rounded-sm osdl:border osdl:border-red-400/35 osdl:bg-red-950/65 osdl:px-4 osdl:py-2.5 osdl:text-xs osdl:text-red-100 osdl:backdrop-blur-md"
          >
            {selectionError}
          </p>
        )}

        {loading && connections.length === 0 ? (
          <div
            role="status"
            className="osdl:flex osdl:flex-1 osdl:items-center osdl:justify-center osdl:gap-2.5 osdl:py-20 osdl:text-sm osdl:text-white/70"
          >
            <LoaderCircle
              aria-hidden="true"
              className="osdl:size-4 osdl:motion-safe:animate-spin"
            />
            <span>{translate("app.devicesPanel.loadingDevices")}</span>
          </div>
        ) : directoryError &&
          connections.length === 0 ? null : connections.length === 0 ? (
          <div
            data-slot="laboratory-empty-bar"
            className="osdl:my-auto osdl:mx-auto osdl:flex osdl:w-full osdl:max-w-lg osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-5 osdl:rounded-sm osdl:border osdl:border-white/14 osdl:bg-black/45 osdl:px-8 osdl:py-12 osdl:text-center osdl:backdrop-blur-md"
          >
            <span className="osdl:grid osdl:size-12 osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-white/15 osdl:bg-white/10 osdl:text-white/80">
              <FlaskConical aria-hidden="true" className="osdl:size-5" />
            </span>
            <div className="osdl:space-y-2">
              <p className="osdl:text-lg osdl:font-semibold osdl:tracking-tight osdl:text-white">
                {translate("laboratories.emptyTitle")}
              </p>
              <p className="osdl:text-sm osdl:leading-relaxed osdl:text-white/70">
                {translate("laboratories.emptyHint")}
              </p>
            </div>
            <GalleryActionButtons
              busy={busy}
              centered
              onCreateSimulation={onCreateSimulation}
              onAddPhysical={onAddPhysical}
            />
          </div>
        ) : (
          <div className="osdl:mt-auto osdl:flex osdl:min-w-0 osdl:flex-col osdl:gap-6 osdl:pt-8">
            {focusedConnection && (
              <LaboratoryHeroShowcase
                connection={focusedConnection}
                isConnected={focusedIsActive}
                connectedState={connectedState}
                liveProfile={liveProfile}
                simulationStatus={simulationStatus}
                entering={focusedConnection.id === enteringProfileId}
                busy={busy}
                reducedMotion={reducedMotion}
                liveDeviceCount={liveFeedDeviceCount(focusedLiveFeed)}
                onSelect={onSelect}
                onDelete={onDelete}
              />
            )}

            <section
              role="region"
              aria-label={translate("laboratories.directoryLabel")}
              data-slot="laboratory-poster-stage"
              className="osdl:relative osdl:min-w-0"
            >
              {canScrollLeft && (
                <button
                  type="button"
                  aria-label={translate("laboratories.scrollLeft")}
                  onClick={() => scrollRailBy(-1)}
                  className="osdl:absolute osdl:top-1/2 osdl:left-1 osdl:z-20 osdl:grid osdl:size-8 osdl:-translate-y-1/2 osdl:cursor-pointer osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-white/20 osdl:bg-black/65 osdl:text-white osdl:shadow-lg osdl:backdrop-blur-md osdl:transition-colors osdl:hover:bg-black/85 osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-white/80"
                >
                  <ChevronLeft aria-hidden="true" className="osdl:size-4" />
                </button>
              )}
              {canScrollRight && (
                <button
                  type="button"
                  aria-label={translate("laboratories.scrollRight")}
                  onClick={() => scrollRailBy(1)}
                  className="osdl:absolute osdl:top-1/2 osdl:right-1 osdl:z-20 osdl:grid osdl:size-8 osdl:-translate-y-1/2 osdl:cursor-pointer osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-white/20 osdl:bg-black/65 osdl:text-white osdl:shadow-lg osdl:backdrop-blur-md osdl:transition-colors osdl:hover:bg-black/85 osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-white/80"
                >
                  <ChevronRight aria-hidden="true" className="osdl:size-4" />
                </button>
              )}

              <div
                ref={railRef}
                data-slot="laboratory-poster-rail"
                onScroll={updateRailScrollState}
                className="custom-scrollbar osdl:-mx-3 osdl:-mb-3 osdl:flex osdl:min-w-0 osdl:snap-x osdl:snap-proximity osdl:items-stretch osdl:gap-4 osdl:overflow-x-auto osdl:px-3 osdl:pt-6 osdl:pb-8"
              >
                {connections.map((connection) => (
                  <LaboratoryPosterSwitcherCard
                    key={connection.id}
                    connection={connection}
                    active={connection.id === activeProfileId}
                    connectedState={connectedState}
                    liveProfile={liveProfile}
                    simulationStatus={simulationStatus}
                    focused={connection.id === focusedConnection?.id}
                    entering={connection.id === enteringProfileId}
                    busy={busy}
                    dark={dark}
                    reducedMotion={reducedMotion}
                    liveFeed={resolveLaboratoryLiveFeed(
                      livePhysicalLab,
                      connection.id,
                    )}
                    onRegisterButton={registerCardButton}
                    onFocus={handleFocusLab}
                    onSelect={onSelect}
                    onDelete={onDelete}
                    onKeyNavigate={handleKeyNavigate}
                  />
                ))}

                <button
                  type="button"
                  disabled={busy}
                  onClick={onCreateSimulation}
                  data-slot="laboratory-poster-create"
                  className="osdl:group/create osdl:flex osdl:h-[148px] osdl:w-[196px] osdl:shrink-0 osdl:snap-start osdl:cursor-pointer osdl:flex-col osdl:items-center osdl:justify-center osdl:gap-2.5 osdl:rounded-sm osdl:border osdl:border-dashed osdl:border-white/25 osdl:bg-neutral-950/45 osdl:px-5 osdl:text-center osdl:text-white/78 osdl:shadow-[0_18px_36px_-14px_rgba(0,0,0,0.72),0_4px_12px_-4px_rgba(0,0,0,0.5)] osdl:backdrop-blur-xl osdl:transition-[border-color,background-color,color,transform,box-shadow] osdl:duration-200 osdl:hover:-translate-y-2 osdl:hover:border-white/50 osdl:hover:bg-neutral-950/62 osdl:hover:text-white osdl:hover:shadow-[0_26px_48px_-14px_rgba(0,0,0,0.88)] osdl:focus-visible:outline-none osdl:focus-visible:ring-2 osdl:focus-visible:ring-white/80 osdl:disabled:cursor-not-allowed osdl:disabled:opacity-50 osdl:@[760px]/laboratory:h-[164px] osdl:@[760px]/laboratory:w-[216px] osdl:@[1120px]/laboratory:h-[176px] osdl:@[1120px]/laboratory:w-[232px]"
                >
                  <span className="osdl:grid osdl:size-10 osdl:place-items-center osdl:rounded-sm osdl:border osdl:border-white/22 osdl:bg-white/10 osdl:transition-transform osdl:duration-200 osdl:group-hover/create:scale-105">
                    <Plus aria-hidden="true" className="osdl:size-4.5" />
                  </span>
                  <span className="osdl:text-[13px] osdl:font-medium">
                    {translate("laboratories.createVirtual")}
                  </span>
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function GalleryActionButtons({
  busy,
  centered = false,
  onCreateSimulation,
  onAddPhysical,
}: {
  readonly busy: boolean;
  readonly centered?: boolean;
  readonly onCreateSimulation: () => void;
  readonly onAddPhysical?: () => void;
}) {
  const { t: translate } = useTranslation();
  return (
    <div
      className={`osdl:flex osdl:flex-wrap osdl:items-center ${
        centered ? "osdl:justify-center osdl:gap-2.5" : "osdl:gap-2"
      }`}
    >
      <Button
        type="button"
        size="sm"
        variant="default"
        disabled={busy}
        onClick={onCreateSimulation}
        className="osdl:h-8 osdl:rounded-sm osdl:bg-white/92 osdl:px-3 osdl:text-xs osdl:font-medium osdl:text-neutral-950 osdl:hover:bg-white"
      >
        <Plus aria-hidden="true" className="osdl:size-3.5" />
        <span>{translate("laboratories.createVirtual")}</span>
      </Button>
      {onAddPhysical && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onAddPhysical}
          className="osdl:h-8 osdl:rounded-sm osdl:border-white/20 osdl:bg-black/45 osdl:px-3 osdl:text-xs osdl:text-white/90 osdl:backdrop-blur-md osdl:hover:bg-white/14 osdl:hover:text-white"
        >
          <Server aria-hidden="true" className="osdl:size-3.5" />
          <span>{translate("laboratories.addPhysical")}</span>
        </Button>
      )}
    </div>
  );
}
