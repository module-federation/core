/** @jest-environment node */
import { transformSync } from '@swc/core';
import type { Compilation, Module, Dependency } from 'webpack';
import type NormalModuleFactory from 'webpack/lib/NormalModuleFactory';
import {
  collectBridgeMetadata,
  createBridgeMetadataReader,
  annotateBridgeExposes,
} from '../src/bridgeMetadata';
import type { Stats } from '@module-federation/sdk';

describe('Bridge built module metadata', () => {
  let modules: Map<string, Module>;
  let read: ReturnType<typeof createBridgeMetadataReader>;
  beforeEach(() => {
    modules = new Map();
    read = createBridgeMetadataReader({
      compiler: {
        webpack: { experiments: { swc: { transformSync } } },
      },
      moduleGraph: {
        getModule: (dependency: Dependency & { request: string }) =>
          modules.get(dependency.request) || null,
      },
    } as unknown as Compilation);
  });
  function source(code: string, filename = 'entry.tsx'): Module {
    const module = {
      type: 'javascript/auto',
      identifier: () => filename,
      originalSource: () => ({ source: () => code }),
      get dependencies() {
        return [...modules.keys()].map((request) => ({
          request,
          category: 'esm',
        }));
      },
    } as unknown as Module;
    modules.set(`./${filename}`, module);
    modules.set(`./${filename.replace(/\.[^.]+$/, '')}`, module);
    return module;
  }
  it.each([
    "import { createModernBridgeComponent } from '@modern-js/runtime/mf'; export default createModernBridgeComponent({ rootComponent: App });",
    "import { createModernBridgeComponent as bridge } from '@modern-js/runtime/mf'; const provider = bridge({ rootComponent: App }); export default provider;",
    "import * as mf from '@modern-js/runtime/mf'; export default mf.createModernBridgeComponent({ rootComponent: App });",
    "import { createBridgeComponent } from '@module-federation/bridge-react'; export default createBridgeComponent({ rootComponent: () => null });",
    "import { createBridgeComponent as bridge } from '@module-federation/bridge-react/v18'; const provider = bridge({ rootComponent: App }); export default provider;",
    "import * as bridge from '@module-federation/bridge-react/base'; const provider = bridge.createBridgeComponent({ rootComponent: App, isService: false }); export { provider as default };",
    "import { createBridgeComponent as bridge } from '@custom/runtime/mf'; export default bridge({ rootComponent: App });",
    "import { createBridgeComponent } from '@framework/bundled-provider'; export default createBridgeComponent({ rootComponent: App });",
    "import createBridgeComponent from './bundled-factory'; export default createBridgeComponent({ rootComponent: App });",
    'function createBridgeComponent(options) { return options; } export default createBridgeComponent({ rootComponent: App });',
    "import { createBridgeComponent as coreBridge } from '@framework/core'; function createBridgeComponent(options) { return coreBridge(options); } export default createBridgeComponent({ rootComponent: App });",
    'const createBridgeComponent = (options) => options; const make = createBridgeComponent; export default make({ rootComponent: App });',
    "import { createBridgeComponent as make } from '@framework/mf'; const bridge = make; export default bridge({ rootComponent: App });",
    "import * as framework from '@framework/mf'; export default framework['createBridgeComponent']({ rootComponent: App });",
    "import { createBridgeRscServerComponent } from '@module-federation/bridge-react/rsc-server'; const Comp: any = () => <section />; export default createBridgeRscServerComponent({ renderRscStream: Comp } as any);",
  ])(
    'identifies provider bindings without executing source: %s',
    async (code) => {
      expect(
        await read(source(`throw new Error('must not execute'); ${code}`)),
      ).toBe(true);
    },
  );
  it('preserves Service metadata through re-exports and annotates only its expose', async () => {
    source(
      "import { createBridgeComponent } from '@module-federation/bridge-react'; export default createBridgeComponent({rootComponent: App, isService: true});",
      'service.ts',
    );
    const metadata = await read(source("export { default } from './service';"));
    expect(metadata).toEqual({ isService: true });
    const stats = {
      exposes: [
        { name: 'App', path: './App' },
        { name: 'Card', path: './Card' },
      ],
    } as Stats;
    expect(
      annotateBridgeExposes(stats, new Map([['./App', metadata]])),
    ).toMatchObject({
      exposes: [{ render: 'bridge', isService: true }, { name: 'Card' }],
    });
  });
  it('follows static imports and re-exports', async () => {
    source(
      "import {createBridgeComponent as bridge} from '@module-federation/bridge-react'; export const provider = bridge({rootComponent: App});",
      'provider.ts',
    );
    source("export {provider as default} from './provider';", 'barrel.ts');
    expect(
      await read(
        source("import Provider from './barrel'; export default Provider;"),
      ),
    ).toBe(true);
  });
  it.each(['remote', 'external', 'ignored'])(
    'keeps %s modules opaque',
    async (kind) => {
      modules.set('checkout/Page', {
        type: 'javascript/dynamic',
        identifier: () => kind,
        originalSource: () => null,
        dependencies: [],
      } as unknown as Module);
      expect(await read(source("export {default} from 'checkout/Page';"))).toBe(
        false,
      );
    },
  );
  it('terminates cyclic re-exports', async () => {
    source("export {default} from './entry';", 'barrel.ts');
    expect(await read(source("export {default} from './barrel';"))).toBe(false);
  });
  it('follows export * barrels, enforces local shadowing/non-default rules, and terminates cyclic export *', async () => {
    source('export const ordinary = () => null;', 'ordinary.ts');
    source(
      "import {createBridgeComponent} from '@module-federation/bridge-react'; export const Service = createBridgeComponent({rootComponent: App, isService: true}); export default createBridgeComponent({rootComponent: App});",
      'sub.ts',
    );
    source("export * from './ordinary'; export * from './sub';", 'star.ts');
    expect(
      await read(source("export {Service as default} from './star';")),
    ).toEqual({ isService: true });
    // ESM export * never forwards default exports.
    expect(await read(source("export * from './sub';", 'no-default.ts'))).toBe(
      false,
    );
    // Own non-bridge export shadows export * of the same name.
    source(
      "export * from './sub'; export const Service = () => null;",
      'shadow.ts',
    );
    expect(
      await read(
        source("export {Service as default} from './shadow';", 'use-shadow.ts'),
      ),
    ).toBe(false);
    // Cyclic export * terminates cleanly.
    source("export * from './cycle-b';", 'cycle-a.ts');
    source("export * from './cycle-a';", 'cycle-b.ts');
    expect(
      await read(
        source("export {Missing as default} from './cycle-a';", 'use-cycle.ts'),
      ),
    ).toBe(false);
  });
  it('inspects the last request of array exposes in collectBridgeMetadata', async () => {
    const setup = source('export const init = true;', 'setup.js');
    const app = source(
      'const createBridgeComponent = x => x; export default createBridgeComponent({rootComponent: () => null, isService: true});',
      'app.js',
    );
    const card = source('export default () => null;', 'card.js');
    let finishCallback!: (mods: Iterable<Module>) => Promise<void>;
    const targets = new Map<string, Module>([
      ['./setup.js', setup],
      ['./app.js', app],
      ['./card.js', card],
    ]);
    const containerEntry = {
      identifier: () => 'container entry remote',
      libIdent: () => 'webpack/container/entry/remote',
      blocks: [
        {
          dependencies: [
            { type: 'container exposed', request: './setup.js' },
            { type: 'container exposed', request: './app.js' },
          ],
        },
        {
          dependencies: [
            { type: 'container exposed', request: './app.js' },
            { type: 'container exposed', request: './card.js' },
          ],
        },
      ],
    } as unknown as Module;
    const compilation = {
      compiler: { context: '/' },
      hooks: {
        finishModules: {
          tapPromise: (_name: string, fn: typeof finishCallback) => {
            finishCallback = fn;
          },
        },
      },
      moduleGraph: {
        getModule: (dep: { request: string }) =>
          targets.get(dep.request) || null,
      },
    } as unknown as Compilation;
    const metadata = collectBridgeMetadata(
      compilation,
      { hooks: {} } as unknown as NormalModuleFactory,
      {
        name: 'remote',
        exposes: {
          './ArrayService': ['./setup.js', './app.js'],
          './ArrayOrdinary': { import: ['./app.js', './card.js'] },
          './Empty': { import: [] },
        },
        manifest: { collectBridgeMetadata: true },
      },
    );
    await finishCallback([containerEntry, setup, app, card]);
    expect(metadata.get('./ArrayService')).toEqual({ isService: true });
    expect(metadata.get('./ArrayOrdinary')).toBe(false);
    expect(metadata.has('./Empty')).toBe(false);
  });
  it('reuses parser metadata without reading the module source', async () => {
    const originalSource = jest.fn(() => {
      throw new Error('must reuse parser metadata');
    });
    const module = {
      buildInfo: { federationBridgeExports: { default: { bridge: true } } },
      originalSource,
    } as unknown as Module;
    expect(await read(module)).toBe(true);
    expect(originalSource).not.toHaveBeenCalled();
  });
  it('caches built source analysis within a compilation', async () => {
    const module = source(
      'const createBridgeComponent = x => x; export default createBridgeComponent({});',
    );
    const originalSource = jest.spyOn(module, 'originalSource');
    expect(await read(module)).toBe(true);
    expect(await read(module)).toBe(true);
    expect(originalSource).toHaveBeenCalledTimes(1);
  });
  it('follows the ESM edge when a CommonJS dependency has the same request', async () => {
    const bridge = source(
      'const createBridgeComponent = x => x; export default createBridgeComponent({});',
      'bridge.js',
    );
    const card = source('export default () => null;', 'card.js');
    const dependencies = [
      { request: '@dual', category: 'commonjs', target: card },
      { request: '@dual', category: 'esm', target: bridge },
    ];
    const compilation = {
      moduleGraph: {
        getModule: (dep: (typeof dependencies)[number]) => dep.target,
      },
    } as unknown as Compilation;
    const module = {
      ...source("export {default} from '@dual';"),
      dependencies,
    } as unknown as Module;
    expect(await createBridgeMetadataReader(compilation)(module)).toBe(true);
  });
  it('preserves explicit metadata for opaque exports', () => {
    const stats = {
      exposes: [{ name: 'App', path: './App', render: 'bridge' }],
    } as Stats;
    expect(annotateBridgeExposes(stats, new Map())).toBe(stats);
    expect(stats.exposes[0].render).toBe('bridge');
  });
  it('diagnoses conflicting manifest metadata with the expose name', () => {
    const stats = {
      exposes: [{ name: 'App', path: './App', render: 'component' }],
    } as Stats;
    expect(() =>
      annotateBridgeExposes(stats, new Map([['./App', true]])),
    ).toThrow(/\.\/App: Bridge export conflicts/);
  });
  it.each([
    'export default function Card() { return <div />; }',
    'function otherFactory(x) { return x; } export default otherFactory({});',
    "import { createBridgeComponent } from '@framework/mf'; const provider = createBridgeComponent({rootComponent: App}); export default function Card() {return null;}",
    "import { createBridgeComponent } from '@framework/mf'; export const provider = createBridgeComponent({rootComponent: App});",
    "import { createBridgeComponent } from './factory'; export default createBridgeComponent;",
    "import { otherFactory } from '@module-federation/bridge-react'; export default otherFactory({rootComponent: App});",
    "import { createBridgeComponent } from '@framework/mf'; export default () => createBridgeComponent({rootComponent: App});",
    "import { createBridgeComponent } from '@framework/mf'; function createWeatherApp(options) { return createBridgeComponent(options); } export default createWeatherApp({rootComponent: App});",
    'const a = b; const b = a; export default a({});',
  ])(
    'keeps default exports not produced by the named factory unmarked: %s',
    async (code) => {
      expect(await read(source(code))).toBe(false);
    },
  );
  it.each([
    ['export default bridge(options);', /statically analyzable object/],
    ['export default bridge({...options});', /spreads/],
    [
      'export default bridge({isService: chooseService()});',
      /statically known boolean/,
    ],
    [
      'export default decorate(bridge({rootComponent: App}));',
      /wrapped Bridge/,
    ],
  ])('diagnoses unsupported declarations: %s', async (code, message) => {
    await expect(
      read(
        source(
          `import {createBridgeComponent as bridge} from '@module-federation/bridge-react'; ${code}`,
        ),
      ),
    ).rejects.toThrow(message);
  });
});
