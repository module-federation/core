import path from 'node:path';
import type { ConfigT, InputConfigT, YargArguments } from 'metro-config';
import { loadConfig, mergeConfig, resolveConfig } from 'metro-config';
import { CLIError } from '../../utils/errors';
import type { Config } from '../types';
import { withExpoCliDefaults } from './expo';

function getOverrideConfig(cfg: Config, config: ConfigT): InputConfigT {
  // create alias for path - seems like a bug in rslib
  const nodePath = path;
  const resolver: Partial<ConfigT['resolver']> = {
    // the platforms of the Metro config are kept after the ones the CLI
    // reports: an Expo app declares them there and has no platform packages
    // for the CLI to report. The order is part of Metro's cache key.
    platforms: [
      ...new Set([
        ...Object.keys(cfg.platforms),
        ...(config.resolver?.platforms ?? []),
        'native',
      ]),
    ],
  };

  return {
    resolver,
    serializer: {
      getModulesRunBeforeMainModule: (entryFilePath) => [
        ...(config.serializer?.getModulesRunBeforeMainModule?.(entryFilePath) ||
          []),
        require.resolve(
          nodePath.join(cfg.reactNativePath, 'Libraries/Core/InitializeCore'),
          { paths: [cfg.root] },
        ),
      ],
    },
  };
}

export default async function loadMetroConfig(
  cfg: Config,
  options: YargArguments = {},
): Promise<ConfigT> {
  const cwd = cfg.root;
  const projectConfig = await resolveConfig(options.config, cwd);

  if (projectConfig.isEmpty) {
    throw new CLIError(`No Metro config found in ${cwd}`);
  }

  const config = await loadConfig({ cwd, ...options });

  const overrideConfig = getOverrideConfig(cfg, config);

  return withExpoCliDefaults(mergeConfig(config, overrideConfig), cfg.root);
}
