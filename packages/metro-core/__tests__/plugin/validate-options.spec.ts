import { afterEach, describe, expect, it, rs } from '@rstest/core';
import { validateOptions } from '../../src/plugin/validate-options';
import { ConfigError } from '../../src/utils';

function getValidConfig() {
  return {
    name: 'MetroHost',
    filename: 'mf-manifest.bundle',
    remotes: {},
    shared: {
      react: {
        singleton: true,
        eager: true,
        version: '19.1.0',
        requiredVersion: '19.1.0',
      },
      'react-native': {
        singleton: true,
        eager: true,
        version: '0.80.0',
        requiredVersion: '0.80.0',
      },
    },
  };
}

function withReactShared(sharedConfig: Record<string, unknown>) {
  const config = getValidConfig();
  return {
    ...config,
    shared: {
      ...config.shared,
      react: { ...config.shared.react, ...sharedConfig },
    },
  } as any;
}

describe('validateOptions', () => {
  afterEach(() => {
    rs.restoreAllMocks();
  });

  it('warns when unsupported options are configured', () => {
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    validateOptions({
      ...getValidConfig(),
      manifest: true,
    } as any);

    expect(warnSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.join('\n')).toContain('manifest');
    expect(warnSpy.mock.calls.join('\n')).toContain('will have no effect');
  });

  it('warns that runtime plugin params are not supported', () => {
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    validateOptions({
      ...getValidConfig(),
      runtimePlugins: [['/tmp/runtime-plugin.js', { answer: 42 }]],
    } as any);

    expect(warnSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.join('\n')).toContain('runtimePlugins[0][1]');
    expect(warnSpy.mock.calls.join('\n')).toContain('will have no effect');
  });

  it('does not warn for runtime plugin tuple without params', () => {
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    validateOptions({
      ...getValidConfig(),
      runtimePlugins: [['/tmp/runtime-plugin.js']],
    } as any);

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns when deprecated plugins is used', () => {
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    validateOptions({
      ...getValidConfig(),
      plugins: ['/tmp/runtime-plugin.js'],
    } as any);

    expect(warnSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.join('\n')).toContain('deprecated');
    expect(warnSpy.mock.calls.join('\n')).toContain('runtimePlugins');
  });

  it('throws for unsupported advanced remotes format', () => {
    expect(() =>
      validateOptions({
        ...getValidConfig(),
        remotes: {
          mini: {
            external: 'mini@http://localhost:8081/mf-manifest.json',
          },
        },
      } as any),
    ).toThrow('remotes');
  });

  it('throws for unsupported shared shorthand format', () => {
    expect(() =>
      validateOptions({
        ...getValidConfig(),
        shared: {
          react: 'react',
          'react-native': {
            singleton: true,
            eager: true,
            version: '0.80.0',
            requiredVersion: '0.80.0',
          },
        },
      } as any),
    ).toThrow('shared');
  });

  it('throws for windows-style relative shared module names', () => {
    expect(() =>
      validateOptions({
        ...getValidConfig(),
        shared: {
          ...getValidConfig().shared,
          '.\\local-shared': {
            singleton: false,
            eager: false,
            version: '1.0.0',
            requiredVersion: '1.0.0',
          },
        },
      } as any),
    ).toThrow('Relative paths are not supported');
  });

  it('throws for windows-style absolute shared module names', () => {
    expect(() =>
      validateOptions({
        ...getValidConfig(),
        shared: {
          ...getValidConfig().shared,
          'C:\\project\\shared\\module': {
            singleton: false,
            eager: false,
            version: '1.0.0',
            requiredVersion: '1.0.0',
          },
        },
      } as any),
    ).toThrow('Absolute paths are not supported');
  });

  it('throws for UNC absolute shared module names', () => {
    expect(() =>
      validateOptions({
        ...getValidConfig(),
        shared: {
          ...getValidConfig().shared,
          '\\\\server\\share\\module': {
            singleton: false,
            eager: false,
            version: '1.0.0',
            requiredVersion: '1.0.0',
          },
        },
      } as any),
    ).toThrow('Absolute paths are not supported');
  });

  it.each([true, false, undefined])(
    'accepts shared.strictVersion %s without a warning',
    (strictVersion) => {
      const warnSpy = rs
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      validateOptions(withReactShared({ strictVersion }));

      expect(warnSpy).not.toHaveBeenCalled();
    },
  );

  it('rejects a shared.strictVersion that is not a boolean', () => {
    expect(() =>
      validateOptions(withReactShared({ strictVersion: 'true' })),
    ).toThrow(ConfigError);
  });

  it.each(['^19.0.0', false, undefined])(
    'accepts shared.requiredVersion %s',
    (requiredVersion) => {
      expect(() =>
        validateOptions(withReactShared({ requiredVersion })),
      ).not.toThrow();
    },
  );

  it.each([null, 19])(
    'rejects a shared.requiredVersion %s that is neither a range nor false',
    (requiredVersion) => {
      expect(() =>
        validateOptions(withReactShared({ requiredVersion })),
      ).toThrow(ConfigError);
    },
  );
});
