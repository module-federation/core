import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@rstest/core';
import type { Dependency, Module } from 'metro';
import type { Resolution } from 'metro-resolver';
import { createModulePathRemapper } from '../../../src/commands/utils/create-module-path-remapper';
import {
  createMetroConsumer,
  metroVersions,
  type MetroConsumer,
} from '../../compatibility/consumer';

const workspaceRoot = path.resolve(process.cwd(), 'remapper-workspace');
const projectRoot = path.join(workspaceRoot, 'apps/remote');
const localRequire = createRequire(import.meta.url);

describe.each(metroVersions)(
  'remote bundle paths with Metro $version',
  ({ alias }) => {
    let consumer: MetroConsumer;
    beforeAll(() => {
      consumer = createMetroConsumer(alias);
    });
    afterAll(() => consumer?.cleanup());

    const metroRoot = path.dirname(
      localRequire.resolve(`${alias}/package.json`),
    );
    const { getModuleParams } = localRequire(
      path.join(metroRoot, 'src/DeltaBundler/Serializers/helpers/js.js'),
    ) as typeof import('metro/src/DeltaBundler/Serializers/helpers/js');
    const countingSetModule = localRequire(
      path.join(metroRoot, 'src/lib/CountingSet.js'),
    );
    const CountingSet = countingSetModule.default ?? countingSetModule;

    it.each([
      ['project root', projectRoot],
      ['explicit workspace server root', workspaceRoot],
    ])('keeps exposed and shared URLs relative to the %s', (_, serverRoot) => {
      // The remapper and serializer must resolve the same Metro version.
      const { createModulePathRemapper } = consumer.require(
        path.join(
          consumer.packageDir,
          'dist/commands/utils/create-module-path-remapper.js',
        ),
      ) as typeof import('../../../src/commands/utils/create-module-path-remapper');
      const remapper = createModulePathRemapper(serverRoot);
      const entry = path.join(projectRoot, 'node_modules/.mf-metro/remote.js');
      const modules = [
        ['./native.js', 'exposed/native.bundle'],
        ['./screens/details.js', 'exposed/screens/details.bundle'],
        ['./screens/day.js', 'exposed/screens/day.view.bundle'],
        [
          '../../node_modules/@scope/library/index.js',
          'shared/@scope/library.bundle',
        ],
      ];
      const paths: Record<string, string> = {};
      const ids: string[] = [];
      const dependencies = new Map<string, Dependency>();

      expect(serverRoot).not.toBe(process.cwd());
      for (const [source, bundle] of modules) {
        const originalPath = path.resolve(projectRoot, source);
        remapper.addMapping(originalPath, bundle);
        const resolution = remapper.remap({
          type: 'sourceFile',
          filePath: originalPath,
        });
        if (resolution.type !== 'sourceFile')
          throw new Error('Expected a source file resolution');
        expect(path.isAbsolute(resolution.filePath)).toBe(true);
        expect(remapper.reverse(resolution.filePath)).toBe(originalPath);
        ids.push(originalPath);
        const bundlePath =
          alias === 'metro-088' ? bundle : path.normalize(bundle);
        paths[originalPath] = `/${bundlePath}?modulesOnly=true&runModule=false`;
        dependencies.set(source, {
          absolutePath: resolution.filePath,
          data: {
            name: source,
            data: { asyncType: 'async', key: source, locs: [] },
          },
        });
      }

      const module: Module = {
        path: entry,
        dependencies,
        inverseDependencies: new CountingSet(),
        getSource: () => Buffer.from(''),
        output: [],
      };
      expect(
        getModuleParams(module, {
          createModuleId: (filename) => remapper.reverse(filename),
          dev: false,
          includeAsyncPaths: true,
          projectRoot,
          serverRoot,
          sourceUrl: 'file:///remote.bundle',
        }),
      ).toEqual([entry, { ...ids, paths }]);
    });
  },
);

describe('module path mappings', () => {
  it('leaves unrelated resolutions unchanged and removes reverse mappings', () => {
    const remapper = createModulePathRemapper(projectRoot);
    const source: Resolution = {
      type: 'sourceFile',
      filePath: path.join(projectRoot, 'native.js'),
    };
    const other: Resolution = {
      type: 'sourceFile',
      filePath: path.join(projectRoot, 'other.js'),
    };
    const asset: Resolution = {
      type: 'assetFiles',
      filePaths: [path.join(projectRoot, 'icon.png')],
    };
    const empty: Resolution = { type: 'empty' };
    remapper.addMapping(source.filePath, 'exposed/native.bundle');
    const mapped = remapper.remap(source);
    if (mapped.type !== 'sourceFile') throw new Error('Expected a source file');
    const previousOverride = mapped.filePath;
    expect(path.relative(projectRoot, previousOverride)).toBe(
      path.join('exposed', 'native.bundle'),
    );
    expect(remapper.reverse(previousOverride)).toBe(source.filePath);
    expect(remapper.remap(other)).toEqual(other);
    expect(remapper.remap(asset)).toEqual(asset);
    expect(remapper.remap(empty)).toEqual(empty);
    expect(remapper.reverse(other.filePath)).toBe(other.filePath);

    remapper.removeMapping(source.filePath);
    expect(remapper.remap(source)).toEqual(source);
    expect(remapper.reverse(previousOverride)).toBe(previousOverride);
  });
});
