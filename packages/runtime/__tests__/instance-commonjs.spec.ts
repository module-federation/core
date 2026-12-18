import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from '@rstest/core';

describe('runtime CommonJS package exports', () => {
  it('shares composed state through native require and validates repeated init', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/instance-commonjs.cjs')],
      { timeout: 10_000 },
    );
    expect(JSON.parse(stdout)).toEqual({
      results: ['commonjs-api-result', 'commonjs-api-result'],
      sameInstance: true,
    });
  }, 15_000);
});
