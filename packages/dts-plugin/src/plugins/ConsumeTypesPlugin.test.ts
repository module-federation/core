import { afterEach, expect, it, rs } from '@rstest/core';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import type { moduleFederationPlugin } from '@module-federation/sdk';
import type webpack from 'webpack';
import { ConsumeTypesPlugin, consumeTypesAPI } from './ConsumeTypesPlugin';

const createCompiler: typeof webpack = require(normalizeWebpackPath('webpack'));

const { consumeTypes } = rs.hoisted(() => ({ consumeTypes: rs.fn() }));
rs.mock('../core/index', () => ({ consumeTypes, validateOptions: rs.fn() }));

function deferred() {
  let release: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release() };
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => {
  rs.unstubAllEnvs();
  rs.clearAllMocks();
});

it('consumeTypesAPI resolves only after remote types are consumed', async () => {
  const download = deferred();
  consumeTypes.mockReturnValueOnce(download.promise);
  const callback = rs.fn();
  const completion = consumeTypesAPI(
    { host: { moduleFederationConfig: {} } },
    callback,
  );

  try {
    expect(
      await Promise.race([
        completion.then(() => 'completed'),
        nextTurn().then(() => 'pending'),
      ]),
    ).toBe('pending');
    expect(callback).not.toHaveBeenCalled();
  } finally {
    download.release();
    await completion;
  }

  expect(callback).toHaveBeenCalledTimes(1);
});

const waitCases: {
  name: string;
  options: moduleFederationPlugin.PluginDtsOptions;
  waits: boolean;
}[] = [
  {
    name: 'consume-only dev host',
    options: {
      generateTypes: false,
      consumeTypes: { typesOnBuild: false, abortOnError: false },
    },
    waits: false,
  },
  {
    name: 'consume-only dev host with default consume options',
    options: { generateTypes: false },
    waits: false,
  },
  {
    name: 'default declaration generation',
    options: {},
    waits: true,
  },
  {
    name: 'explicit declaration generation',
    options: { generateTypes: {} },
    waits: true,
  },
  {
    name: 'typesOnBuild without declaration generation',
    options: { generateTypes: false, consumeTypes: { typesOnBuild: true } },
    waits: true,
  },
  {
    name: 'abortOnError without declaration generation',
    options: { generateTypes: false, consumeTypes: { abortOnError: true } },
    waits: true,
  },
];

it.each(waitCases)(
  '$name respects download completion during asset processing',
  async ({ options, waits }) => {
    rs.stubEnv('NODE_ENV', 'development');
    const download = deferred();
    const consumed = deferred();
    consumeTypes.mockReturnValueOnce(download.promise);
    const compiler = createCompiler({ mode: 'development', entry: {} });
    new ConsumeTypesPlugin({ name: 'host' }, options, consumed.release).apply(
      compiler,
    );
    const compilation = compiler.newCompilation(
      compiler.newCompilationParams(),
    );
    const assets = compilation.hooks.processAssets.promise({});

    try {
      expect(
        await Promise.race([
          assets.then(() => 'completed'),
          nextTurn().then(() => 'pending'),
        ]),
      ).toBe(waits ? 'pending' : 'completed');
    } finally {
      download.release();
      await Promise.all([assets, consumed.promise]);
      await new Promise<void>((resolve, reject) => {
        compiler.close((error) => (error ? reject(error) : resolve()));
      });
    }
  },
);
