export {
  ModuleFederationPlugin,
  GetPublicPathPlugin,
  TreeShakingSharedPlugin,
  PLUGIN_NAME,
} from '@module-federation/rspack/plugin';
export { createModuleFederationConfig } from '@module-federation/sdk';
export {
  setCompilationBuildVersion,
  createBuildVersionCoordinator,
  ExposeEagerPlugin,
  EarlyRuntimePlugin,
  type ExposeEagerEntry,
  type ExposeEagerPluginObjectOptions,
  type EarlyRuntimePluginOptions,
} from '@module-federation/manifest';
