import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from '@rstest/core';

describe('runtime/instance module boundary', () => {
  it('loads a remote without importing the full runtime, sharing, or Node loader', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/instance-boundary.cjs')],
      { timeout: 25_000 },
    );
    const result = JSON.parse(stdout) as {
      modules: string[];
      runtimeName: string;
      sameInstance: boolean;
      result: string;
    };
    expect(result).toMatchObject({
      runtimeName: 'instance-api-boundary',
      sameInstance: true,
      result: 'composed-api-result',
    });
    const modules = result.modules.map((resource) =>
      resource.replace(/\\/g, '/'),
    );
    expect(
      modules.filter((resource) =>
        /(?:runtime(?:-core)?\/dist\/index\.|runtime-core\/dist\/(?:shared\/index\.|utils\/(?:share\.|semver\/)|platform\/node\.)|sdk\/dist\/node\.)/.test(
          resource,
        ),
      ),
    ).toEqual([]);
  }, 30_000);
});
