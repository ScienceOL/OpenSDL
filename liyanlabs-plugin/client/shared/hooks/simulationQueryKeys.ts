export function simulationSceneScopeKey(sceneId?: string | null): string {
  return sceneId ?? "__active__";
}

export function simulationRootQueryKey(identity: string) {
  return ["opensdl-simulation", identity] as const;
}

export function simulationEnvironmentQueryKey(
  identity: string,
  sceneId?: string | null,
) {
  return [
    "opensdl-simulation",
    identity,
    simulationSceneScopeKey(sceneId),
    "environment",
  ] as const;
}

export function simulationStatusQueryKey(identity: string) {
  return ["opensdl-simulation", identity, "status"] as const;
}
