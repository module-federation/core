import { describe, expect, it } from '@rstest/core';
import type { moduleFederationPlugin } from '@module-federation/sdk';
import { withReactSharedDefaults } from './reactShared';

type Shared = moduleFederationPlugin.Shared;

describe('Modern.js React shared defaults', () => {
  it('inherits React sharing policies without reusing the root share identity', () => {
    const react = {
      singleton: true,
      requiredVersion: '^18.3.0',
      shareScope: ['react-scope', 'default'],
      eager: true,
      strictVersion: true,
      version: '18.3.1',
      import: 'react',
      request: 'react',
      shareKey: 'custom-react',
    };
    const shared = Object.freeze({ react });

    const result = withReactSharedDefaults(shared);
    const runtime = {
      singleton: true,
      requiredVersion: '^18.3.0',
      shareScope: ['react-scope', 'default'],
      eager: true,
      strictVersion: true,
      version: '18.3.1',
    };

    expect(result).toEqual({
      react,
      'react/jsx-runtime': runtime,
      'react/jsx-dev-runtime': runtime,
    });
    expect(shared).toEqual({ react });
  });

  const shorthandCases: Shared[] = [
    ['react', 'react-dom'],
    [{ react: {} }, 'react-dom'],
    { react: 'react', 'react-dom': 'react-dom' },
  ];
  it.each(shorthandCases.map((shared) => ({ shared })))(
    'supports shared shorthand and mixed arrays: %j',
    ({ shared }) => {
      const result = withReactSharedDefaults(shared);
      const defaults = {
        'react/jsx-runtime': {},
        'react/jsx-dev-runtime': {},
      };
      expect(result).toEqual(
        Array.isArray(shared)
          ? [...shared, defaults]
          : { ...shared, ...defaults },
      );
    },
  );

  it('preserves a version shorthand for both runtimes', () => {
    expect(withReactSharedDefaults({ react: '^19.0.0' })).toEqual({
      react: '^19.0.0',
      'react/jsx-runtime': { requiredVersion: '^19.0.0' },
      'react/jsx-dev-runtime': { requiredVersion: '^19.0.0' },
    });
  });

  it.each([false, true])('preserves an explicit singleton: %s', (singleton) => {
    expect(withReactSharedDefaults({ react: { singleton } })).toEqual({
      react: { singleton },
      'react/jsx-runtime': { singleton },
      'react/jsx-dev-runtime': { singleton },
    });
  });

  const consumeOnlyCases: Shared[] = [
    { react: { singleton: true, import: false } },
    [{ react: { singleton: true, import: false } }],
    {
      react: { singleton: true, import: false },
      'react/jsx-runtime': { singleton: true, import: false },
    },
    [
      'react-dom',
      {
        react: { singleton: true, import: false },
        'react/jsx-dev-runtime': '^18.3.0',
      },
    ],
  ];
  it.each(consumeOnlyCases.map((shared) => ({ shared })))(
    'does not add implicit JSX requirements for consume-only React: %j',
    ({ shared }) => {
      expect(withReactSharedDefaults(shared)).toBe(shared);
    },
  );

  it.each([
    { react: 'react-alias' },
    { react: { import: 'react-alias' } },
    { react: { import: '/app/node_modules/react/index.js' } },
  ])(
    'does not infer JSX imports from an arbitrary React replacement: %j',
    (shared) => {
      expect(withReactSharedDefaults(shared)).toBe(shared);
    },
  );

  const explicitCases: Shared[] = [
    {
      react: { singleton: true },
      'react/jsx-runtime': { singleton: false, import: false },
    },
    ['react', { 'react/jsx-runtime': { singleton: false, import: false } }],
    ['react', 'react/jsx-runtime'],
  ];
  it.each(explicitCases.map((shared) => ({ shared })))(
    'preserves an explicit JSX runtime entry: %j',
    ({ shared }) => {
      const result = withReactSharedDefaults(shared);
      const defaults = {
        'react/jsx-dev-runtime': Array.isArray(shared)
          ? {}
          : { singleton: true },
      };
      expect(result).toEqual(
        Array.isArray(shared)
          ? [...shared, defaults]
          : { ...shared, ...defaults },
      );
    },
  );

  it('preserves an explicit development runtime independently', () => {
    const shared = {
      react: { singleton: true },
      'react/jsx-dev-runtime': '^19.0.0',
    };
    expect(withReactSharedDefaults(shared)).toEqual({
      ...shared,
      'react/jsx-runtime': { singleton: true },
    });
  });

  const unchangedCases: (Shared | undefined)[] = [
    undefined,
    {},
    [],
    ['react-dom'],
    { 'react-dom': { singleton: true } },
    { react: { singleton: true }, 'react/': { singleton: false } },
    ['react', 'react/'],
    ['react', { 'react/': { singleton: false } }],
    ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  ];
  it.each(unchangedCases.map((shared) => ({ shared })))(
    'leaves unneeded defaults alone: %j',
    ({ shared }) => {
      expect(withReactSharedDefaults(shared)).toBe(shared);
    },
  );

  it('does not mutate array entries or add defaults on a second pass', () => {
    const shared = Object.freeze([
      Object.freeze({ react: Object.freeze({ singleton: true }) }),
    ]);
    // Keep the public mutable-array type; the freeze checks runtime ownership.
    const input: Shared = [...shared];
    Object.freeze(input);
    const result = withReactSharedDefaults(input);

    expect(input).toEqual([{ react: { singleton: true } }]);
    expect(withReactSharedDefaults(result)).toBe(result);
  });
});
