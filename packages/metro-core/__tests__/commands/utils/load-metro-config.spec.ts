import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from '@rstest/core';
import loadMetroConfig from '../../../src/commands/utils/load-metro-config';

describe('loadMetroConfig', () => {
  const tmpDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-config-')),
  );
  fs.writeFileSync(
    path.join(tmpDir, 'metro.config.js'),
    "module.exports = { resolver: { platforms: ['ios', 'android'] } };",
  );

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const load = (platforms: Record<string, object>) =>
    loadMetroConfig({
      root: tmpDir,
      platforms,
      reactNativePath: path.join(tmpDir, 'node_modules/react-native'),
    });

  it('keeps the platforms of the Metro config when the CLI reports none', async () => {
    // an Expo app has no platform packages for React Native's CLI to report
    const config = await load({});

    expect(config.resolver.platforms).toEqual(['ios', 'android', 'native']);
  });

  it('puts the platforms that the CLI reports first', async () => {
    // the order is part of Metro's cache key, which `react-native start`
    // computes from the platforms of the CLI
    expect((await load({ android: {}, ios: {} })).resolver.platforms).toEqual([
      'android',
      'ios',
      'native',
    ]);
    expect((await load({ ios: {}, macos: {} })).resolver.platforms).toEqual([
      'ios',
      'macos',
      'android',
      'native',
    ]);
  });
});
