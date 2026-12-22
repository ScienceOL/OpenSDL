import { useCallback, useState } from "react";

/** Local visualization state is scoped to an owner and the fixed route's eligibility. */
export function useWorkstationPreview(ownerId: string | null, eligible = true) {
  const [state, setState] = useState(() => ({
    scope: { ownerId, eligible },
    previewPlaying: false,
  }));
  if (state.scope.ownerId !== ownerId || state.scope.eligible !== eligible)
    setState({ scope: { ownerId, eligible }, previewPlaying: false });
  const scope = state.scope;
  const togglePreview = useCallback(() => {
    setState((current) =>
      current.scope === scope && scope.eligible
        ? { ...current, previewPlaying: !current.previewPlaying }
        : current,
    );
  }, [scope]);
  return {
    previewPlaying:
      state.scope.ownerId === ownerId &&
      state.scope.eligible === eligible &&
      eligible &&
      state.previewPlaying,
    togglePreview,
  };
}
