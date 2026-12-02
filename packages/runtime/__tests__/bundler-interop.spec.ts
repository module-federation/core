import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from '@rstest/core';

describe('runtime bundler interoperability entry', () => {
  it('preserves the full named API and default namespace with one instance', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/bundler-interop.mjs')],
      { timeout: 10_000 },
    );
    const result = JSON.parse(stdout);
    expect(result).toMatchObject({ sameNamespace: true, sameInstance: true });
    expect(result.exports).toEqual(
      expect.arrayContaining([
        'createInstance',
        'getInstance',
        'init',
        'loadRemote',
        'loadShare',
        'loadShareSync',
        'ModuleFederation',
        'preloadRemote',
        'registerGlobalPlugins',
        'registerPlugins',
        'registerRemotes',
        'registerShared',
      ]),
    );
  });

  it('publishes declarations for the full named API and default namespace', () => {
    const program = ts.createProgram(
      [path.join(__dirname, 'fixtures/bundler-interop-types.mts')],
      {
        noEmit: true,
        strict: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        types: [],
      },
    );
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
        ),
    ).toEqual([]);
  });
});
