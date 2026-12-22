import { isActiveRun, type Events, type RunSnapshot } from "./contract";
/** One bounded page changes only its affected cards; immutable definition is never copied. */
export function applyEvents(snapshot: RunSnapshot, page: Events): RunSnapshot {
  let next = snapshot;
  for (const event of page.events) {
    if (event.sequence <= next.last_sequence) continue;
    if (
      event.sequence !== next.last_sequence + 1 ||
      event.run_revision !== event.sequence
    )
      throw new Error("Invalid workflow event cursor");
    // A stop/confirm response may already advance metadata while older step events remain necessary.
    const run =
      event.run_revision > next.run.revision
        ? {
            ...next.run,
            revision: event.run_revision,
            status: event.run_status,
            updated_at: event.at,
            ...(event.step ? { current_step_id: event.step.step_id } : {}),
            ...(!isActiveRun({ status: event.run_status })
              ? { finished_at: event.at }
              : {}),
          }
        : next.run;
    let steps = next.steps;
    if (event.step) {
      const step = event.step;
      if (steps[step.position]?.step_id !== step.step_id)
        throw new Error("Invalid workflow step identity");
      steps = steps.slice();
      steps[step.position] = step;
    }
    next = { ...next, run, steps, last_sequence: event.sequence };
  }
  if (page.next_sequence > next.last_sequence)
    throw new Error("Incomplete workflow event page");
  return next;
}
