import { init } from '@module-federation/runtime/compose';
import {
  getInstance,
  loadRemote,
  registerRemotes,
} from '@module-federation/runtime/instance';
import { remote } from '@module-federation/runtime-core/remote';
import { web } from '@module-federation/runtime-core/platform/web';

export const runtime = init(
  { name: 'instance-api-boundary' },
  { remote, platform: web },
);
registerRemotes([
  { name: 'catalog', entry: 'https://example.test/remoteEntry.js' },
]);
runtime.initRawContainer('catalog', 'https://example.test/remoteEntry.js', {
  init() {},
  get: async () => () => 'composed-api-result',
});

export const sameInstance = getInstance() === runtime;
export const result = loadRemote('catalog/Button');
