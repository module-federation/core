import path from 'node:path';
import { describe, expect, it } from '@rstest/core';
import {
  getInitHostModule,
  getRemoteEntryModule,
} from '../../src/plugin/generators';
import type { ModuleFederationConfigNormalized } from '../../src/types';

function createConfig(): ModuleFederationConfigNormalized {
  return {
    name: 'host',
    filename: 'host.bundle',
    remotes: {
      mini: 'mini@app://mini.bundle?token=a"b&path=C:\\tmp',
    },
    exposes: {},
    shared: {},
    shareStrategy: 'loaded-first',
    plugins: [],
    dts: false,
  };
}

describe('module generators', () => {
  it('serializes remotes as escaped JavaScript string literals', () => {
    const module = getInitHostModule(createConfig());

    expect(module).toContain('alias: "mini"');
    expect(module).toContain(
      'entry: "app://mini.bundle?token=a\\"b&path=C:\\\\tmp"',
    );
    expect(module).toContain('entryGlobalName: "mini"');
  });

  it('uses the same remote serialization in remote entries', () => {
    const module = getRemoteEntryModule(createConfig(), {
      tmpDir: path.join('node_modules', '.mf-metro'),
      projectDir: process.cwd(),
    });

    expect(module).toContain('alias: "mini"');
    expect(module).toContain(
      'entry: "app://mini.bundle?token=a\\"b&path=C:\\\\tmp"',
    );
    expect(module).toContain('entryGlobalName: "mini"');
  });

  it('emits strictVersion in shareConfig when configured on shared modules', () => {
    const config: ModuleFederationConfigNormalized = {
      ...createConfig(),
      shared: {
        react: {
          singleton: true,
          eager: true,
          version: '19.1.0',
          requiredVersion: '19.1.0',
          strictVersion: true,
        },
        'react-native': {
          singleton: true,
          eager: false,
          version: '0.80.0',
          requiredVersion: '0.80.0',
          strictVersion: false,
        },
        lodash: {
          singleton: false,
          eager: false,
          version: '4.17.21',
          requiredVersion: '^4.17.0',
        },
      },
    };

    const hostModule = getInitHostModule(config);
    const remoteModule = getRemoteEntryModule(config, {
      tmpDir: path.join('node_modules', '.mf-metro'),
      projectDir: process.cwd(),
    });

    for (const module of [hostModule, remoteModule]) {
      expect(module).toContain(
        '"react":{"version":"19.1.0","scope":"default","shareConfig":{"singleton":true,"eager":true,"requiredVersion":"19.1.0","strictVersion":true}',
      );
      expect(module).toContain(
        '"react-native":{"version":"0.80.0","scope":"default","shareConfig":{"singleton":true,"eager":false,"requiredVersion":"0.80.0","strictVersion":false}',
      );
      expect(module).toContain(
        '"lodash":{"version":"4.17.21","scope":"default","shareConfig":{"singleton":false,"eager":false,"requiredVersion":"^4.17.0"}',
      );
    }
  });
});
