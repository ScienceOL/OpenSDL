import { useEffect, useMemo, useState } from "react";
import {
  normalizeLaboratoryIconValue,
  type LaboratoryMember,
  type LaboratoryProfile,
} from "../contract";
import type { useRuntimeSettings } from "./useRuntimeSettings";
import { useOpenSDLAccess } from "./useOpenSDLAccess";
import { useUserProfiles } from "./useUserProfiles";

const EMPTY_MEMBERS: LaboratoryMember[] = [];

type Runtime = ReturnType<typeof useRuntimeSettings>;
type Fields = Pick<
  LaboratoryProfile,
  "name" | "description" | "icon" | "revision"
>;
const updateOperation = "laboratory.profile.update";
const readOperation = "laboratory.profile.read";

function canonicalizeProfileIcon(icon?: string): string {
  const normalized = normalizeLaboratoryIconValue(icon);
  return normalized === "flask" ? "" : normalized;
}

export function useLaboratoryProfile(runtime: Runtime) {
  const access = useOpenSDLAccess();
  const { laboratory, busy, actionState, actionFailure } = runtime;
  const [draft, setDraft] = useState<Fields>();
  const editable =
    runtime.state === "running" &&
    laboratory?.writable === true &&
    access.canManage;
  useEffect(() => {
    if (!editable && draft !== undefined) {
      setDraft(undefined);
    }
  }, [draft, editable]);
  const activeDraft = editable ? draft : undefined;
  const fields = activeDraft ?? laboratory;
  const name = (fields?.name ?? "").trim();
  const description = fields?.description ?? "";
  const icon = canonicalizeProfileIcon(fields?.icon);
  const savedIcon = canonicalizeProfileIcon(laboratory?.icon);
  const dirty =
    name !== laboratory?.name ||
    description !== laboratory?.description ||
    icon !== savedIcon;
  const nameChars = [...name];
  const descriptionChars = [...description];
  const nameInvalid =
    !name ||
    nameChars.length > 128 ||
    nameChars.some((char) => /[\p{Cc}\u2028\u2029]/u.test(char));
  const descriptionInvalid =
    descriptionChars.length > 500 ||
    descriptionChars.some(
      (char) => /\p{Cc}/u.test(char) && !"\t\r\n".includes(char),
    );
  const readState = actionState(readOperation);
  const updateState = actionState(updateOperation);
  const conflict =
    editable &&
    ((activeDraft !== undefined &&
      activeDraft.revision !== laboratory?.revision) ||
      (updateState === "error" &&
        actionFailure?.message === "lab_profile_conflict"));
  const unconfirmed =
    editable &&
    updateState === "error" &&
    (actionFailure?.failureResult === "unconfirmed" ||
      actionFailure?.message === "acknowledgement_unknown");
  const needsReload =
    conflict || unconfirmed || readState === "loading" || readState === "error";
  const canSave =
    editable &&
    !busy &&
    dirty &&
    !nameInvalid &&
    !descriptionInvalid &&
    !needsReload;

  function edit(field: "name" | "description" | "icon", value: string) {
    if (!editable || !fields || busy) return;
    const normalizedValue =
      field === "icon" ? canonicalizeProfileIcon(value) : value;
    setDraft({
      name: fields.name,
      description: fields.description,
      icon: canonicalizeProfileIcon(fields.icon),
      revision: fields.revision,
      [field]: normalizedValue,
    });
  }

  async function save() {
    if (!canSave || !fields) return;
    if (
      await runtime.act(updateOperation, {
        name,
        description,
        ...(icon ? { icon } : {}),
        revision: fields.revision,
      })
    )
      setDraft(undefined);
  }

  async function reload() {
    if (await runtime.act(readOperation)) setDraft(undefined);
  }

  const profileError =
    readState === "error"
      ? "reloadFailed"
      : conflict || unconfirmed
        ? conflict
          ? "conflict"
          : "unconfirmed"
        : editable && updateState === "error"
          ? "saveFailed"
          : undefined;

  const saveState: typeof updateState =
    dirty && updateState === "success" ? "idle" : updateState;

  const rawMembers = laboratory?.members ?? EMPTY_MEMBERS;
  const memberLookupIds = useMemo(
    () =>
      rawMembers
        .filter(
          (member) => !member.username?.trim() || !member.avatar_url?.trim(),
        )
        .map((member) => member.subject),
    [rawMembers],
  );
  const resolvedProfiles = useUserProfiles(memberLookupIds);
  const members = useMemo(() => {
    if (rawMembers.length === 0) return EMPTY_MEMBERS;
    let changed = false;
    const enriched = rawMembers.map((member) => {
      const profile = resolvedProfiles[member.subject];
      if (!profile) return member;
      const nextUsername = member.username?.trim()
        ? member.username
        : profile.displayName || undefined;
      const nextAvatar = member.avatar_url?.trim()
        ? member.avatar_url
        : profile.avatarUrl || undefined;
      if (
        nextUsername === member.username &&
        nextAvatar === member.avatar_url
      ) {
        return member;
      }
      changed = true;
      return {
        ...member,
        ...(nextUsername ? { username: nextUsername } : {}),
        ...(nextAvatar ? { avatar_url: nextAvatar } : {}),
      };
    });
    return changed ? enriched : rawMembers;
  }, [rawMembers, resolvedProfiles]);

  return {
    name: fields?.name ?? "",
    description: fields?.description ?? "",
    icon: icon || "flask",
    members,
    editable,
    nameInvalid: editable && activeDraft !== undefined && nameInvalid,
    descriptionInvalid,
    canSave,
    edit,
    save,
    reload: needsReload ? reload : undefined,
    profileError,
    readState,
    saveState,
  };
}
