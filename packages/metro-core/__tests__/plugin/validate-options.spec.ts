import { afterEach, describe, expect, it, rs } from '@rstest/core';
import { validateOptions } from '../../src/plugin/validate-options';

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

  it('accepts boolean shared.strictVersion without warning', () => {
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    validateOptions({
      ...getValidConfig(),
      shared: {
        react: {
          ...getValidConfig().shared.react,
          strictVersion: true,
        },
        'react-native': {
          ...getValidConfig().shared['react-native'],
          strictVersion: false,
        },
      },
    } as any);

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('accepts undefined shared.strictVersion without warning', () => {
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    validateOptions({
      ...getValidConfig(),
      shared: {
        ...getValidConfig().shared,
        react: {
          ...getValidConfig().shared.react,
          strictVersion: undefined,
        },
      },
    } as any);

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('throws for non-boolean shared.strictVersion values', () => {
    expect(() =>
      validateOptions({
        ...getValidConfig(),
        shared: {
          ...getValidConfig().shared,
          react: {
            ...getValidConfig().shared.react,
            strictVersion: 'true',
          },
        },
      } as any),
    ).toThrow("Unsupported shared.strictVersion value for 'react'");
  });
});
