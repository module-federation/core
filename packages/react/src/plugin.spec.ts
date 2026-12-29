import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import bridgePlugin, { federationRuntime } from './plugin';
import browserServicePlugin from './service-plugin';
import nodeServicePlugin from './service-plugin.node';

describe('plugin & service/plugin subpath entries', () => {
  afterEach(() => {
    federationRuntime.instance = null;
  });

  it('registers the active ModuleFederation instance via ./plugin beforeInit', () => {
    const plugin = bridgePlugin();
    expect(plugin.name).toBe('bridge-react-plugin');
    const fakeInstance = { name: 'host_app' } as unknown as ModuleFederation;
    const args = { origin: fakeInstance, userOptions: { name: 'host_app' } };
    const result = plugin.beforeInit?.(args as any);
    expect(result).toBe(args);
    expect(federationRuntime.instance).toBe(fakeInstance);
  });

  it('exposes browser and node/edge runtime plugins via ./service/plugin entries', () => {
    const browserPlugin = browserServicePlugin();
    const serverPlugin = nodeServicePlugin(() => ({}));
    expect(typeof browserPlugin.name).toBe('string');
    expect(typeof serverPlugin.name).toBe('string');
  });
});
