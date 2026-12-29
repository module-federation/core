import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  rmSync,
  realpathSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(packageRoot, 'package.json'));
const compiler = join(
  dirname(require.resolve('typescript/package.json')),
  'bin/tsc',
);
const fixture = mkdtempSync(join(tmpdir(), 'mf-react-types-'));
const packageDir = (name) => {
  for (
    let current = packageRoot;
    current !== dirname(current);
    current = dirname(current)
  ) {
    const candidate = join(current, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json')))
      return realpathSync(candidate);
  }
  throw new Error(`Cannot locate ${name}`);
};
const link = (name, directory = packageDir(name)) => {
  const target = join(fixture, 'node_modules', name);
  mkdirSync(dirname(target), { recursive: true });
  symlinkSync(directory, target, 'dir');
};

try {
  link('@module-federation/react', packageRoot);
  link('@module-federation/enhanced');
  link('@module-federation/sdk');
  link('@module-federation/bridge-shared');
  link('react');
  link('@types/react');
  link('@types/react-dom');
  link('@types/node');

  const source = `
import * as React from 'react';
import {
  createReactRemote,
  ReactRemote,
  createReactRemoteFactory,
  createBridgeComponent,
  BridgeRouterProvider,
  useHostBridgeRouter,
  useBridgeRouter,
  useBridgeNavigationSync,
  BridgeRouterSync,
  connectBridgeRouter,
  createBrowserNavigation,
  inferBasenameFromSplat,
  normalizeBasename,
  stripBasename,
  joinBasename,
  normalizeBridgeMemoryRoute,
  resolveInitialBridgeLocation,
  type CreateReactRemoteOptions,
  type ReactRemoteBoundComponent,
  type ReactRemotePlugin,
  type ReactRemoteSSRFallbackInfo,
  type SSRFallbackMode,
  type BridgeMemoryRoute,
  type BridgeNavigation,
  type BridgeProvider,
  type BridgeRouterAdapter,
  type BridgeRouterLocation,
} from '@module-federation/react';
import { createBridgeComponent as createServerBridge } from '@module-federation/react/server';
import {
  BridgeSSRContext,
  createBridgeSSRController,
  normalizeBridgeSSR,
  type BridgeSSRResult,
} from '@module-federation/react/ssr';
import {
  serviceApp,
  bridgeServicePlugin,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  type ServiceAppPluginOptions,
  type BridgeServicePrefetchOptions,
} from '@module-federation/react/service';
import {
  serviceApp as edgeServiceApp,
  createBridgeServiceHandler as createEdgeServiceHandler,
  createBridgeServiceProxyHandler as createEdgeServiceProxyHandler,
  fetchBridgeService as fetchEdgeService,
  prefetchBridgeService as prefetchEdgeService,
  clearPrefetchedBridgeServices as clearEdgePrefetches,
  adoptEarlyBridgeServicePrefetches as adoptEdgePrefetches,
} from '@module-federation/react/service/edge';
import serviceRuntimePlugin from '@module-federation/react/service/plugin';
import { defineDataLoader } from '@module-federation/react/data-loader';
import prefetchPlugin, { prefetch } from '@module-federation/react/prefetch';
import bridgePlugin from '@module-federation/react/plugin';
import { createBridgeRscServerComponent } from '@module-federation/react/rsc-server';
import { createBridgeRscClientComponent } from '@module-federation/react/rsc-client';
import Shop, * as namespace from './remote.js';
import * as namedOnly from './named-only.js';

bridgePlugin();
prefetchPlugin();
serviceRuntimePlugin(() => ({}));

const servicePlugin: ReactRemotePlugin = serviceApp({ direct: true });
const edgePlugin: ReactRemotePlugin = edgeServiceApp();
const mem: BridgeMemoryRoute = { entryPath: '/ok', initialEntries: ['/ok'] };
const normalizedMem = normalizeBridgeMemoryRoute(mem);
const inferred: string = inferBasenameFromSplat('/shop/products/42', 'products/42');
const normBase: string = normalizeBasename('/shop/');
const stripped: string | undefined = stripBasename('/shop/a', '/shop');
const joined: string = joinBasename('/a', '/shop');
const initLoc = resolveInitialBridgeLocation({ url: '/shop/items', basename: '/shop' });
const browserNav: BridgeNavigation = createBrowserNavigation();

const loader = defineDataLoader(async (params: { id: string }) => ({ ok: params.id }));
const factory = createReactRemoteFactory({
  plugins: [servicePlugin],
  useHostRouter: () => ({
    location: { pathname: '/shop/1', search: '', hash: '' },
    navigate: (_to: string | number) => {},
    splat: '1',
  }),
});

const DirectOptions = createReactRemote({
  remote: () => Promise.resolve(Shop),
  basename: '/shop',
  plugins: [servicePlugin],
});
const DirectShorthand = createReactRemote(() => Promise.resolve(Shop), {
  basename: '/shop',
  ssr: false,
});
const FactoryRemote = factory.createReactRemote({
  remote: () => Promise.resolve(Shop),
  autoInject: { instance: true, router: true, ssr: true },
  ssr: true,
});
const NamedComponent = createReactRemote({
  remote: () => Promise.resolve(namespace),
  exportName: 'Card',
});
const PlainComponent: React.ComponentType<{ label: string }> = NamedComponent;
const BoundCard: ReactRemoteBoundComponent<{ label: string }> = NamedComponent;

void DirectOptions.prefetch({ props: { count: 1 } });
void DirectShorthand.prefetch();
void FactoryRemote.prefetch({ props: { count: 2 } });
void factory.prefetch({ id: 'shop/App', basename: '/shop' });

function ProducerApp(props: { count: number }) {
  const bridge = useBridgeRouter();
  const sync = useBridgeNavigationSync({
    location: { pathname: '/items', search: '', hash: '' },
    navigate: (_to: string | number) => {},
  });
  return React.createElement(
    'div',
    null,
    bridge?.routerBasename,
    sync.active ? 'sync' : 'idle',
    props.count,
    React.createElement(BridgeRouterSync, {
      location: { pathname: '/items', search: '', hash: '' },
      navigate: (_to: string | number) => {},
    }),
  );
}

const provider: BridgeProvider<{ count: number }> = createBridgeComponent({
  rootComponent: ProducerApp,
});
const serverProvider = createServerBridge({
  rootComponent: ProducerApp,
});

const ssrMode: SSRFallbackMode = 'csr';
const ssrInfo: ReactRemoteSSRFallbackInfo = {
  moduleName: 'shop/App',
  error: new Error('boom'),
  mode: 'service',
};
const checkHost = (
  <BridgeRouterProvider
    value={{
      location: { pathname: '/shop/1', search: '', hash: '' },
      navigate: (_to: string | number) => {},
      splat: '1',
    }}
  >
    <DirectOptions count={1} />
    <DirectShorthand count={2} />
    <FactoryRemote count={3} />
    <NamedComponent label="ok" />
    <PlainComponent label="plain" />
    <BoundCard label="bound" />
    <ReactRemote remote={() => Promise.resolve(Shop)} props={{ count: 4 }} />
    <factory.ReactRemote id="shop/App" props={{ count: 5 }} />
  </BridgeRouterProvider>
);

const NamedOnlyOptions = createReactRemote({
  remote: () => Promise.resolve(namedOnly),
  exportName: 'Badge',
});
const NamedOnlyShorthand = createReactRemote(
  () => Promise.resolve(namedOnly),
  { exportName: 'Badge' },
);
const NamedOnlyFactory = factory.createReactRemote({
  remote: () => Promise.resolve(namedOnly),
  exportName: 'Badge',
});
const NamedOnlyPlain: React.ComponentType<{ text: string }> = NamedOnlyOptions;
const NamedOnlyShorthandPlain: React.ComponentType<{ text: string }> =
  NamedOnlyShorthand;
const NamedOnlyFactoryPlain: React.ComponentType<{ text: string }> =
  NamedOnlyFactory;

// @ts-expect-error named-only remote module without default export requires exportName
const badNamedOnlyOptions = createReactRemote({ remote: () => Promise.resolve(namedOnly) });
// @ts-expect-error named-only remote module without default export requires exportName in shorthand form
const badNamedOnlyShorthand = createReactRemote(() => Promise.resolve(namedOnly));
// @ts-expect-error named-only remote module without default export requires exportName in factory
const badNamedOnlyFactory = factory.createReactRemote({ remote: () => Promise.resolve(namedOnly) });
// @ts-expect-error named-only remote module without default export requires exportName in ReactRemote
const badNamedOnlyElement = React.createElement(ReactRemote, { remote: () => Promise.resolve(namedOnly), props: { text: 'missing-export' } });

// @ts-expect-error missing required prop count
const badDirect = React.createElement(DirectOptions, {});
// @ts-expect-error missing required prop count on shorthand
const badShorthand = React.createElement(DirectShorthand, {});
// @ts-expect-error wrong prop type on named export
const badNamed = React.createElement(NamedComponent, { label: 123 });

void [
  servicePlugin,
  edgePlugin,
  normalizedMem,
  inferred,
  normBase,
  stripped,
  joined,
  initLoc,
  browserNav,
  loader,
  provider,
  serverProvider,
  ssrMode,
  ssrInfo,
  checkHost,
  badDirect,
  badShorthand,
  badNamed,
  NamedOnlyPlain,
  NamedOnlyShorthandPlain,
  NamedOnlyFactoryPlain,
  badNamedOnlyOptions,
  badNamedOnlyShorthand,
  badNamedOnlyFactory,
  badNamedOnlyElement,
  useHostBridgeRouter,
  connectBridgeRouter,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  BridgeSSRContext,
  createBridgeSSRController,
  normalizeBridgeSSR,
  bridgeServicePlugin,
  createEdgeServiceHandler,
  createEdgeServiceProxyHandler,
  fetchEdgeService,
  prefetchEdgeService,
  clearEdgePrefetches,
  adoptEdgePrefetches,
  prefetch,
  createBridgeRscServerComponent,
  createBridgeRscClientComponent,
];
type _UnusedTypes = [
  CreateReactRemoteOptions,
  ServiceAppPluginOptions,
  BridgeServicePrefetchOptions,
  BridgeSSRResult,
  BridgeRouterAdapter,
  BridgeRouterLocation,
];
`;

  const nodeServiceSource = `
import {
  serviceApp,
  bridgeServicePlugin,
  createBridgeServiceHandler,
  createBridgeServiceProxyHandler,
  fetchBridgeService,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  type ServiceAppPluginOptions,
  type BridgeServiceCacheOptions,
  type BridgeServices,
  type BridgeServicePrefetchOptions,
} from '@module-federation/react/service';

const prefetchResult: Promise<false> = prefetchBridgeService({
  url: '/_modern/mf/service',
  moduleName: 'shop/Card',
});
clearPrefetchedBridgeServices();
adoptEarlyBridgeServicePrefetches();
void [
  serviceApp,
  bridgeServicePlugin,
  createBridgeServiceHandler,
  createBridgeServiceProxyHandler,
  fetchBridgeService,
  prefetchResult,
];
type _NodeServiceTypes = [
  ServiceAppPluginOptions,
  BridgeServiceCacheOptions,
  BridgeServices,
  BridgeServicePrefetchOptions,
];
`;

  const browserServiceBoundarySource = `
import {
  serviceApp,
  bridgeServicePlugin,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  // @ts-expect-error browser ./service entry must not declare server-only createBridgeServiceProxyHandler
  createBridgeServiceProxyHandler,
  // @ts-expect-error browser ./service entry must not declare server-only createBridgeServiceHandler
  createBridgeServiceHandler,
} from '@module-federation/react/service';

void [
  serviceApp,
  bridgeServicePlugin,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  createBridgeServiceProxyHandler,
  createBridgeServiceHandler,
];
`;

  const nodeEsmRuntimeProbe = `
import assert from 'node:assert/strict';
import {
  serviceApp,
  bridgeServicePlugin,
  createBridgeServiceHandler,
  createBridgeServiceProxyHandler,
  fetchBridgeService,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
} from '@module-federation/react/service';

for (const [name, value] of Object.entries({
  serviceApp,
  bridgeServicePlugin,
  createBridgeServiceHandler,
  createBridgeServiceProxyHandler,
  fetchBridgeService,
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
})) {
  assert.equal(typeof value, 'function', \`Expected \${name} to be a function\`);
}
assert.equal(
  await prefetchBridgeService({ url: '/_modern/mf/service', moduleName: 'shop/Card' }),
  false,
);
clearPrefetchedBridgeServices();
adoptEarlyBridgeServicePrefetches();
`;

  writeFileSync(
    join(fixture, 'remote.d.ts'),
    `import type * as React from 'react';
import type { BridgeProvider } from '@module-federation/react';
declare const Shop: BridgeProvider<{ count: number }>;
export declare const Card: React.FC<{ label: string }>;
export default Shop;
`,
  );
  writeFileSync(
    join(fixture, 'named-only.d.ts'),
    `import type * as React from 'react';
export declare const Badge: React.FC<{ text: string }>;
`,
  );
  writeFileSync(join(fixture, 'index.tsx'), source);
  writeFileSync(join(fixture, 'node-service.ts'), nodeServiceSource);
  writeFileSync(
    join(fixture, 'browser-service-boundary.ts'),
    browserServiceBoundarySource,
  );
  writeFileSync(
    join(fixture, 'node-esm-service-probe.mjs'),
    nodeEsmRuntimeProbe,
  );

  const configs = [
    {
      name: 'nodenext',
      include: [
        'index.tsx',
        'node-service.ts',
        'remote.d.ts',
        'named-only.d.ts',
      ],
      compilerOptions: {
        module: 'nodenext',
        moduleResolution: 'nodenext',
      },
    },
    {
      name: 'bundler',
      include: [
        'index.tsx',
        'browser-service-boundary.ts',
        'remote.d.ts',
        'named-only.d.ts',
      ],
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
      },
    },
    {
      name: 'bundler-node',
      include: [
        'index.tsx',
        'node-service.ts',
        'remote.d.ts',
        'named-only.d.ts',
      ],
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        customConditions: ['node'],
      },
    },
  ];

  for (const cfg of configs) {
    const tsconfigPath = join(fixture, `tsconfig.${cfg.name}.json`);
    writeFileSync(
      tsconfigPath,
      JSON.stringify(
        {
          compilerOptions: {
            target: 'es2022',
            jsx: 'react',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            esModuleInterop: true,
            ...cfg.compilerOptions,
          },
          include: cfg.include,
        },
        null,
        2,
      ),
    );
    const result = spawnSync(process.execPath, [compiler, '-p', tsconfigPath], {
      encoding: 'utf8',
      cwd: fixture,
    });
    if (result.status !== 0) {
      throw new Error(
        `Type check failed for ${cfg.name}:\n${result.stdout}\n${result.stderr}`,
      );
    }
    console.log(`Type check passed (${cfg.name})`);
  }

  const esmProbe = spawnSync(
    process.execPath,
    [join(fixture, 'node-esm-service-probe.mjs')],
    { encoding: 'utf8', cwd: fixture },
  );
  if (esmProbe.status !== 0) {
    throw new Error(
      `Node ESM named-import check for @module-federation/react/service failed:\n${esmProbe.stdout}\n${esmProbe.stderr}`,
    );
  }
  console.log(
    'Node ESM named-import check passed (@module-federation/react/service)',
  );
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
