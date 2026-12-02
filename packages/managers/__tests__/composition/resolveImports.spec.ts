/**
 * @jest-environment node
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveRuntimeFamily } from '../../src/composition/family';
import { planComposition } from '../../src/composition/plan';
import { resolveImports } from '../../src/composition/resolveImports';
import { selectMode } from '../../src/composition/selectMode';
import {
  composableFamily,
  dualExports,
  packageDir,
  tempDir,
  writePackage,
} from './fixtures';

const WBR = '@module-federation/webpack-bundler-runtime';
const CORE = '@module-federation/runtime-core';
const RUNTIME = '@module-federation/runtime';

describe('resolveImports', () => {
  it('resolves every bootstrap import to the ESM file of its family member', () => {
    const root = composableFamily(tempDir());
    const plan = planComposition(
      [{ kind: 'needs', needs: ['remotes', 'consumes'] }],
      'node',
    );

    const imports = resolveImports(plan, resolveRuntimeFamily(root));

    const wbr = packageDir(root, WBR);
    const core = packageDir(root, CORE);
    expect(imports).toEqual({
      [`${WBR}/compose`]: `${wbr}/dist/compose.js`,
      [`${WBR}/adapters/remotes`]: `${wbr}/dist/adapters/remotes.js`,
      [`${WBR}/adapters/consumes`]: `${wbr}/dist/adapters/consumes.js`,
      [`${WBR}/adapters/share-scope`]: `${wbr}/dist/adapters/share-scope.js`,
      [`${CORE}/shared`]: `${core}/dist/shared.js`,
      [`${CORE}/remote`]: `${core}/dist/remote.js`,
      [`${CORE}/snapshot`]: `${core}/dist/snapshot.js`,
      [`${CORE}/platform/node`]: `${core}/dist/platform/node.js`,
      [`${RUNTIME}/bundler-interop`]: `${packageDir(root, RUNTIME)}/dist/bundler-interop.js`,
    });
  });

  it('imports nothing from runtime-core for a remote that only exposes', () => {
    const root = composableFamily(tempDir());
    const plan = planComposition(
      [
        {
          kind: 'options',
          disable: { remote: true, shared: true },
          needs: ['container'],
        },
      ],
      'web',
    );

    expect(
      Object.keys(resolveImports(plan, resolveRuntimeFamily(root))),
    ).toEqual([
      `${WBR}/compose`,
      `${WBR}/adapters/container`,
      `${WBR}/adapters/share-scope`,
      `${RUNTIME}/bundler-interop`,
    ]);
  });

  it('resolves capabilities from the runtime-core copy the family chose', () => {
    const root = composableFamily(tempDir());
    const nested = writePackage(
      packageDir(packageDir(root, '@module-federation/runtime'), CORE),
      CORE,
      dualExports([
        './kernel',
        './shared',
        './remote',
        './snapshot',
        './platform/web',
        './platform/node',
        './platform/universal',
      ]),
    );
    const plan = planComposition([], 'web');

    const imports = resolveImports(plan, resolveRuntimeFamily(root));

    expect(imports[`${CORE}/remote`]).toBe(`${nested}/dist/remote.js`);
    expect(imports[`${CORE}/platform/web`]).toBe(
      `${nested}/dist/platform/web.js`,
    );
  });

  it('reuses selected imports within a family and refreshes them for a new family', async () => {
    const root = composableFamily(tempDir());
    const family = resolveRuntimeFamily(root);
    const plan = planComposition([], 'web');
    expect(await selectMode(family, {})).toEqual({ mode: 'composed' });

    const wbr = packageDir(root, WBR);
    const manifest = path.join(wbr, 'package.json');
    const data = JSON.parse(fs.readFileSync(manifest, 'utf-8'));
    data.exports['./compose'].import = './dist/compose-updated.js';
    fs.writeFileSync(path.join(wbr, 'dist/compose-updated.js'), '');
    fs.writeFileSync(manifest, JSON.stringify(data));

    expect(resolveImports(plan, family)[`${WBR}/compose`]).toBe(
      `${wbr}/dist/compose.js`,
    );
    expect(
      resolveImports(plan, resolveRuntimeFamily(root))[`${WBR}/compose`],
    ).toBe(`${wbr}/dist/compose-updated.js`);
  });

  it('uses the selected runtime copy and import condition for the public root', () => {
    const root = composableFamily(tempDir());
    const nested = writePackage(
      packageDir(packageDir(root, WBR), RUNTIME),
      RUNTIME,
      dualExports(['./compose', './bundler-interop']),
    );
    const imports = resolveImports(
      planComposition([], 'web'),
      resolveRuntimeFamily(root),
    );

    expect(imports[`${RUNTIME}/bundler-interop`]).toBe(
      `${nested}/dist/bundler-interop.js`,
    );
    expect(
      require.resolve(`${RUNTIME}/bundler-interop`, { paths: [nested] }),
    ).toBe(`${nested}/dist/bundler-interop.cjs`);
  });

  it('propagates invalid package metadata instead of treating it as an unsupported export', async () => {
    const root = composableFamily(tempDir());
    const family = resolveRuntimeFamily(root);
    fs.writeFileSync(
      path.join(packageDir(root, WBR), 'package.json'),
      '{invalid',
    );

    await expect(selectMode(family, {})).rejects.toThrow(/JSON|package\.json/);
  });
});
