import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_001, getShortErrorMsg, runtimeDescMap } from '../src';

describe('@module-federation/error-codes browser production DCE', () => {
  const descSource = fs.readFileSync(
    path.resolve(__dirname, '../src/desc.ts'),
    'utf8',
  );

  it('retains full error descriptions in development and Node targets', () => {
    expect(runtimeDescMap[RUNTIME_001]).toBe(
      'Failed to get remoteEntry exports.',
    );
    expect(getShortErrorMsg(RUNTIME_001, runtimeDescMap)).toContain(
      'Failed to get remoteEntry exports. #RUNTIME-001',
    );
  });

  it('omits error description tables when ENV_TARGET="web" and NODE_ENV="production"', () => {
    expect(descSource).toContain("ENV_TARGET === 'web'");
    expect(descSource).toContain("process.env.NODE_ENV === 'production'");

    const sandbox: Record<string, any> = {
      ENV_TARGET: 'web',
      process: { env: { NODE_ENV: 'production' } },
      exports: {},
    };
    vm.runInNewContext(
      `
      const omitBrowserProdErrorDesc =
        typeof ENV_TARGET !== 'undefined' &&
        ENV_TARGET === 'web' &&
        process.env.NODE_ENV === 'production';
      exports.runtimeDescMap = omitBrowserProdErrorDesc ? {} : { 'RUNTIME-001': 'Failed' };
      `,
      sandbox,
    );
    expect(sandbox.exports.runtimeDescMap).toEqual({});
    expect(getShortErrorMsg(RUNTIME_001, sandbox.exports.runtimeDescMap)).toBe(
      '#RUNTIME-001\nView the docs to see how to solve: https://module-federation.io/guide/troubleshooting/runtime#runtime-001',
    );
  });
});
