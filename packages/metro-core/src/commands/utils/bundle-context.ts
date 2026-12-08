let activeBundleDev: boolean | undefined;

/**
 * The bundle commands receive `dev` as a parsed argument, while the Metro config
 * is loaded by a separate helper. Keep the active mode in process-local state
 * so `withModuleFederation` can shape build-only virtual modules consistently
 * for CLI, RNEF/Rock, and direct command callers.
 */
export function setActiveBundleDev(dev: boolean): void {
  activeBundleDev = dev;
}

export function getActiveBundleDev(): boolean | undefined {
  return activeBundleDev;
}
