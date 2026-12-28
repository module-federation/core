import { withModuleFederation, updateManifest } from '@module-federation/metro';
import commands, {
  type Config,
  type BundleFederatedHostArgs,
  type BundleFederatedRemoteArgs,
} from '@module-federation/metro/commands';
import type {
  ModuleFederationConfig,
  ModuleFederationConfigNormalized,
  ModuleFederationExtraOptions,
} from '@module-federation/metro/types';
import type { ConfigT } from 'metro-config';

declare const metroConfig: ConfigT;
const federationConfig: ModuleFederationConfig = {
  name: 'host',
  shared: { react: { singleton: true, requiredVersion: false } },
};
const extra: ModuleFederationExtraOptions = {
  flags: { unstable_patchHMRClient: true },
};
const result: ConfigT = withModuleFederation(
  metroConfig,
  federationConfig,
  extra,
);

declare const commandConfig: Config;
declare const hostArgs: BundleFederatedHostArgs;
declare const remoteArgs: BundleFederatedRemoteArgs;
const host: Promise<void> = commands.bundleFederatedHost(
  [],
  commandConfig,
  hostArgs,
);
const remote: Promise<void> = commands.bundleFederatedRemote(
  [],
  commandConfig,
  remoteArgs,
);
const loadedConfig: Promise<ConfigT> = commands.loadMetroConfig(commandConfig, {
  resetCache: true,
});

declare const normalized: ModuleFederationConfigNormalized;
const manifestPath: string = updateManifest(
  'mf-manifest.json',
  normalized,
  new Map(),
);

withModuleFederation(metroConfig, {
  name: 'host',
  // @ts-expect-error Invalid shared options must remain rejected.
  shared: 123,
});
withModuleFederation(metroConfig, federationConfig, {
  flags: {
    // @ts-expect-error Invalid flag types must remain rejected.
    unstable_patchHMRClient: 123,
  },
});

void [result, host, remote, loadedConfig, manifestPath];
