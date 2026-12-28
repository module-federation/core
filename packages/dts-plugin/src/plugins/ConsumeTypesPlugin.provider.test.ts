import { expect, it, rs } from '@rstest/core';
import type { Compiler } from 'webpack';
import { ConsumeTypesPlugin } from './ConsumeTypesPlugin';

it('signals dependent DTS hooks when the remote type URL provider rejects', async () => {
  const error = new Error('remote type URLs unavailable');
  const onTypesResolved = rs.fn();
  let processAssets!: () => Promise<void>;
  const compilation = {
    constructor: { PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER: 10000 },
    hooks: {
      processAssets: {
        tapPromise(_options: unknown, callback: () => Promise<void>) {
          processAssets = callback;
        },
      },
    },
  };
  const compiler = {
    context: '/project',
    hooks: {
      thisCompilation: {
        tap(_name: string, callback: (compilation: unknown) => void) {
          callback(compilation);
        },
      },
    },
  };
  const plugin = new ConsumeTypesPlugin(
    { name: 'host' },
    {
      consumeTypes: {
        typesOnBuild: true,
        remoteTypeUrls: async () => {
          throw error;
        },
      },
    },
    onTypesResolved,
  );

  plugin.apply(compiler as unknown as Compiler);
  await expect(processAssets()).rejects.toThrow(error);
  expect(onTypesResolved).toHaveBeenCalledExactlyOnceWith(undefined);
});
