import { spawnSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, it } from '@rstest/core';
import { createMetroConsumer, metroVersions } from './consumer';

const require = createRequire(import.meta.url);

it.each(metroVersions)(
  'checks the published public types with Metro $version',
  ({ alias, version }) => {
    const consumer = createMetroConsumer(alias);
    try {
      expect(consumer.version).toBe(version);
      expect(consumer.require('metro-config/package.json').version).toBe(
        version,
      );
      copyFileSync(
        path.resolve('__tests__/compatibility/fixtures/public-api.ts'),
        path.join(consumer.root, 'public-api.ts'),
      );
      const tsconfig = path.join(consumer.root, 'tsconfig.json');
      writeFileSync(
        tsconfig,
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            strict: true,
            skipLibCheck: false,
            noEmit: true,
            types: ['node'],
            lib: ['ES2022', 'DOM'],
          },
          files: ['public-api.ts'],
        }),
      );

      // Each compiler exits before the next one starts, keeping the matrix's
      // declaration graphs out of the test worker's heap.
      for (const [moduleResolution, module] of [
        ['Bundler', 'ESNext'],
        ['NodeNext', 'NodeNext'],
      ]) {
        const result = spawnSync(
          process.execPath,
          [
            '--max-old-space-size=768',
            require.resolve('typescript/bin/tsc'),
            '--project',
            tsconfig,
            '--moduleResolution',
            moduleResolution,
            '--module',
            module,
            '--pretty',
            'false',
          ],
          // Strict dependency graph checks share hosted CPU with other suites.
          { cwd: consumer.root, encoding: 'utf8', timeout: 90_000 },
        );
        expect(
          result.status,
          [
            `Metro ${consumer.version} public types (${moduleResolution})`,
            result.error?.message,
            result.signal && `Compiler signal: ${result.signal}`,
            result.stdout,
            result.stderr,
          ]
            .filter(Boolean)
            .join('\n'),
        ).toBe(0);
      }
    } finally {
      consumer.cleanup();
    }
  },
  240_000,
);
