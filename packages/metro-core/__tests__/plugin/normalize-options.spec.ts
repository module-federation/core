import path from 'node:path';
import { vol } from 'memfs';
import { afterEach, describe, expect, it, rs } from '@rstest/core';
import { getRequiredVersionFromDescriptionFile } from '@module-federation/sdk';

rs.mock('node:fs', () => {
  const memfs = require('memfs').fs;
  return { ...memfs, default: memfs };
});

import { toPosixPath } from '../../src/plugin/helpers';
import { normalizeOptions } from '../../src/plugin/normalize-options';

let projectCount = 0;
const DYNAMIC_REMOTE_TYPE_HINTS_PLUGIN =
  '@module-federation/dts-plugin/dynamic-remote-type-hints-plugin';

function createProjectRoot(
  packageJson: Record<string, unknown> = {
    dependencies: {
      react: '19.1.0',
      'react-native': '0.80.0',
    },
  },
) {
  projectCount += 1;
  const projectRoot = `/virtual/metro-core-${projectCount}`;
  vol.fromJSON({
    [path.join(projectRoot, 'package.json')]: JSON.stringify(packageJson),
  });
  return projectRoot;
}

function getShared() {
  return {
    react: {
      singleton: true,
      eager: false,
      version: '19.1.0',
      requiredVersion: '19.1.0',
    },
    'react-native': {
      singleton: true,
      eager: false,
      version: '0.80.0',
      requiredVersion: '0.80.0',
    },
  };
}

describe('normalizeOptions', () => {
  afterEach(() => {
    vol.reset();
    rs.restoreAllMocks();
  });

  it.each([
    ['^2.0.0', '^2.0.0', '^2.0.0'],
    ['2.1.0-RC.1', '2.1.0-RC.1', '2.1.0-RC.1'],
    ['github:org/repo#main', 'main', ''],
    ['github:org/repo#feature/metro', 'feature/metro', ''],
    [
      'git+https://github.com/org/repo.git#1234567890abcdef1234567890abcdef12345678',
      '1234567890abcdef1234567890abcdef12345678',
      '',
    ],
    ['github:org/repo#1234567', '1234567', ''],
    ['github:org/repo#semver:1234567', '1234567', '1234567'],
    ['github:org/repo#semver:^2.0.0', '^2.0.0', '^2.0.0'],
    ['github:org/repo#v2.1.0', 'v2.1.0', 'v2.1.0'],
    ['github:org/repo#semver:2.1.0-RC.1', '2.1.0-rc.1', '2.1.0-RC.1'],
    [
      'git+https://github.com/org/repo.git#v2.1.0-RC.1',
      'v2.1.0-rc.1',
      'v2.1.0-RC.1',
    ],
    ['github:org/repo#semver:not-a-range', 'not-a-range', 'not-a-range'],
    ['github:org/repo#semver:', 'semver:', 'semver:'],
    [
      'https://github.com/org/repo/tree/v1.2.3-rc.1#v1.2.3-RC.1',
      'v1.2.3-rc.1',
      'v1.2.3-rc.1',
    ],
    ['https://github.com/org/repo/tree/main', 'main', 'main'],
  ])(
    'normalizes the inferred Metro range for %s without changing SDK behavior or metadata',
    (dependency, sdkRange, metroRange) => {
      const packageJson = { dependencies: { lodash: dependency } };
      const originalPackageJson = JSON.stringify(packageJson);
      const projectRoot = createProjectRoot(packageJson);
      const shared = {
        ...getShared(),
        lodash: { singleton: true, version: '2.0.0' },
      };
      const originalShared = structuredClone(shared);

      // The SDK's existing contract is shared with webpack. These corrections
      // belong to Metro's inferred default, not to the common parser.
      expect(getRequiredVersionFromDescriptionFile(packageJson, 'lodash')).toBe(
        sdkRange,
      );

      const normalized = normalizeOptions(
        { name: 'MetroHost', shared },
        { projectRoot, tmpDirPath: projectRoot },
      );

      expect(normalized.shared.lodash.requiredVersion).toBe(metroRange);
      expect(getRequiredVersionFromDescriptionFile(packageJson, 'lodash')).toBe(
        sdkRange,
      );
      expect(JSON.stringify(packageJson)).toBe(originalPackageJson);
      expect(
        vol.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'),
      ).toBe(originalPackageJson);
      expect(shared).toEqual(originalShared);
    },
  );

  it.each([false, '', '^3.0.0', 'github:org/repo#main'])(
    'preserves an explicit requiredVersion %s instead of applying Git inference',
    (requiredVersion) => {
      const projectRoot = createProjectRoot({
        dependencies: { lodash: 'github:org/repo#semver:^2.0.0' },
      });

      const normalized = normalizeOptions(
        {
          name: 'MetroHost',
          shared: {
            ...getShared(),
            lodash: {
              singleton: true,
              version: '2.0.0',
              requiredVersion: requiredVersion as string | false,
            },
          },
        },
        { projectRoot, tmpDirPath: projectRoot },
      );

      expect(normalized.shared.lodash.requiredVersion).toBe(requiredVersion);
    },
  );

  it('defaults dts to false and does not inject type-hints plugin', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
      } as any,
      { projectRoot, tmpDirPath },
    );

    expect(normalized.dts).toBe(false);
    expect(normalized.plugins).not.toContain(DYNAMIC_REMOTE_TYPE_HINTS_PLUGIN);
  });

  it('supports runtimePlugins as the primary config field', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const runtimePluginPath = path.join(projectRoot, 'runtime-plugin.js');
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
        runtimePlugins: [runtimePluginPath],
      } as any,
      { projectRoot, tmpDirPath },
    );

    const metroCorePluginPath =
      require.resolve('../../src/modules/metroCorePlugin.ts');
    expect(normalized.plugins).toEqual([
      toPosixPath(path.relative(tmpDirPath, metroCorePluginPath)),
      toPosixPath(path.relative(tmpDirPath, runtimePluginPath)),
    ]);
  });

  it('resolves non-dot local runtime plugin paths from project root', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const runtimePluginPath = path.join(projectRoot, 'runtime-plugin.js');
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
        runtimePlugins: ['runtime-plugin.js'],
      } as any,
      { projectRoot, tmpDirPath },
    );

    const metroCorePluginPath =
      require.resolve('../../src/modules/metroCorePlugin.ts');
    expect(normalized.plugins).toEqual([
      toPosixPath(path.relative(tmpDirPath, metroCorePluginPath)),
      toPosixPath(path.relative(tmpDirPath, runtimePluginPath)),
    ]);
  });

  it('resolves nested non-dot local runtime plugin paths from project root', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const runtimePluginPath = path.join(projectRoot, 'plugins', 'my-plugin.ts');
    vol.mkdirSync(path.dirname(runtimePluginPath), { recursive: true });
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
        runtimePlugins: ['plugins/my-plugin.ts'],
      } as any,
      { projectRoot, tmpDirPath },
    );

    const metroCorePluginPath =
      require.resolve('../../src/modules/metroCorePlugin.ts');
    expect(normalized.plugins).toEqual([
      toPosixPath(path.relative(tmpDirPath, metroCorePluginPath)),
      toPosixPath(path.relative(tmpDirPath, runtimePluginPath)),
    ]);
  });

  it('keeps bare package runtime plugin specifiers unchanged', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
        runtimePlugins: ['@scope/pkg/plugin', 'pkg-name'],
      } as any,
      { projectRoot, tmpDirPath },
    );

    const metroCorePluginPath =
      require.resolve('../../src/modules/metroCorePlugin.ts');
    expect(normalized.plugins).toEqual([
      toPosixPath(path.relative(tmpDirPath, metroCorePluginPath)),
      '@scope/pkg/plugin',
      'pkg-name',
    ]);
  });

  it('deduplicates runtime plugins while preserving order', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const runtimePluginPath = path.join(projectRoot, 'runtime-plugin.js');
    const runtimePluginTwoPath = path.join(
      projectRoot,
      'runtime-plugin-two.js',
    );
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');
    vol.writeFileSync(runtimePluginTwoPath, 'module.exports = () => ({})');

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
        runtimePlugins: [
          runtimePluginPath,
          runtimePluginPath,
          runtimePluginTwoPath,
        ],
      } as any,
      { projectRoot, tmpDirPath },
    );

    const metroCorePluginPath =
      require.resolve('../../src/modules/metroCorePlugin.ts');
    expect(normalized.plugins).toEqual([
      toPosixPath(path.relative(tmpDirPath, metroCorePluginPath)),
      toPosixPath(path.relative(tmpDirPath, runtimePluginPath)),
      toPosixPath(path.relative(tmpDirPath, runtimePluginTwoPath)),
    ]);
  });

  it('keeps dts enabled without injecting extra runtime plugins', () => {
    const projectRoot = createProjectRoot();
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    vol.mkdirSync(tmpDirPath, { recursive: true });

    const normalized = normalizeOptions(
      {
        name: 'MetroHost',
        shared: getShared(),
        dts: true,
      } as any,
      { projectRoot, tmpDirPath },
    );

    expect(normalized.dts).toBe(true);
    expect(normalized.plugins).not.toContain(DYNAMIC_REMOTE_TYPE_HINTS_PLUGIN);
  });
});
