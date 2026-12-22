import type { CatalogPointer } from "../../shared/core/simulationSceneBridge";
import type { SceneVector } from "../../shared/hooks/useSimulationEnvironment";

/** A native touch can end before the canvas mounts its preview. Replay its latest point on mount. */
export class TouchPlacement {
  readonly kind = "touch" as const;
  private listener?: (point: CatalogPointer) => void;
  private latest: CatalogPointer;
  constructor(
    readonly point: CatalogPointer & { phase: "start" },
    readonly finish: (position: SceneVector | null) => void,
  ) {
    this.latest = point;
  }
  update(point: CatalogPointer) {
    if (point.drag !== this.point.drag) return;
    this.latest = point;
    this.listener?.(point);
  }
  watch(listener: (point: CatalogPointer) => void) {
    this.listener = listener;
    listener(this.latest);
    return () => {
      this.listener = undefined;
    };
  }
}
