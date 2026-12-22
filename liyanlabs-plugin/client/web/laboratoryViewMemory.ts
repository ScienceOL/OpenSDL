export type LaboratoryViewMemory =
  | { readonly mode: "gallery" }
  | { readonly mode: "detail"; readonly labId: string };

const STORAGE_PREFIX = "opensdl:laboratory:view-memory:v1:";
const fallbackStore = new Map<string, LaboratoryViewMemory>();

function storageKey(identity: string): string {
  return `${STORAGE_PREFIX}${identity}`;
}

function parseMemory(raw: string | null): LaboratoryViewMemory | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (record.mode === "gallery") {
      return { mode: "gallery" };
    }
    if (
      record.mode === "detail" &&
      typeof record.labId === "string" &&
      record.labId.trim().length > 0
    ) {
      return { mode: "detail", labId: record.labId };
    }
    return null;
  } catch {
    return null;
  }
}

export function readLaboratoryViewMemory(
  identity: string,
): LaboratoryViewMemory | null {
  if (!identity) return null;
  try {
    if (typeof localStorage !== "undefined") {
      const stored = parseMemory(localStorage.getItem(storageKey(identity)));
      if (stored) {
        fallbackStore.set(identity, stored);
        return stored;
      }
    }
  } catch {
    return fallbackStore.get(identity) ?? null;
  }
  return fallbackStore.get(identity) ?? null;
}

export function writeLaboratoryViewMemory(
  identity: string,
  memory: LaboratoryViewMemory,
): void {
  if (!identity) return;
  fallbackStore.set(identity, memory);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(storageKey(identity), JSON.stringify(memory));
    }
  } catch {
    return;
  }
}

export function clearLaboratoryViewMemory(identity?: string): void {
  if (identity) {
    fallbackStore.delete(identity);
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(storageKey(identity));
      }
    } catch {
      return;
    }
    return;
  }
  fallbackStore.clear();
  try {
    if (typeof localStorage !== "undefined") {
      const keys: string[] = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key?.startsWith(STORAGE_PREFIX)) {
          keys.push(key);
        }
      }
      for (const key of keys) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    return;
  }
}
