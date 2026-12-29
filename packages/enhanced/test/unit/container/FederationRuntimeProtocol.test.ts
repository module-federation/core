import { describe, expect, it, rs } from '@rstest/core';
import type { Compiler } from 'webpack';
import { bundlerRuntime } from '@module-federation/webpack-bundler-runtime';
import FederationRuntimePlugin from '../../../src/lib/container/runtime/FederationRuntimePlugin';

function bootstrap(
  scopes: string[] | undefined,
  support?: boolean,
  initialized = false,
) {
  const instance = {};
  const init = rs.fn(() => instance);
  // A pre-record runtime can support shared identity without understanding the
  // new compiler wire format. Do not infer the latter from the former.
  const runtime = {
    ...bundlerRuntime,
    supportsSharedIdentity: true,
    supportsDeclaredShareScopes: support,
    init,
  };
  const federation = { runtime: {}, bundlerRuntime: runtime };
  const webpackRequire = {
    federation: {
      initOptions: { name: 'protocol-host' },
      ...(scopes === undefined ? {} : { declaredShareScopes: scopes }),
      ...(initialized ? { ...federation, instance } : {}),
    },
  };
  const template = FederationRuntimePlugin.getTemplate(
    { context: '/protocol-fixture', options: { plugins: [] } } as Compiler,
    { name: 'protocol-host' },
    'bundler-runtime.js',
  );
  const code = template.replace(/^import federation from .*;\n/, '');
  return {
    instance,
    init,
    webpackRequire,
    run: () =>
      new Function('federation', '__webpack_require__', code)(
        federation,
        webpackRequire,
      ),
  };
}

describe('declared scope runtime capability', () => {
  it('is advertised by the actual bundler runtime', () => {
    expect(bundlerRuntime.supportsDeclaredShareScopes).toBe(true);
  });

  it('keeps an unlayered build compatible with the older runtime shape', () => {
    const fixture = bootstrap(undefined);
    fixture.run();
    expect(fixture.init).toHaveBeenCalledTimes(1);
    expect(fixture.webpackRequire.federation.instance).toBe(fixture.instance);
  });

  it.each([
    { scopes: [] },
    { scopes: ['default'] },
    { scopes: ['second', 'first'] },
  ])('requires explicit support for $scopes', ({ scopes }) => {
    for (const support of [undefined, false]) {
      const fixture = bootstrap(scopes, support);
      expect(fixture.run).toThrow('supportsDeclaredShareScopes');
      expect(fixture.init).not.toHaveBeenCalled();
      expect(fixture.webpackRequire.federation.instance).toBeUndefined();
    }
  });

  it.each([{ scopes: [] }, { scopes: ['second', 'first'] }])(
    'accepts a runtime that supports $scopes',
    ({ scopes }) => {
      const fixture = bootstrap(scopes, true);
      fixture.run();
      expect(fixture.init).toHaveBeenCalledTimes(1);
      expect(fixture.webpackRequire.federation.declaredShareScopes).toBe(
        scopes,
      );
    },
  );

  it('checks an already initialized runtime without initializing it again', () => {
    const fixture = bootstrap([], undefined, true);
    const original = fixture.webpackRequire.federation;
    expect(fixture.run).toThrow('supportsDeclaredShareScopes');
    expect(fixture.init).not.toHaveBeenCalled();
    expect(fixture.webpackRequire.federation).toBe(original);
    expect(fixture.webpackRequire.federation.instance).toBe(fixture.instance);
  });
});
