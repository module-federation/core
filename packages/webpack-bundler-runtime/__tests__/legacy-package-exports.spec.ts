import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

test.each(['module', 'commonjs'])(
  'published %s exports preserve the full namespace and shared instance',
  (format) => {
    const load =
      format === 'module'
        ? `import federation, { runtime } from '@module-federation/webpack-bundler-runtime';
           import * as api from '@module-federation/runtime/instance';`
        : `const { default: federation, runtime } = require('@module-federation/webpack-bundler-runtime');
           const api = require('@module-federation/runtime/instance');`;
    const result = execFileSync(
      process.execPath,
      [
        `--input-type=${format}`,
        '-e',
        `${load}
         const shared = { value: 'legacy-package-consumer' };
         const instance = federation.runtime.init({
           name: 'legacy-package-${format}',
           remotes: [],
           shared: {
             'legacy-shared': {
               version: '1.0.0',
               lib: () => shared,
               shareConfig: { singleton: true, requiredVersion: '^1.0.0' },
             },
           },
         });
         if (runtime !== federation.runtime) throw new Error('Different namespace exports');
         if (runtime.getInstance() !== instance || api.getInstance() !== instance) {
           throw new Error('Different runtime instances');
         }
         if (runtime.loadShareSync('legacy-shared')() !== shared ||
             api.loadShareSync('legacy-shared')() !== shared) {
           throw new Error('Different shared module state');
         }
         if (typeof runtime.loadScriptNode !== 'function' ||
             typeof runtime.loadRemote !== 'function') {
           throw new Error('Missing legacy namespace exports');
         }
         process.stdout.write('legacy-runtime-compatible');`,
      ],
      { cwd: join(__dirname, '..'), encoding: 'utf8' },
    );
    expect(result).toBe('legacy-runtime-compatible');
  },
);
