import * as runtime from '@module-federation/runtime';
import type { Adapter, Federation, WebpackRequire } from './types';
import { attachShareScopeMap } from './attachShareScopeMap';
import { remotes } from './adapters/remotes';
import { consumes } from './adapters/consumes';
import { shareScope } from './adapters/share-scope';
import { container } from './adapters/container';

export * from './types';

const adapters: Adapter[] = [remotes, consumes, shareScope, container];

const bundlerRuntime = Object.assign(
  {
    S: {},
    init({ webpackRequire }: { webpackRequire: WebpackRequire }) {
      const { initOptions } = webpackRequire.federation;
      if (!initOptions) {
        throw new Error('initOptions is required!');
      }
      for (const adapter of adapters) {
        adapter.beforeInit?.(webpackRequire, initOptions);
      }
      return runtime.init(initOptions);
    },
  },
  ...adapters.map((adapter) => adapter.bundlerRuntime),
) as NonNullable<Federation['bundlerRuntime']>;

const federation: Federation = {
  instance: undefined,
  initOptions: undefined,
  bundlerRuntime,
  attachShareScopeMap,
  bundlerRuntimeOptions: {},
  // Keep the full namespace for existing bundlers and runtime integrations.
  // Composed bootstraps use the separate /compose entry.
  runtime,
};

// Keep CJS interop stable for consumers that iterate required keys directly.
export { runtime, attachShareScopeMap };
export const instance: Federation['instance'] = federation.instance;
export const initOptions: Federation['initOptions'] = federation.initOptions;
export { bundlerRuntime };
export const bundlerRuntimeOptions: Federation['bundlerRuntimeOptions'] =
  federation.bundlerRuntimeOptions;

export default federation;
