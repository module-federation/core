export { StatsPlugin } from './StatsPlugin';
export { ManifestManager } from './ManifestManager';
export { StatsManager } from './StatsManager';
export {
  getFederationBuildIdentifier,
  setCompilationBuildVersion,
} from './buildVersion';
export * from './types';
export { createBuildVersionCoordinator } from './buildVersionCoordinator';
export {
  ExposeEagerPlugin,
  EarlyRuntimePlugin,
  normalizeEarlyRuntimeOption,
  preferPackageEsmRuntimePluginPath,
  type ExposeEagerEntry,
  type ExposeEagerPluginObjectOptions,
  type EarlyRuntimePluginOptions,
} from './plugins';
