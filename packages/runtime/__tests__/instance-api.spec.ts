import { describe, expect, it } from '@rstest/core';
import { remote } from '@module-federation/runtime-core/remote';
import { web } from '@module-federation/runtime-core/platform/web';
import { createInstance, init } from '../src/compose';
import { getInstance, loadRemote, registerRemotes } from '../src/api';
import * as publicRuntime from '../src';

describe('runtime/instance', () => {
  it('uses the composed instance for runtime API calls and the public root', async () => {
    const host = init({ name: 'instance-api-host' }, { remote, platform: web });
    registerRemotes([
      { name: 'catalog', entry: 'https://example.test/remoteEntry.js' },
    ]);
    host.initRawContainer('catalog', 'https://example.test/remoteEntry.js', {
      init: () => undefined,
      get: async () => () => 'composed-api-result',
    });

    expect(getInstance()).toBe(host);
    expect(publicRuntime.getInstance()).toBe(host);
    expect(await loadRemote('catalog/Button')).toBe('composed-api-result');
    expect(await publicRuntime.loadRemote('catalog/Button')).toBe(
      'composed-api-result',
    );
  });

  it('finds another registered instance without changing the default', () => {
    const host = init({ name: 'instance-api-default' }, {});
    const other = createInstance({ name: 'instance-api-other' }, {});

    expect(getInstance((instance) => instance.name === other.name)).toBe(other);
    expect(getInstance((instance) => instance.name === 'missing')).toBeNull();
    expect(getInstance()).toBe(host);
  });
});
