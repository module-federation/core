import { beforeEach, describe, expect, it, rs } from '@rstest/core';

const calls = rs.hoisted((): string[] => []);

rs.mock('../../src/commands/utils/expo', () => ({
  loadExpoEnv: rs.fn((projectRoot: string, dev: boolean) => {
    calls.push(`loadExpoEnv ${projectRoot} ${dev}`);
  }),
}));

rs.mock('../../src/commands/utils/load-metro-config', () => ({
  default: rs.fn(async () => {
    calls.push('loadMetroConfig');
    throw new Error('stop after loading the config');
  }),
}));

rs.mock('../../src/commands/utils/get-community-plugin', () => ({
  getCommunityCliPlugin: () => ({ bundleCommand: { options: [] } }),
}));

import bundleFederatedHost from '../../src/commands/bundle-host';
import bundleFederatedRemote from '../../src/commands/bundle-remote';

describe('bundle commands', () => {
  const cfg = {
    root: '/project',
    platforms: {},
    reactNativePath: '/project/node_modules/react-native',
  };

  beforeEach(() => {
    calls.length = 0;
  });

  // the Metro config of an Expo app can read variables from its env files
  it.each([
    ['bundle-mf-host', bundleFederatedHost],
    ['bundle-mf-remote', bundleFederatedRemote],
  ] as const)(
    '%s loads the env files before the Metro config',
    async (_name, command) => {
      await expect(
        command([], cfg, { dev: false, platform: 'ios' } as never),
      ).rejects.toThrow('stop after loading the config');

      expect(calls).toEqual(['loadExpoEnv /project false', 'loadMetroConfig']);
    },
  );
});
