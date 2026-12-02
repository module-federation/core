import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';

type Container = {
  init: (shared: Record<string, unknown>) => Promise<unknown>;
};

const source = ts.transpileModule(
  readFileSync(path.resolve('src/runtime/remote-entry.js'), 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  },
).outputText;

// The entry of a remote that declares `shared`, on a stubbed runtime and
// registry
function createContainer(shared: Record<string, unknown>) {
  const loadSharedToRegistry = rs.fn(async (_id: string) => undefined);
  const modules: Record<string, unknown> = {
    'mf:async-require': {},
    'mf:remote-module-registry': { loadSharedToRegistry },
    '@module-federation/runtime': {
      init: () => ({
        initShareScopeMap: () => undefined,
        initializeSharing: () => [],
      }),
    },
  };
  const module = { exports: {} };
  const context: Record<string, any> = {
    __NAME__: 'remote',
    __REMOTES__: [],
    __SHARED__: shared,
    __EXPOSES_MAP__: {},
    __SHARE_STRATEGY__: 'loaded-first',
    __EARLY_SHARED__: [],
    __PLUGINS__: undefined,
    plugins: [],
    __DEV__: false,
    module,
    exports: module.exports,
    require: (id: string) => modules[id],
  };
  runInNewContext(source, context);

  const container: Container = context.__FEDERATION__.__NATIVE__.remote.exports;
  const loaded = () => loadSharedToRegistry.mock.calls.map(([id]) => id);
  return { container, loaded };
}

describe('remote entry', () => {
  it('loads only the shared modules it declares from the share scope', async () => {
    const { container, loaded } = createContainer({
      react: { version: '19.0.0' },
    });

    // the scope of a host that also shares a package for its own use
    await container.init({ react: {}, 'expo-status-bar': {} });

    expect(loaded()).toEqual(['react']);
  });

  it('leaves a declared shared module that no container provides yet to its first use', async () => {
    const { container, loaded } = createContainer({
      react: { version: '19.0.0' },
      lodash: { version: '4.18.1' },
    });

    await container.init({ react: {} });

    expect(loaded()).toEqual(['react']);
  });

  it('does not treat inherited object properties as declared shared modules', async () => {
    const { container, loaded } = createContainer({
      react: { version: '19.0.0' },
    });

    await container.init({ react: {}, constructor: {}, toString: {} });

    expect(loaded()).toEqual(['react']);
  });

  it('loads a declared module even when its name matches an object property', async () => {
    const { container, loaded } = createContainer({
      constructor: { version: '1.0.0' },
    });

    await container.init({ constructor: {}, toString: {} });

    expect(loaded()).toEqual(['constructor']);
  });
});
