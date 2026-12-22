import type { ModelValues } from "@opensdl/instrument-model/contract";
import type { ChannelTransition, Transition } from "./simulationSceneDisplay";

type Segment = {
  from: ModelValues[string];
  target: ModelValues[string];
  change: Transition;
  elapsed: number;
};

export class SceneChannels {
  values: ModelValues = {};
  private active = new Map<string, Segment>();
  private observed: ModelValues = {};
  private changes: ChannelTransition | null = null;
  private run: string | undefined;

  apply(
    run: string | undefined,
    observed: ModelValues,
    changes: ChannelTransition | null,
  ) {
    const previous = this.run === run ? this.values : {};
    const sameRun = this.run === run;
    if (!sameRun) this.active.clear();
    this.run = run;
    this.values = {};
    const next = new Map<string, Segment>();
    for (const [key, target] of Object.entries(observed)) {
      const change = changes?.[key];
      if (!change || target === null) continue;
      this.values[key] = target;
      if (change.kind === "instant") continue;
      const old = this.active.get(key);
      const priorChange = this.changes?.[key];
      if (
        sameRun &&
        priorChange &&
        this.observed[key] === target &&
        sameTiming(priorChange, change)
      ) {
        this.values[key] = previous[key];
        if (old) next.set(key, old);
        continue;
      }
      const from = change.kind === "continuous" ? target : previous[key];
      if (from == null || (change.kind === "linear" && from === target))
        continue;
      this.values[key] = from;
      next.set(key, { from, target, change, elapsed: 0 });
    }
    this.observed = observed;
    this.changes = changes;
    this.active = next;
  }

  advance(dt: number): boolean {
    if (!this.active.size) return false;
    for (const [key, segment] of this.active) {
      const { change, from, target } = segment;
      segment.elapsed += dt;
      if (change.kind === "linear") {
        const fraction = Math.min(1, segment.elapsed / change.duration_s);
        if (fraction === 1) {
          this.values[key] = target;
          this.active.delete(key);
        } else if (typeof from === "number" && typeof target === "number") {
          this.values[key] = from + (target - from) * fraction;
        }
      } else if (change.kind === "continuous" && typeof from === "number") {
        const value = from + change.speed_per_s * segment.elapsed;
        const stop = change.stop_at;
        if (
          stop !== null &&
          (change.speed_per_s > 0 ? value >= stop : value <= stop)
        ) {
          this.values[key] = stop;
          this.active.delete(key);
        } else this.values[key] = value;
      }
    }
    return true;
  }
}

function sameTiming(a: Transition, b: Transition) {
  if (a.kind === "linear" && b.kind === "linear")
    return a.duration_s === b.duration_s;
  return (
    a.kind === "continuous" &&
    b.kind === "continuous" &&
    a.speed_per_s === b.speed_per_s &&
    a.stop_at === b.stop_at
  );
}
