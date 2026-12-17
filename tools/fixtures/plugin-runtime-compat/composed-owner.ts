import type { WebpackRequire } from '@module-federation/webpack-bundler-runtime';
import { createFederation } from '@module-federation/webpack-bundler-runtime/compose';
import { remote } from '@module-federation/runtime-core/remote';
import { web } from '@module-federation/runtime-core/platform/web';
import { getRemoteEntry } from '@module-federation/runtime-core/kernel';

export function legacyConstructor(require: WebpackRequire) {
  return require.federation.runtime?.ModuleFederation;
}

const federation = createFederation({
  buildId: 'typed-host:1.0.0',
  capabilities: { remote, platform: web },
  adapters: [],
});
const webpackRequire = Object.assign((id: string | number) => id, {
  I: () => true,
  p: '',
  o: Object.hasOwn,
  R: [],
  m: {},
  c: {},
  federation,
});
federation.initOptions = { name: 'typed-host', remotes: [] };
const origin = federation.bundlerRuntime.init({ webpackRequire });
if (origin !== federation.runtime.getInstance()) {
  throw new Error('Composed initialization returned a different instance');
}

getRemoteEntry({
  origin,
  remoteInfo: {
    name: 'typed-remote',
    type: 'module',
    entry: 'data:text/javascript,export default 97',
    entryGlobalName: 'typed_remote',
    shareScope: 'default',
  },
}).then((entry) => {
  if (!entry || Reflect.get(entry, 'default') !== 97) {
    throw new Error('Composed host failed to evaluate the remote entry');
  }
});
