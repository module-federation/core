import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveRuntimeFamily } from '@module-federation/managers';
import { resolveRspackRuntimeImplementation } from '../src/ModuleFederationPlugin';

const { members } = resolveRuntimeFamily(resolveRspackRuntimeImplementation());
const bundlerRoot = members['@module-federation/webpack-bundler-runtime']!.root;
const remotesAdapter = path.join(bundlerRoot, 'dist/adapters/remotes.js');
const harness = path.join(__dirname, 'composed-fixture/harness.mjs');

async function compile(
  options: {
    alias?: Record<string, string | false>;
    separateBinding?: boolean;
    externalsPattern?: string;
  } = {},
) {
  const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-bootstrap-graph-'));
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [
      harness,
      JSON.stringify({
        outRoot,
        builds: [
          {
            out: 'host',
            target: 'node',
            ...options,
            mf: {
              name: 'bootstrap_graph',
              experiments: { composedRuntime: true },
              remotes: {
                remoteApp: 'remoteApp@http://localhost/remoteEntry.js',
              },
            },
          },
        ],
      }),
    ]);
    const result = stdout
      .split('\n')
      .find((line) => line.startsWith('RESULT '));
    const [build] = JSON.parse(result!.slice('RESULT '.length)) as {
      errors: string[];
    }[];
    return build.errors;
  } finally {
    fs.rmSync(outRoot, { recursive: true, force: true });
  }
}

describe('composed bootstrap graph', () => {
  it('builds a bootstrap with the selected imports', async () => {
    expect(await compile()).toEqual([]);
  });

  it('accepts resolved imports from a separate Rspack binding', async () => {
    expect(await compile({ separateBinding: true })).toEqual([]);
  });

  it('detects runtime externals from a separate Rspack binding', async () => {
    const errors = await compile({
      separateBinding: true,
      externalsPattern: '^@module-federation/runtime-core/kernel$',
    });
    expect(errors).toEqual([
      expect.stringContaining(
        '"@module-federation/runtime-core/kernel" is external',
      ),
    ]);
  });

  it('rejects an ignored adapter import', async () => {
    const errors = await compile({ alias: { [remotesAdapter]: false } });
    expect(errors).toContainEqual(
      expect.stringContaining(
        'bootstrap import "@module-federation/webpack-bundler-runtime/adapters/remotes" did not resolve',
      ),
    );
  });

  it('rejects an adapter replaced by a file in the same runtime package', async () => {
    const errors = await compile({
      alias: { [remotesAdapter]: path.join(bundlerRoot, 'dist/remotes.js') },
    });
    expect(errors).toContainEqual(
      expect.stringContaining(
        'bootstrap import "@module-federation/webpack-bundler-runtime/adapters/remotes" did not resolve',
      ),
    );
  });
});
