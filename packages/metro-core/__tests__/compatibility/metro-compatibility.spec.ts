import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from '@rstest/core';
import { satisfies } from 'semver';
import type {
  Dependency,
  Module,
  ReadOnlyGraph,
  SerializerOptions,
} from 'metro';
import type { ConfigT } from 'metro-config';
import {
  createMetroConsumer,
  metroVersions,
  type MetroConsumer,
} from './consumer';

type Compatibility = typeof import('../../src/utils/metro-compat');
type Format = 'js' | 'mjs';

async function load<T>(consumer: MetroConsumer, file: string, format: Format) {
  const filename = path.join(consumer.packageDir, 'dist', `${file}.${format}`);
  return (
    format === 'js'
      ? consumer.require(filename)
      : await import(/* webpackIgnore: true */ pathToFileURL(filename).href)
  ) as T;
}

function createSerializerFixture(
  consumer: MetroConsumer,
  { CountingSet }: Pick<Compatibility, 'CountingSet'>,
  runtime: string,
) {
  const projectRoot = path.join(consumer.root, 'project');
  const entry = path.join(projectRoot, 'src/index.js');
  const remote = path.join(projectRoot, 'virtual/remote.js');
  const shared = path.join(projectRoot, 'virtual/shared.js');
  const later = path.join(projectRoot, 'virtual/later.js');
  const dependency = (
    name: string,
    absolutePath: string,
    asyncType: 'async' | null = null,
  ): Dependency => ({
    absolutePath,
    data: { name, data: { asyncType, key: name, locs: [] } },
  });
  const module = (
    filename: string,
    code: string,
    dependencies: Dependency[] = [],
    type = 'js/module',
  ): Module => {
    const data = { code, lineCount: code.split('\n').length, map: [] };
    return {
      path: filename,
      dependencies: new Map(dependencies.map((item) => [item.data.name, item])),
      inverseDependencies: new CountingSet(),
      getSource: () => Buffer.from(code),
      output: [{ type, data }],
    };
  };
  const modules = [
    module(
      entry,
      `host__d(function(global, require, _importDefault, _importAll, module, exports, dependencyMap) {
        global.execution = [require(dependencyMap[0]), require(dependencyMap[1])];
        global.asyncPath = dependencyMap.paths[dependencyMap[2]];
      });`,
      [
        dependency('shop/Button', remote),
        dependency('lodash', shared),
        dependency('shop/Later', later, 'async'),
      ],
    ),
    ...[
      [remote, 'remote'],
      [shared, 'shared'],
      [later, 'later'],
    ].map(([filename, value]) =>
      module(
        filename,
        `host__d(function(global, require, _importDefault, _importAll, module) {
          module.exports = ${JSON.stringify(value)};
        });`,
      ),
    ),
  ];
  const ids = new Map<string, number>();
  const options = {
    asyncRequireModulePath: consumer.metroRequire.resolve(
      'metro-runtime/src/modules/asyncRequire',
    ),
    createModuleId: (filename: string) => {
      if (!ids.has(filename)) ids.set(filename, ids.size);
      return ids.get(filename) as number;
    },
    dev: false,
    includeAsyncPaths: true,
    projectRoot,
    serverRoot: projectRoot,
    sourceUrl: 'http://localhost:8081/index.bundle?platform=ios',
    processModuleFilter: () => true,
    runBeforeMainModule: [],
    runModule: true,
    modulesOnly: false,
    globalPrefix: 'host',
    getRunModuleStatement: (id: string | number) => `host__r(${id});`,
    shouldAddToIgnoreList: () => false,
    inlineSourceMap: false,
  } satisfies SerializerOptions & { globalPrefix: string };
  const preModules = [
    module('require.js', runtime, [], 'js/script'),
    module('prelude', 'globalThis.preludeRan = true;', [], 'js/script/virtual'),
  ];
  return {
    entry,
    later,
    module,
    options,
    preModules,
    graph: {
      transformOptions: { platform: 'ios' },
      dependencies: new Map(modules.map((item) => [item.path, item])),
    } as ReadOnlyGraph,
    federation: {
      name: 'host',
      filename: 'host.bundle',
      remotes: { shop: 'shop@http://localhost/shop.bundle' },
      exposes: { './card': './src/index.js' },
      shared: {
        react: { requiredVersion: false },
        'react-native': { requiredVersion: false },
        lodash: { requiredVersion: false },
      },
      shareStrategy: 'loaded-first' as const,
      dts: false,
    },
  };
}

describe.each(metroVersions)(
  'published package with Metro $version',
  ({ alias, version }) => {
    let consumer: MetroConsumer;
    let runtimeFile: string;
    let runtimeSource: string;
    let transformRuntime: (source: string) => string;
    const metroPrivate = <T = any>(file: string): T => {
      const exported = consumer.require(`metro/private/${file}`);
      return exported.default ?? exported;
    };

    beforeAll(() => {
      consumer = createMetroConsumer(alias);
      const { transformSync } = consumer.metroRequire(
        '@babel/core',
      ) as typeof import('@babel/core');
      const patchRequire = consumer.require(
        path.join(consumer.packageDir, 'babel-plugin/patch-require.js'),
      );
      runtimeFile = consumer.metroRequire.resolve(
        'metro-runtime/src/polyfills/require.js',
      );
      runtimeSource = readFileSync(runtimeFile, 'utf8');
      transformRuntime = (source) => {
        const result = transformSync(source, {
          babelrc: false,
          configFile: false,
          filename: runtimeFile,
          plugins: [patchRequire],
        });
        if (!result?.code)
          throw new Error('Metro require transform produced no code');
        return result.code;
      };
    });

    afterAll(() => consumer?.cleanup());

    it('resolves the selected version of every Metro peer', () => {
      expect(consumer.version).toBe(version);
      const { peerDependencies } = JSON.parse(
        readFileSync(path.join(consumer.packageDir, 'package.json'), 'utf8'),
      ) as { peerDependencies: Record<string, string> };
      for (const name of [
        'metro',
        'metro-config',
        'metro-file-map',
        'metro-resolver',
        'metro-source-map',
      ]) {
        const actualVersion = consumer.require(`${name}/package.json`).version;
        expect(actualVersion).toBe(version);
        expect(satisfies(actualVersion, peerDependencies[name])).toBe(true);
      }
    });

    it.each(['js', 'mjs'] as const)(
      'executes main and exposed bundles from %s output',
      async (format) => {
        const api =
          format === 'js'
            ? consumer.require('@module-federation/metro')
            : await import(
                /* webpackIgnore: true */ pathToFileURL(
                  path.join(consumer.root, 'public-entry.mjs'),
                ).href
              );
        const runtime = transformRuntime(runtimeSource);
        const fixture = createSerializerFixture(
          consumer,
          { CountingSet: metroPrivate('lib/CountingSet') },
          runtime,
        );
        const { entry, preModules, graph, options } = fixture;
        mkdirSync(options.projectRoot, { recursive: true });
        writeFileSync(
          path.join(options.projectRoot, 'package.json'),
          JSON.stringify({ name: 'host' }),
        );
        const { getDefaultConfig } = consumer.require(
          'metro-config',
        ) as typeof import('metro-config');
        const defaultConfig = await getDefaultConfig(options.projectRoot);
        const command = process.argv[2];
        process.argv[2] = 'bundle-mf-remote';
        let serializer: ConfigT['serializer']['customSerializer'];
        try {
          serializer = api.withModuleFederation(
            defaultConfig,
            fixture.federation,
          ).serializer.customSerializer;
        } finally {
          process.argv[2] = command;
        }
        if (!serializer) throw new Error('Expected a custom serializer');
        const main = {
          __DEV__: false,
          __METRO_GLOBAL_PREFIX__: 'host',
          execution: [],
          asyncPath: '',
          __EARLY_SHARED__: [],
          __EARLY_REMOTES__: [],
          preludeRan: false,
        };
        const code = await serializer(entry, preModules, graph, options);
        runInNewContext(`const global = globalThis;\n${code}`, main);
        expect(Array.from(main.execution)).toEqual(['remote', 'shared']);
        expect(Array.from(main.__EARLY_SHARED__)).toEqual([
          'react',
          'react-native',
          'lodash',
        ]);
        expect(Array.from(main.__EARLY_REMOTES__)).toEqual(['shop/Button']);
        expect(main.preludeRan).toBe(true);
        const asyncUrl = new URL(main.asyncPath, options.sourceUrl);
        expect(asyncUrl.searchParams.get('platform')).toBe('ios');
        expect(asyncUrl.pathname).toBe(
          alias === 'metro-088'
            ? '/virtual/later.js.bundle'
            : '/virtual/later.bundle',
        );

        // The loader removes only the .bundle suffix from Metro's split URL.
        const devId = asyncUrl.pathname.slice(1, -'.bundle'.length);
        const devSerializer = getModuleFederationSerializer(
          fixture.config,
          false,
        );
        if (!devSerializer)
          throw new Error('Expected a development serializer');
        for (const [serialize, filename, bundleId, modulesOnly] of [
          [serializer, entry, 'exposed/card', true],
          [serializer, entry, 'exposed/card', false],
          [devSerializer, fixture.later, devId, true],
        ] as const) {
          const deps = {
            shared: {} as Record<string, string[]>,
            remotes: {} as Record<string, string[]>,
          };
          const context = {
            __DEV__: false,
            __METRO_GLOBAL_PREFIX__: 'host',
            __FEDERATION__: { __NATIVE__: { host: { deps } } },
            execution: [],
            preludeRan: false,
          };
          const split = await serialize(filename, preModules, graph, {
            ...options,
            runModule: false,
            modulesOnly,
          });
          runInNewContext(
            `const global = globalThis;\n${modulesOnly ? runtime : ''}\n${split}\nhost__r(${options.createModuleId(entry)});`,
            context,
          );
          expect(Array.from(context.execution)).toEqual(['remote', 'shared']);
          expect(Array.from(deps.shared[bundleId])).toEqual([
            'react',
            'react-native',
            'lodash',
          ]);
          expect(Array.from(deps.remotes[bundleId])).toEqual(['shop/Button']);
          expect(context.preludeRan).toBe(!modulesOnly);
        }

        const nodeEntry = path.join(
          options.projectRoot,
          'node_modules/library/index.js',
        );
        const nodeGraph = {
          ...graph,
          dependencies: new Map([
            [nodeEntry, fixture.module(nodeEntry, 'host__d(function() {});')],
          ]),
        } as ReadOnlyGraph;
        const nodeOptions = { ...options, runModule: false };
        expect(
          await serializer(nodeEntry, preModules, nodeGraph, nodeOptions),
        ).toBe(
          metroPrivate<Compatibility['bundleToString']>('lib/bundleToString')(
            metroPrivate<Compatibility['baseJSBundle']>(
              'DeltaBundler/Serializers/baseJSBundle',
            )(nodeEntry, preModules, nodeGraph, nodeOptions),
          ).code,
        );
      },
    );

    it.each([1, 2])(
      'isolates real require polyfills after %s transformations',
      (passes) => {
        let runtime = runtimeSource;
        for (let pass = 0; pass < passes; pass++)
          runtime = transformRuntime(runtime);
        const familyIds: string[] = [];
        const register = (_type: unknown, id: string) => familyIds.push(id);
        const existingReg = () => {};
        const existingSig = () => {};
        const context = {
          __DEV__: true,
          $RefreshReg$: existingReg,
          $RefreshSig$: existingSig,
          host__ReactRefresh: { register },
          remote__ReactRefresh: { register },
        };
        const install = (prefix: string) =>
          `(function(__METRO_GLOBAL_PREFIX__) { ${runtime}\n })(${JSON.stringify(prefix)});`;
        runInNewContext(
          `const global = globalThis;\n${install('host')}\n${install('remote')}
      host__d(function(global) { global.$RefreshReg$(() => null, 'Card'); }, 7, []);
      remote__d(function(global) { global.$RefreshReg$(() => null, 'Card'); }, 7, []);
      host__r(7); remote__r(7);`,
          context,
        );
        expect(familyIds).toEqual([
          'host 7 Card',
          'host 7 %exports%',
          'remote 7 Card',
          'remote 7 %exports%',
        ]);
        expect(context.$RefreshReg$).toBe(existingReg);
        expect(context.$RefreshSig$).toBe(existingSig);
      },
    );

    it('updates virtual modules and resolves platform files through a real Metro server', async () => {
      const projectRoot = path.join(consumer.root, 'project');
      mkdirSync(projectRoot, { recursive: true });
      for (const [filename, content] of [
        ['index.js', "require('./dependency');"],
        ['dependency.js', "module.exports = 'default';"],
        ['dependency.ios.js', "module.exports = 'ios';"],
      ]) {
        writeFileSync(path.join(projectRoot, filename), content);
      }
      const { getDefaultConfig, mergeConfig } = consumer.require(
        'metro-config',
      ) as typeof import('metro-config');
      const config = mergeConfig(await getDefaultConfig(projectRoot), {
        projectRoot,
        watchFolders: [projectRoot],
        cacheStores: [],
        maxWorkers: 1,
        resolver: { useWatchman: false },
        reporter: { update() {} },
        watcher: { unstable_autoSaveCache: { enabled: false } },
        transformer: {
          babelTransformerPath: consumer.metroRequire.resolve(
            'metro-babel-transformer',
          ),
        },
      });
      const { Server } = await load<Compatibility>(
        consumer,
        'utils/metro-compat',
        'js',
      );
      const { VirtualModuleManager } = await load<
        typeof import('../../src/utils/vm-manager')
      >(consumer, 'utils/vm-manager', 'js');
      const { createResolver } = await load<
        typeof import('../../src/commands/utils/create-resolver')
      >(consumer, 'commands/utils/create-resolver', 'js');
      const server = new Server(config, { watch: false });
      try {
        const bundler = server.getBundler().getBundler();
        const manager = new VirtualModuleManager(config);
        const virtualFile = path.join(projectRoot, 'virtual.js');
        manager.setup(bundler);
        await manager.getTransformOptions()(
          [],
          { dev: false, hot: false, platform: 'ios' },
          async () => [],
        );
        const options = {
          customTransformOptions: {},
          dev: false,
          experimentalImportSupport: false,
          inlinePlatform: false,
          inlineRequires: false,
          minify: false,
          nonInlinedRequires: [],
          platform: 'ios',
          type: 'module',
          unstable_transformProfile: 'default',
        } as Parameters<typeof bundler.transformFile>[1];
        manager.registerVirtualModule(
          virtualFile,
          () => "module.exports = 'first';",
        );
        const first = await bundler.transformFile(virtualFile, options);
        manager.registerVirtualModule(
          virtualFile,
          () => "module.exports = 'second';",
        );
        const second = await bundler.transformFile(virtualFile, options);
        expect(first.output[0].data.code).toContain('first');
        expect(second.output[0].data.code).toContain('second');
        expect(second.getSource().toString()).toBe(
          "module.exports = 'second';",
        );
        expect(second.unstable_transformResultKey).not.toBe(
          first.unstable_transformResultKey,
        );
        expect(existsSync(virtualFile)).toBe(false);
        const resolver = await createResolver(server, 'ios');
        expect(
          resolver.resolve({
            from: path.join(projectRoot, 'index.js'),
            to: './dependency',
          }),
        ).toBe(path.join(projectRoot, 'dependency.ios.js'));
      } finally {
        await server.end();
      }
    });
  },
);
