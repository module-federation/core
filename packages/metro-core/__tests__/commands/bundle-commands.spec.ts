import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from '@rstest/core';
import bundleFederatedHost from '../../src/commands/bundle-host';
import bundleFederatedRemote from '../../src/commands/bundle-remote';

describe('bundle commands in an Expo app', () => {
  const tmpDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-commands-')),
  );
  const nodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
    delete process.env.EXPO_PUBLIC_FIXTURE;
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function createExpoApp(name: string) {
    const root = path.join(tmpDir, name);
    const files = {
      'package.json': JSON.stringify({ dependencies: { expo: '*' } }),
      'node_modules/expo/package.json': '{}',
      'node_modules/@expo/cli/package.json': '{}',
      'node_modules/@expo/env/package.json': '{}',
      // `@expo/env`, reduced to one variable that names the env file it read
      'node_modules/@expo/env/index.js': `
        exports.loadProjectEnv = (projectRoot, { mode }) => {
          process.env.EXPO_PUBLIC_FIXTURE = '.env.' + mode;
        };`,
      // a Metro config that records what it could read when it was loaded
      'metro.config.js': `
        require('fs').writeFileSync(
          __dirname + '/config-env.json',
          JSON.stringify({
            fixture: process.env.EXPO_PUBLIC_FIXTURE,
            nodeEnv: process.env.NODE_ENV,
          }),
        );
        module.exports = {};`,
    };
    for (const [file, contents] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), contents);
    }
    return root;
  }

  it.each([
    ['bundle-mf-host', bundleFederatedHost],
    ['bundle-mf-remote', bundleFederatedRemote],
  ] as const)(
    "%s lets the Metro config read the app's env files",
    async (name, command) => {
      const root = createExpoApp(name);
      const noop = () => undefined;
      const cfg = {
        root,
        platforms: {},
        reactNativePath: path.join(root, 'node_modules/react-native'),
        logger: {
          success: noop,
          info: noop,
          warn: noop,
          error: noop,
          debug: noop,
          log: noop,
        },
      };

      // the config is not a Module Federation one, which ends the command
      await expect(
        command([], cfg, { dev: false, platform: 'ios' } as never),
      ).rejects.toThrow('Bundling failed');

      expect(
        JSON.parse(
          fs.readFileSync(path.join(root, 'config-env.json'), 'utf-8'),
        ),
      ).toEqual({ fixture: '.env.production', nodeEnv: 'production' });
    },
  );
});
