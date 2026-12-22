import { useState } from "react";
import { isOperationCancelled } from "../cancellation";
import { useHubOrigin } from "../service/hubService";
import { useHubAssets } from "./queries/useHubQueries";
import { useDebounce } from "./useDebounce";
import type { SceneInstrument } from "./useSimulationEnvironment";
import type { HubAssetVersion } from "../types/hub";

export interface SimulationHubModelsProps {
  instrument: SceneInstrument;
  disabled: boolean;
  onApply: (asset: HubAssetVersion) => Promise<void>;
  onRestore?: () => Promise<boolean>;
}

/** Share catalog selection and save feedback across the Web and native pickers. */
export function useSimulationHubAssets({
  instrument,
  disabled,
  onApply,
  onRestore,
}: SimulationHubModelsProps) {
  const [search, setSearch] = useState("");
  const hubOrigin = useHubOrigin();
  const boundKey = instrument.asset;
  const [draft, setDraft] = useState<{
    boundKey: string;
    hubOrigin: string;
    key: string;
  } | null>(null);
  const [save, setSave] = useState<{
    hubOrigin: string;
    key: string;
    state: "loading" | "success" | "error";
  } | null>(null);
  const key =
    draft?.boundKey === boundKey && draft.hubOrigin === hubOrigin
      ? draft.key
      : boundKey;
  const query = useHubAssets({
    capability: "visual",
    limit: 32,
    sort: "featured",
    query: useDebounce(search.trim(), 250) || undefined,
  });
  const assets = query.data?.items ?? [];
  const options = assets.map((asset) => ({
    value: asset.pull_reference,
    label: `${asset.display_name} · ${asset.version}`,
  }));
  const bound = options.find((option) => option.value === boundKey);
  const current = bound?.label ?? boundKey;
  if (!bound) options.push({ value: boundKey, label: current });
  if (!options.some((option) => option.value === key))
    options.push({ value: key, label: key });
  const candidate = assets.find((asset) => asset.pull_reference === key);
  const state =
    save?.key === key && save.hubOrigin === hubOrigin
      ? save.state
      : ("idle" as const);
  const restore = key === boundKey ? onRestore : undefined;
  const replacement = key !== boundKey ? candidate : undefined;
  const canApply =
    !disabled && !!(restore || replacement) && state !== "loading";
  async function apply() {
    if (!canApply) return;
    setSave({ hubOrigin, key, state: "loading" });
    try {
      if (restore) {
        const restored = await restore();
        setSave({ hubOrigin, key, state: restored ? "success" : "error" });
      } else if (replacement) {
        await onApply(replacement);
        setSave({ hubOrigin, key, state: "success" });
      }
    } catch (error) {
      setSave(
        isOperationCancelled(error) ? null : { hubOrigin, key, state: "error" },
      );
    }
  }
  return {
    search,
    setSearch,
    query,
    options,
    current,
    hasAssets: assets.length > 0,
    key,
    select: (value: string) => {
      if (disabled || state === "loading") return;
      setDraft({ boundKey, hubOrigin, key: value });
      setSave(null);
    },
    state,
    canApply,
    restoring: !!restore,
    apply,
  };
}
