import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ModuleFederationConfigNormalized } from '../types';

interface CreateBabelTransformerOptions {
  blacklistedPaths: string[];
  federationConfig: ModuleFederationConfigNormalized;
  originalBabelTransformerPath: string;
  tmpDirPath: string;
  enableInitializeCorePatching: boolean;
  enableRuntimeRequirePatching: boolean;
}

export function createBabelTransformer({
  blacklistedPaths,
  federationConfig,
  originalBabelTransformerPath,
  tmpDirPath,
  enableInitializeCorePatching,
  enableRuntimeRequirePatching,
}: CreateBabelTransformerOptions) {
  const outputPath = path.join(tmpDirPath, 'babel-transformer.js');
  const templatePath = require.resolve('../babel/transformer.js');
  const transformerTemplate = fs.readFileSync(templatePath, 'utf-8');
  const scriptRuntimePatchPath =
    require.resolve('../../babel-plugin/patch-script-runtime.js');

  const pluginOptions = {
    blacklistedPaths,
    remotes: federationConfig.remotes,
    shared: federationConfig.shared,
  };
  const enabledPatches = [
    enableInitializeCorePatching && {
      name: '@module-federation/metro/babel-plugin/patch-initialize-core',
      path: require.resolve('../../babel-plugin/patch-initialize-core.js'),
    },
    enableRuntimeRequirePatching && {
      name: '@module-federation/metro/babel-plugin/patch-require',
      path: require.resolve('../../babel-plugin/patch-require.js'),
    },
  ].filter((patch) => !!patch);
  const patches = enabledPatches.map((patch) => patch.name);

  // Metro hashes the generated transformer, not the Babel plugins it applies.
  // Include their sources so an upgrade invalidates modules they transformed.
  const pluginsCacheKey = createHash('sha256');
  for (const pluginPath of [
    require.resolve('../../babel-plugin/index.js'),
    ...enabledPatches.map((patch) => patch.path),
  ]) {
    pluginsCacheKey.update(fs.readFileSync(pluginPath));
  }

  const babelTransformer = transformerTemplate
    .replaceAll('__BABEL_TRANSFORMER_PATH__', () =>
      JSON.stringify(originalBabelTransformerPath),
    )
    .replaceAll('__FEDERATION_OPTIONS__', () => JSON.stringify(pluginOptions))
    .replaceAll('__BABEL_PATCHES__', () => JSON.stringify(patches))
    .replaceAll('__BABEL_PLUGINS_CACHE_KEY__', () =>
      JSON.stringify(pluginsCacheKey.digest('hex')),
    )
    .replaceAll('__SCRIPT_RUNTIME_PATCH_PATH__', () =>
      JSON.stringify(scriptRuntimePatchPath),
    );

  fs.writeFileSync(outputPath, babelTransformer, 'utf-8');

  return outputPath;
}
