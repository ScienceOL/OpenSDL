import { useCallback, useEffect, useRef, useState } from "react";
import { isConfirmationCancelled } from "../cancellation";
import {
  isActiveRun,
  type Check,
  type Run,
  type RunSnapshot,
  type Start,
} from "./contract";
import type { OpenSDLContext } from "../runtime";
import { deviceAddress, simulationAddress, observeCommand } from "../runtime";
import { readOpenSDLAccessSnapshot } from "../core/openSDLScope";
import { applyEvents } from "./progress";
import { workflowError, type workflowService } from "./service";
type Service = ReturnType<typeof workflowService>;

/** One selected run and one waiter, independent of editor revisions and visibility. */
export function useWorkflowRun(
  service: Service,
  onRun: (run: Run) => void,
  context?: OpenSDLContext,
  suspended = false,
) {
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);
  const [attempt, setAttempt] = useState<Start | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = useRef(snapshot);
  const admission = useRef<Start | null>(null);
  const pending = useRef(false);
  const waiter = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const previousSuspended = useRef(suspended);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      waiter.current?.abort();
    };
  }, []);
  const publish = useCallback(
    (value: RunSnapshot | null) => {
      current.current = value;
      setSnapshot(value);
      if (value) onRun(value.run);
    },
    [onRun],
  );
  const follow = useCallback(
    async (initial: RunSnapshot, token: number) => {
      const controller = new AbortController();
      waiter.current?.abort();
      waiter.current = controller;
      let cursor = initial.last_sequence;
      try {
        // Drain events through a newer stop/confirm receipt before stopping the waiter.
        while (
          !controller.signal.aborted &&
          !suspendedRef.current &&
          generation.current === token
        ) {
          const value = current.current;
          if (
            !value ||
            (!isActiveRun(value.run) && cursor >= value.run.revision)
          )
            return;
          const page = await service.events(
            initial.run.id,
            cursor,
            controller.signal,
          );
          if (
            controller.signal.aborted ||
            suspendedRef.current ||
            generation.current !== token
          )
            return;
          const live = current.current;
          if (!live || live.run.id !== initial.run.id) return;
          const next = applyEvents(live, page);
          cursor = next.last_sequence;
          if (next !== live) {
            for (const event of page.events) {
              if (
                context &&
                event.sequence > live.last_sequence &&
                event.step?.result
              )
                observeCommand(
                  context,
                  event.step.result,
                  live.run.target === "simulation"
                    ? simulationAddress
                    : deviceAddress,
                );
            }
            publish(next);
          }
        }
      } catch (failure) {
        if (
          !controller.signal.aborted &&
          !suspendedRef.current &&
          mounted.current &&
          generation.current === token
        )
          setError(workflowError(failure));
      }
    },
    [context, publish, service],
  );
  const select = useCallback(
    async (id: string): Promise<boolean> => {
      if (suspendedRef.current) return false;
      const token = ++generation.current;
      waiter.current?.abort();
      const controller = new AbortController();
      waiter.current = controller;
      setError(null);
      try {
        const value = await service.run(id, controller.signal);
        if (
          !mounted.current ||
          suspendedRef.current ||
          generation.current !== token
        )
          return false;
        publish(value);
        if (admission.current?.run_id === id) {
          admission.current = null;
          setAttempt(null);
        }
        void follow(value, token);
        return true;
      } catch (failure) {
        if (
          mounted.current &&
          !suspendedRef.current &&
          generation.current === token
        )
          setError(workflowError(failure));
        return false;
      }
    },
    [follow, publish, service],
  );
  useEffect(() => {
    const wasSuspended = previousSuspended.current;
    previousSuspended.current = suspended;
    if (suspended) {
      generation.current += 1;
      waiter.current?.abort();
      waiter.current = null;
      setError((currentError) =>
        currentError === "workflow_unavailable" ? null : currentError,
      );
      return;
    }
    if (wasSuspended) {
      const activeRunId =
        admission.current?.run_id ??
        (current.current && isActiveRun(current.current.run)
          ? current.current.run.id
          : undefined);
      if (activeRunId) {
        void select(activeRunId);
      }
    }
  }, [select, suspended]);
  async function start(check: Check) {
    if (suspendedRef.current) return false;
    if (!readOpenSDLAccessSnapshot(context?.access).canOperate) return false;
    if (pending.current || admission.current) return false;
    const { issues: _issues, ...checked } = check;
    const body: Start = { ...checked, run_id: crypto.randomUUID() };
    admission.current = body;
    setAttempt(body);
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const receipt = await service.start(body);
      if (mounted.current) {
        onRun(receipt);
        return await select(body.run_id);
      }
    } catch (failure) {
      if (!mounted.current) return false;
      if (isConfirmationCancelled(failure)) {
        admission.current = null;
        setAttempt(null);
      } else if (
        [
          "workflow_invalid",
          "workflow_incomplete",
          "workflow_check_stale",
          "workflow_busy",
          "permission_denied",
          "workflow_not_found",
        ].includes(workflowError(failure))
      ) {
        admission.current = null;
        setAttempt(null);
        setError(workflowError(failure));
      } else {
        // All response loss stays bound to this ID. Recovery only reads; it never replays start.
        setError(workflowError(failure));
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
    return false;
  }
  async function control(operation: "stop" | "confirm") {
    if (suspendedRef.current) return;
    if (!readOpenSDLAccessSnapshot(context?.access).canOperate) return;
    const selected = current.current;
    if (!selected || pending.current) return;
    const token = generation.current;
    const frozen = selected.run;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const run: Run =
        operation === "stop"
          ? await service.stop(frozen.id)
          : await service.confirm(selected);
      const live = current.current;
      if (
        mounted.current &&
        token === generation.current &&
        live?.run.id === run.id &&
        run.revision > live.run.revision
      )
        publish({ ...live, run });
    } catch (failure) {
      if (
        mounted.current &&
        token === generation.current &&
        !isConfirmationCancelled(failure)
      )
        setError(workflowError(failure));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return {
    snapshot,
    attempt,
    error,
    busy,
    select,
    start,
    control,
    recover: () => {
      if (suspendedRef.current) return Promise.resolve(false);
      const id = admission.current?.run_id ?? current.current?.run.id;
      return id ? select(id) : Promise.resolve(false);
    },
  };
}
