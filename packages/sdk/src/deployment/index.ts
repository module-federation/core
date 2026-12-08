export {
  resolveManifest,
  computeDeploymentSnapshot,
  childSourceKey,
} from './computeSnapshot';
export {
  extractStaticPublicPath,
  projectModuleInfoEntry,
  projectGlobalModuleInfo,
  matchDeploymentRoute,
  toRouteSkeleton,
  projectDeploymentSnapshot,
  type ProjectDeploymentSnapshotOptions,
} from './projectSnapshot';
export {
  createDeploymentClient,
  createHttpDeploymentClient,
  createMemoryDeploymentStore,
  DeploymentSnapshotExpiredError,
  SNAPSHOT_EXPIRED_CODE,
} from './client';
export {
  createDiscoveryHandler,
  type DiscoveryHandlerOptions,
} from './handler';
export type {
  DiscoveryPhase,
  DiscoveryPriority,
  SnapshotAssetsMode,
  ProjectModuleInfoOptions,
  ProjectGlobalModuleInfoOptions,
  DeploymentRouteSkeleton,
  DeploymentDiscoveredRoute,
  DeploymentChildrenConfig,
  DeploymentApplicationConfig,
  DeploymentConfig,
  DeploymentRemoteRoute,
  DeploymentChildSource,
  DeploymentSnapshot,
  GenerateDeploymentSnapshotFn,
  ResolvedProducer,
  ResolveManifestOptions,
  RemoteReferenceResolverResult,
  ComputeDeploymentSnapshotOptions,
  DeploymentStoreReadInput,
  DeploymentStore,
  DeploymentApplicationRef,
  DeploymentDiscoveryContext,
  DeploymentClientOptions,
  HttpDeploymentClientOptions,
  DeploymentClientLifecycle,
  DeploymentClientResult,
  DeploymentClient,
} from './types';
