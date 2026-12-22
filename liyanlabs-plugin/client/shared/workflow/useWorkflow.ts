import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CapsuleExtensionProps } from "@liyanlabs/plugin-sdk";
import type { OsdlDevice } from "../contract";
import { isConfirmationCancelled } from "../cancellation";
import { createOpenSDLScope } from "../core/openSDLScope";
import { useOpenSDL } from "../runtime";
import { useOpenSDLAccess } from "../hooks/useOpenSDLAccess";
import { useUserProfiles } from "../hooks/useUserProfiles";
import type {
  Check,
  Definition,
  Draft,
  DraftPage,
  PendingWorkflowSelection,
  Run,
} from "./contract";
import { parseWorkflowAddress, workflowAddress } from "./resources";
import { workflowError, workflowService } from "./service";
import type { WorkflowExecutionTarget } from "./executionTarget";
import type { StepInputCache } from "./useStepEditor";
import { useWorkflowRun } from "./useWorkflowRun";

export type { PendingWorkflowSelection } from "./contract";

export type WorkflowSource =
  | { readonly kind: "embedded"; readonly active: boolean }
  | { readonly kind: "dock"; readonly props: CapsuleExtensionProps };

export interface WorkflowOptions {
  readonly suspended?: boolean;
}

const DEFAULT_EXECUTION_TARGET: WorkflowExecutionTarget = {
  target: "simulation",
  hasPhysical: false,
  canSwitchTarget: false,
  laboratoryName: null,
  ready: true,
  simulationStopped: false,
  runtimeStatusKey: "ready:simulation:0:0",
};

type AcknowledgedWorkflowRoute =
  | { readonly kind: "embedded" }
  | {
      readonly kind: "dock";
      readonly address: string;
      readonly version: number | undefined;
    };

type UnsavedGuardState = { kind: "close" } | PendingWorkflowSelection;

function isBlankDefinition(value: Definition): boolean {
  return value.title.trim() === "" && value.steps.length === 0;
}

function isEditorDirty(
  definition: Definition,
  saved: Draft | undefined,
  invalidCount: number,
): boolean {
  return (
    saved !== undefined || !isBlankDefinition(definition) || invalidCount > 0
  );
}

function linkAbortController(parent?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  if (!parent) return { controller, cleanup: () => {} };
  if (parent.aborted) {
    controller.abort();
    return { controller, cleanup: () => {} };
  }
  const onAbort = () => controller.abort();
  parent.addEventListener("abort", onAbort, { once: true });
  return {
    controller,
    cleanup: () => parent.removeEventListener("abort", onAbort),
  };
}

function updateRecent(recent: Run[], run: Run): Run[] {
  const existing = recent.find((row) => row.id === run.id);
  if (existing && existing.revision >= run.revision) return recent;
  return existing
    ? recent.map((row) => (row.id === run.id ? run : row))
    : [run, ...recent].slice(0, 20);
}

export function useWorkflow(
  source: WorkflowSource,
  executionTarget: WorkflowExecutionTarget = DEFAULT_EXECUTION_TARGET,
  options?: WorkflowOptions,
) {
  const context = useOpenSDL();
  const access = useOpenSDLAccess();
  const sharedOffline = access.isShared && access.deviceOnline === false;
  const syncSuspended = sharedOffline || options?.suspended === true;
  const syncSuspendedRef = useRef(syncSuspended);
  syncSuspendedRef.current = syncSuspended;
  const canManageRef = useRef(access.canManage);
  canManageRef.current = access.canManage;
  const workflowScope = useMemo(
    () =>
      createOpenSDLScope({
        mode: access.mode,
        shareId: access.shareId,
        installationId: context.installationId,
        scopeId: context.scopeId,
      }),
    [access.mode, access.shareId, context.installationId, context.scopeId],
  );
  const service = useMemo(() => workflowService(context), [context]);
  const embedded = source.kind === "embedded";
  const isActive =
    source.kind === "embedded" ? source.active : source.props.active;
  const dockAddress = source.kind === "dock" ? source.props.address : null;
  const resourceVersion =
    source.kind === "dock" ? source.props.resourceVersion : undefined;
  const registerCloseGuard =
    source.kind === "dock" ? source.props.registerCloseGuard : undefined;
  const onAddressChange =
    source.kind === "dock" ? source.props.onAddressChange : undefined;
  const { target, ready, runtimeStatusKey } = executionTarget;
  const [definition, setDefinition] = useState<Definition>({
    title: "",
    steps: [],
  });
  const [saved, setSaved] = useState<Draft>();
  const [dirty, setDirty] = useState(false);
  const [page, setPage] = useState<DraftPage>({ drafts: [] });
  const [recent, setRecent] = useState<Run[]>([]);
  const [devices, setDevices] = useState<OsdlDevice[]>([]);
  const [labAvailable, setLabAvailable] = useState<boolean | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [unsavedGuard, setUnsavedGuard] = useState<UnsavedGuardState | null>(
    null,
  );
  const [editorEpoch, setEditorEpoch] = useState(0);
  const inputs = useRef<StepInputCache>(new Map()).current;
  const invalid = useRef(new Set<string>());
  const live = useRef({ definition, saved, dirty, edit: 0 });
  const pageRef = useRef(page);
  pageRef.current = page;
  const latestRun = useRef<Run | null>(null);
  const pending = useRef<AbortController | "save" | "check" | null>(null);
  const selection = useRef<AbortController | null>(null);
  const selectionToken = useRef(0);
  const laboratoryRead = useRef(0);
  const mounted = useRef(true);
  const userClearedToNew = useRef(false);
  const previousActive = useRef(isActive);
  const lastRuntimeStatusKey = useRef(runtimeStatusKey);
  const acknowledgedRoute = useRef<AcknowledgedWorkflowRoute | null>(null);
  const resourceVersionRef = useRef<number | undefined>(resourceVersion);
  resourceVersionRef.current = resourceVersion;
  const onAddressChangeRef = useRef(onAddressChange);
  onAddressChangeRef.current = onAddressChange;
  const emitAddress = useCallback((nextAddress: string) => {
    if (!onAddressChangeRef.current) return;
    acknowledgedRoute.current = {
      kind: "dock",
      address: nextAddress,
      version: resourceVersionRef.current,
    };
    onAddressChangeRef.current(nextAddress);
  }, []);
  const guardDeferred = useRef<{
    kind: UnsavedGuardState["kind"];
    promise: Promise<boolean>;
    resolve: (value: boolean) => void;
  } | null>(null);
  const rememberRun = useCallback((value: Run) => {
    latestRun.current = value;
    if (value.workflow_id === live.current.saved?.id)
      setRecent((current) => updateRecent(current, value));
  }, []);
  const acceptRuns = useCallback((workflowId: string, runs: Run[]) => {
    const selected = latestRun.current;
    setRecent(
      selected?.workflow_id === workflowId
        ? updateRecent(runs, selected)
        : runs,
    );
  }, []);
  const run = useWorkflowRun(service, rememberRun, context, syncSuspended);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      selection.current?.abort();
      guardDeferred.current?.resolve(false);
      guardDeferred.current = null;
    };
  }, []);

  const change = useCallback(
    (value: Definition) => {
      if (!access.canManage) return;
      const ids = new Set(value.steps.map((step) => step.id));
      for (const key of invalid.current)
        if (!ids.has(key.split(":")[0])) invalid.current.delete(key);
      for (const id of inputs.keys()) if (!ids.has(id)) inputs.delete(id);
      const nextDirty = isEditorDirty(
        value,
        live.current.saved,
        invalid.current.size,
      );
      live.current = {
        ...live.current,
        definition: value,
        dirty: nextDirty,
        edit: live.current.edit + 1,
      };
      setDefinition(value);
      setCheck(null);
      setDirty(nextDirty);
      setSaveState("idle");
    },
    [access.canManage, inputs],
  );
  const markInput = useCallback(
    (key: string, valid: boolean) => {
      if (!access.canManage) return;
      if (valid) invalid.current.delete(key);
      else invalid.current.add(key);
      const nextDirty = isEditorDirty(
        live.current.definition,
        live.current.saved,
        invalid.current.size,
      );
      live.current = {
        ...live.current,
        dirty: nextDirty,
        edit: live.current.edit + 1,
      };
      setDirty(nextDirty);
      setCheck(null);
      setSaveState("idle");
    },
    [access.canManage],
  );
  const rememberDraft = useCallback((draft: Draft) => {
    setPage((current) => {
      const summary = {
        id: draft.id,
        revision: draft.revision,
        title: draft.definition.title,
        updated_at: draft.updated_at,
      };
      const existing = current.drafts.find((row) => row.id === draft.id);
      if (existing && existing.revision >= draft.revision) return current;
      return {
        ...current,
        drafts: existing
          ? current.drafts.map((row) => (row.id === draft.id ? summary : row))
          : [summary, ...current.drafts],
      };
    });
  }, []);
  const accept = useCallback(
    (draft?: Draft) => {
      const value = draft?.definition ?? { title: "", steps: [] };
      live.current = {
        definition: value,
        saved: draft,
        dirty: false,
        edit: live.current.edit + 1,
      };
      invalid.current.clear();
      inputs.clear();
      setDefinition(value);
      setSaved(draft);
      setDirty(false);
      setCheck(null);
      setEditorEpoch((epoch) => epoch + 1);
      setSaveState("idle");
      if (draft) rememberDraft(draft);
    },
    [inputs, rememberDraft],
  );
  const loadDraft = useCallback(
    async (
      draftId: string,
      options: {
        signal?: AbortSignal;
        updateAddress: boolean;
        preserveDirty: boolean;
      },
    ): Promise<boolean> => {
      if (syncSuspendedRef.current) return false;
      if (
        (pending.current && pending.current !== selection.current) ||
        (options.preserveDirty && live.current.dirty)
      ) {
        return false;
      }
      const { controller, cleanup } = linkAbortController(options.signal);
      if (controller.signal.aborted) {
        cleanup();
        return false;
      }
      const release = () => {
        if (selection.current === controller) {
          selection.current = null;
          if (pending.current === controller) {
            pending.current = null;
            if (mounted.current) setBusy(false);
          }
        }
      };
      const previousSelection = selection.current;
      selectionToken.current += 1;
      selection.current = controller;
      pending.current = controller;
      controller.signal.addEventListener("abort", release, { once: true });
      previousSelection?.abort();
      setBusy(true);
      const isOwned = () =>
        mounted.current &&
        selection.current === controller &&
        !controller.signal.aborted;
      try {
        const value = await service.read(draftId, controller.signal);
        if (!isOwned()) return false;
        if (options.preserveDirty && live.current.dirty) return false;
        accept(value.draft);
        acceptRuns(draftId, value.recent_runs);
        if (options.updateAddress) {
          emitAddress(workflowAddress(workflowScope, draftId));
        }
        return true;
      } catch (failure) {
        if (isOwned()) setError(workflowError(failure));
        return false;
      } finally {
        controller.signal.removeEventListener("abort", release);
        cleanup();
        release();
      }
    },
    [accept, acceptRuns, emitAddress, service, workflowScope],
  );
  const openGuard = useCallback((next: UnsavedGuardState): Promise<boolean> => {
    if (!live.current.dirty) return Promise.resolve(true);
    const existing = guardDeferred.current;
    if (existing) {
      if (existing.kind === "close") {
        return next.kind === "close"
          ? existing.promise
          : Promise.resolve(false);
      }
      existing.resolve(false);
    }
    let resolve!: (value: boolean) => void;
    const promise = new Promise<boolean>((done) => {
      resolve = done;
    });
    guardDeferred.current = { kind: next.kind, promise, resolve };
    setUnsavedGuard(next);
    return promise;
  }, []);
  const requestClose = useCallback(
    () => openGuard({ kind: "close" }),
    [openGuard],
  );
  useEffect(
    () =>
      dirty && access.canManage && !syncSuspended
        ? registerCloseGuard?.(requestClose)
        : undefined,
    [access.canManage, dirty, registerCloseGuard, requestClose, syncSuspended],
  );
  useEffect(() => {
    if (access.canManage) return;
    const activeGuard = guardDeferred.current;
    if (activeGuard) {
      guardDeferred.current = null;
      setUnsavedGuard(null);
      activeGuard.resolve(activeGuard.kind !== "new");
    }
    if (live.current.dirty) {
      accept(live.current.saved);
    }
  }, [access.canManage, accept]);
  async function persistDraft(
    shouldUpdateAddress: boolean,
  ): Promise<Draft | null> {
    if (syncSuspendedRef.current) return null;
    if (!access.canManage) {
      setError("permission_denied");
      return null;
    }
    if (pending.current) return null;
    if (invalid.current.size) {
      setError("workflow_invalid");
      setSaveState("error");
      return null;
    }
    const captured = live.current;
    pending.current = "save";
    setBusy(true);
    setSaveState("loading");
    setError(null);
    try {
      const result = await service.save(captured.definition, captured.saved);
      if (!mounted.current) return null;
      userClearedToNew.current = false;
      const unchanged = live.current.edit === captured.edit;
      live.current = { ...live.current, saved: result, dirty: !unchanged };
      setSaved(result);
      rememberDraft(result);
      setDirty(!unchanged);
      setSaveState("success");
      if (unchanged && shouldUpdateAddress) {
        emitAddress(workflowAddress(workflowScope, result.id));
      }
      return result;
    } catch (failure) {
      if (mounted.current) {
        if (isConfirmationCancelled(failure)) {
          setSaveState("idle");
        } else {
          setError(workflowError(failure));
          setSaveState("error");
        }
      }
      return null;
    } finally {
      pending.current = null;
      if (mounted.current) setBusy(false);
    }
  }
  async function save(): Promise<Draft | null> {
    return persistDraft(true);
  }
  async function resolveClose(choice: "save" | "discard" | "cancel") {
    const activeGuard = guardDeferred.current;
    if (
      choice === "save" &&
      (!(await persistDraft(activeGuard?.kind === "close")) ||
        live.current.dirty)
    ) {
      return;
    }
    if (choice === "discard") accept(live.current.saved);
    guardDeferred.current = null;
    setUnsavedGuard(null);
    activeGuard?.resolve(choice !== "cancel");
  }
  async function select(id?: string): Promise<boolean> {
    if (syncSuspendedRef.current) return false;
    if (!id && !access.canManage) return false;
    if (guardDeferred.current?.kind === "close") return false;
    if (pending.current && pending.current !== selection.current) return false;
    const token = ++selectionToken.current;
    selection.current?.abort();
    const nextGuard: UnsavedGuardState = id
      ? {
          kind: "draft",
          id,
          title:
            pageRef.current.drafts.find((row) => row.id === id)?.title ?? "",
        }
      : { kind: "new" };
    if (
      !(await openGuard(nextGuard)) ||
      selectionToken.current !== token ||
      !mounted.current ||
      pending.current ||
      syncSuspendedRef.current ||
      (!id && !canManageRef.current)
    ) {
      return false;
    }
    setError(null);
    if (!id) {
      userClearedToNew.current = true;
      accept();
      setRecent([]);
      emitAddress(workflowAddress(workflowScope));
      return true;
    }
    userClearedToNew.current = false;
    return loadDraft(id, { updateAddress: true, preserveDirty: false });
  }
  async function list(next = false) {
    if (syncSuspendedRef.current) return;
    try {
      const value = await service.list(next ? page.next_before : undefined);
      if (mounted.current) setPage(value);
    } catch (failure) {
      if (mounted.current) setError(workflowError(failure));
    }
  }
  const refreshDevices = useCallback(
    async (signal?: AbortSignal) => {
      const request = ++laboratoryRead.current;
      if (syncSuspendedRef.current || !ready) {
        return;
      }
      const current = () =>
        mounted.current &&
        !signal?.aborted &&
        !syncSuspendedRef.current &&
        request === laboratoryRead.current;
      await Promise.all([
        service.devices(target, signal).then(
          (value) => {
            if (current()) setDevices(value.devices);
          },
          () => {
            if (current()) setDevices([]);
          },
        ),
        service.status(target, signal).then(
          (status) => {
            if (!current()) return;
            setLabAvailable(status.state === "running");
          },
          () => {
            if (current()) setLabAvailable(false);
          },
        ),
      ]);
    },
    [ready, service, target],
  );
  const syncDraftList = useCallback(
    async (
      signal: AbortSignal | undefined,
      options: { autoLoadHome: boolean; reloadNewerRevision: boolean },
    ) => {
      if (syncSuspendedRef.current) return;
      try {
        const value = await service.list(undefined, signal);
        if (!mounted.current || signal?.aborted || syncSuspendedRef.current)
          return;
        setPage(value);
        if (live.current.dirty || pending.current || selection.current) return;
        if (
          options.autoLoadHome &&
          !live.current.saved &&
          !userClearedToNew.current &&
          value.drafts.length > 0
        ) {
          await loadDraft(value.drafts[0].id, {
            signal,
            updateAddress: true,
            preserveDirty: true,
          });
          return;
        }
        if (!options.reloadNewerRevision) return;
        const currentSaved = live.current.saved;
        if (!currentSaved) return;
        const latestSummary = value.drafts.find(
          (row) => row.id === currentSaved.id,
        );
        if (latestSummary && latestSummary.revision > currentSaved.revision) {
          await loadDraft(currentSaved.id, {
            signal,
            updateAddress: false,
            preserveDirty: true,
          });
        }
      } catch (failure) {
        if (mounted.current && !signal?.aborted && !syncSuspendedRef.current) {
          setError(workflowError(failure));
        }
      }
    },
    [loadDraft, service],
  );
  const syncFromRunner = useCallback(
    (signal?: AbortSignal) => {
      if (syncSuspendedRef.current) return Promise.resolve();
      return syncDraftList(signal, {
        autoLoadHome: true,
        reloadNewerRevision: true,
      });
    },
    [syncDraftList],
  );
  const refresh = useCallback(async () => {
    if (syncSuspendedRef.current) return;
    await Promise.all([syncFromRunner(), refreshDevices()]);
  }, [refreshDevices, syncFromRunner]);
  async function checkDraft() {
    if (syncSuspendedRef.current) return;
    if (!ready) {
      setError("workflow_unavailable");
      setCheck(null);
      setLabAvailable(false);
      return;
    }
    let draft: Draft | null | undefined;
    if (live.current.dirty || !live.current.saved) {
      if (!canManageRef.current) {
        return;
      }
      draft = await save();
    } else {
      draft = live.current.saved;
    }
    if (!draft || pending.current || syncSuspendedRef.current) return;
    pending.current = "check";
    setBusy(true);
    setError(null);
    try {
      const value = await service.check(draft, target);
      if (mounted.current && !syncSuspendedRef.current) {
        setCheck(value);
        return value;
      }
    } catch (failure) {
      if (mounted.current && !syncSuspendedRef.current) {
        const code = workflowError(failure);
        setError(code);
        setCheck(null);
        if (code === "workflow_unavailable") {
          laboratoryRead.current++;
          setLabAvailable(false);
        }
      }
    } finally {
      pending.current = null;
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (!syncSuspended) return;
    selection.current?.abort();
    const activeGuard = guardDeferred.current;
    if (activeGuard) {
      guardDeferred.current = null;
      setUnsavedGuard(null);
      activeGuard.resolve(activeGuard.kind === "close");
    }
    acknowledgedRoute.current = null;
    setCheck(null);
    setLabAvailable(null);
    setError((current) =>
      current === "workflow_unavailable" ? null : current,
    );
  }, [syncSuspended]);
  useEffect(() => {
    if (syncSuspended) return;
    const controller = new AbortController();
    if (embedded) {
      if (acknowledgedRoute.current?.kind === "embedded") {
        return;
      }
      setError((current) =>
        current === "workflow_unavailable" ? null : current,
      );
      acknowledgedRoute.current = { kind: "embedded" };
      void syncDraftList(controller.signal, {
        autoLoadHome: true,
        reloadNewerRevision: false,
      });
      return () => {
        controller.abort();
      };
    }
    const address = dockAddress ?? "";
    const route = parseWorkflowAddress(address, workflowScope);
    if (!route) {
      setError("workflow_unavailable");
      return;
    }
    if (
      acknowledgedRoute.current?.kind === "dock" &&
      acknowledgedRoute.current.address === address &&
      acknowledgedRoute.current.version === resourceVersion
    ) {
      return;
    }
    setError((current) =>
      current === "workflow_unavailable" ? null : current,
    );
    acknowledgedRoute.current = {
      kind: "dock",
      address,
      version: resourceVersion,
    };
    if (route.kind === "draft") {
      userClearedToNew.current = false;
    }
    void syncDraftList(controller.signal, {
      autoLoadHome: route.kind === "home",
      reloadNewerRevision: false,
    });
    if (route.kind === "draft") {
      void loadDraft(route.id, {
        signal: controller.signal,
        updateAddress: false,
        preserveDirty: true,
      });
    }
    return () => {
      controller.abort();
    };
  }, [
    dockAddress,
    embedded,
    loadDraft,
    resourceVersion,
    syncDraftList,
    syncSuspended,
    workflowScope,
  ]);
  useEffect(() => {
    const becameActive = !previousActive.current && isActive;
    previousActive.current = isActive;
    if (syncSuspended || !becameActive || live.current.dirty) return;
    const controller = new AbortController();
    void syncFromRunner(controller.signal);
    return () => controller.abort();
  }, [isActive, syncFromRunner, syncSuspended]);
  useEffect(() => {
    const controller = new AbortController();
    const runtimeChanged = lastRuntimeStatusKey.current !== runtimeStatusKey;
    lastRuntimeStatusKey.current = runtimeStatusKey;
    if (syncSuspended) {
      setCheck(null);
      setLabAvailable(null);
      return;
    }
    if (runtimeChanged || isActive) {
      setCheck(null);
      setLabAvailable(null);
    }
    if (!isActive || !ready) return;
    void refreshDevices(controller.signal);
    return () => controller.abort();
  }, [isActive, ready, refreshDevices, runtimeStatusKey, syncSuspended]);
  const actorSubjectIds = useMemo(() => {
    const ids: string[] = [];
    for (const item of recent) {
      if (!item.started_by_name?.trim() && item.started_by_subject?.trim()) {
        ids.push(item.started_by_subject);
      }
    }
    const activeRun = run.snapshot?.run;
    if (
      activeRun &&
      !activeRun.started_by_name?.trim() &&
      activeRun.started_by_subject?.trim()
    ) {
      ids.push(activeRun.started_by_subject);
    }
    return ids;
  }, [recent, run.snapshot]);
  const resolvedActorProfiles = useUserProfiles(actorSubjectIds);
  const enrichedRecent = useMemo(() => {
    let changed = false;
    const nextRuns = recent.map((item) => {
      if (item.started_by_name?.trim() || !item.started_by_subject) {
        return item;
      }
      const profile = resolvedActorProfiles[item.started_by_subject];
      if (!profile?.displayName) return item;
      changed = true;
      return { ...item, started_by_name: profile.displayName };
    });
    return changed ? nextRuns : recent;
  }, [recent, resolvedActorProfiles]);
  const enrichedRun = useMemo(() => {
    const currentSnapshot = run.snapshot;
    if (
      !currentSnapshot ||
      currentSnapshot.run.started_by_name?.trim() ||
      !currentSnapshot.run.started_by_subject
    ) {
      return run;
    }
    const profile = resolvedActorProfiles[currentSnapshot.run.started_by_subject];
    if (!profile?.displayName) {
      return run;
    }
    return {
      ...run,
      snapshot: {
        ...currentSnapshot,
        run: {
          ...currentSnapshot.run,
          started_by_name: profile.displayName,
        },
      },
    };
  }, [resolvedActorProfiles, run]);
  return {
    definition,
    saved,
    dirty,
    page,
    recent: enrichedRecent,
    devices,
    labAvailable,
    target,
    check,
    error,
    busy,
    saveState,
    closeRequested: unsavedGuard !== null,
    pendingSelection:
      unsavedGuard && unsavedGuard.kind !== "close" ? unsavedGuard : null,
    editorEpoch,
    change,
    markInput,
    inputs,
    save,
    select,
    list,
    refresh,
    refreshDevices,
    checkDraft,
    resolveClose,
    run: enrichedRun,
    installationId: context.installationId,
  };
}
export type WorkflowController = ReturnType<typeof useWorkflow>;
