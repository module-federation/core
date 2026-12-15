import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  downloadPublishedBaseline,
  installPackedConsumer,
  readPackedPackages,
  runChecked,
} from './packed-runtime-compat-utils.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const publishedRuntimeControl = process.argv.includes(
  '--published-runtime-control',
);
const positional = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const archives = resolve(
  positional[0] || join(root, 'artifacts/node20-compat'),
);
const reports = resolve(
  positional[1] ||
    join(
      root,
      publishedRuntimeControl
        ? 'artifacts/vite-runtime-control'
        : 'artifacts/vite-runtime-compat',
    ),
);
const viteFilter = process.argv
  .find((arg) => arg.startsWith('--vite='))
  ?.split('=')[1];
const pluginFilter = process.argv
  .find((arg) => arg.startsWith('--plugin='))
  ?.split('=')[1];
const withBrowserDeps = process.argv.includes('--with-browser-deps');
assert(
  !viteFilter || ['7', '8'].includes(viteFilter),
  'Expected --vite=7 or --vite=8',
);
assert(
  !pluginFilter || ['current', 'rfc'].includes(pluginFilter),
  'Expected --plugin=current or --plugin=rfc',
);

const plugins = {
  current: { version: '1.26.0', externalHostExposes: true },
  rfc: { version: '1.21.6', externalHostExposes: false },
};
const bundlers = {
  7: { vite: '7.3.8', rollup: '4.69.2' },
  8: { vite: '8.4.0', rolldown: '1.3.4' },
};
const runtimePackageNames = [
  'runtime',
  'runtime-core',
  'sdk',
  'error-codes',
].map((name) => `@module-federation/${name}`);
const scratch = mkdtempSync(join(tmpdir(), 'mf-vite-packed-'));
mkdirSync(reports, { recursive: true });
const results = [];
let browserInstalled = false;

try {
  let allPackages;
  if (publishedRuntimeControl) {
    const baseline = JSON.parse(
      readFileSync(
        join(
          root,
          'tools/fixtures/plugin-runtime-compat/published-baseline.json',
        ),
        'utf8',
      ),
    );
    assert.equal(baseline.version, '2.9.3');
    allPackages = await downloadPublishedBaseline(
      {
        version: baseline.version,
        packages: Object.fromEntries(
          runtimePackageNames.map((name) => [name, baseline.packages[name]]),
        ),
      },
      join(scratch, 'published-runtime-control'),
    );
  } else {
    allPackages = readPackedPackages(archives);
  }
  const packages = new Map(
    runtimePackageNames.map((name) => {
      assert(allPackages.has(name), `Missing packed ${name}`);
      return [name, allPackages.get(name)];
    }),
  );
  for (const [major, versions] of Object.entries(bundlers)) {
    if (viteFilter && viteFilter !== major) continue;
    for (const [plugin, profile] of Object.entries(plugins)) {
      if (pluginFilter && pluginFilter !== plugin) continue;
      const { version, externalHostExposes } = profile;
      const id = `vite${major}-${plugin}${publishedRuntimeControl ? '-published-runtime-control' : ''}`;
      const consumer = join(scratch, id);
      const report = join(reports, id);
      mkdirSync(consumer, { recursive: true });
      mkdirSync(report, { recursive: true });
      cpSync(join(root, 'tools/fixtures/vite-runtime-compat'), consumer, {
        recursive: true,
      });
      await installPackedConsumer(consumer, {
        packages,
        storeDir: join(scratch, 'store'),
        dependencies: {
          '@module-federation/vite': version,
          '@module-federation/vite-provider': `npm:@module-federation/vite@${plugins.current.version}`,
          ...versions,
          playwright: '1.65.1',
          'mf-compat-shared': 'file:./shared',
        },
        overrides: versions,
      });
      if (!browserInstalled) {
        await runChecked(
          'pnpm',
          [
            'exec',
            'playwright',
            'install',
            ...(withBrowserDeps ? ['--with-deps'] : []),
            'chromium',
          ],
          { cwd: consumer },
        );
        browserInstalled = true;
      }
      const provenance = {
        id,
        publishedRuntimeControl,
        plugin: version,
        providerPlugin: plugins.current.version,
        ...versions,
        node: process.versions.node,
        packages: Object.fromEntries(
          [...packages].map(([name, item]) => [
            name,
            { version: item.manifest.version, integrity: item.integrity },
          ]),
        ),
      };
      writeFileSync(
        join(report, 'provenance.json'),
        `${JSON.stringify(provenance, null, 2)}\n`,
      );
      // A separate process prevents Vite/plugin module caches crossing cells.
      await runChecked(
        process.execPath,
        [
          'run.mjs',
          report,
          ...(externalHostExposes ? ['--expose-host'] : []),
          ...(publishedRuntimeControl ? ['--published-runtime-control'] : []),
        ],
        {
          cwd: consumer,
          timeout: 20 * 60 * 1000,
          env: { ...process.env, MFE_VITE_NO_TEST_ENV_CHECK: 'true' },
        },
      );
      results.push({
        ...provenance,
        ...JSON.parse(readFileSync(join(report, 'results.json'), 'utf8')),
      });
      rmSync(consumer, { recursive: true, force: true });
    }
  }
  writeFileSync(
    join(reports, 'summary.json'),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  console.log(
    `[${publishedRuntimeControl ? 'vite-runtime-control' : 'vite-runtime-compat'}] ${results.length} packed consumer cells passed`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
