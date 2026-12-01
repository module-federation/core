import { describe, expect, it } from '@rstest/core';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as url from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

// Exercise the real harness's definition phase without invoking webpack or
// running beforeAll. Rstest fixes each test's timeout during this phase.
async function registerCases(projectTimeout: number) {
  const filename = path.resolve(__dirname, '../ConfigTestCases.rstest.ts');
  const directory = path.dirname(filename);
  const casesPath = path.join(directory, 'configCases');
  const registered: Array<{ name: string; timeout: number }> = [];
  const overrides: Record<string, { timeout: number }> = {
    'case-override': { timeout: 12345 },
    'no-timeout': { timeout: 0 },
  };
  let activeTimeout = projectTimeout;
  const noop = () => {};
  const runner = {
    describe: (_name: string, define: () => void) => define(),
    it: (name: string, _run: () => unknown, timeout?: number) => {
      registered.push({ name, timeout: timeout ?? activeTimeout });
    },
    beforeAll: noop,
    afterAll: noop,
    beforeEach: noop,
    afterEach: noop,
    expect,
    rs: {
      setConfig: ({ testTimeout }: { testTimeout: number }) => {
        activeTimeout = testTimeout;
      },
    },
  };
  const fileSystem = {
    readdirSync: (target: string) => {
      if (target === casesPath) return ['timeouts'];
      if (target === path.join(casesPath, 'timeouts')) {
        return ['project-default', ...Object.keys(overrides)];
      }
      throw new Error(`Unexpected directory read: ${target}`);
    },
    existsSync: () => false,
  };
  const requireForHarness = (request: string) => {
    if (request === '@module-federation/sdk/normalize-webpack-path') {
      return { normalizeWebpackPath: (value: string) => value };
    }
    if (request === 'webpack/lib/util/identifier') {
      return { parseResource: (value: string) => ({ path: value }) };
    }
    if (path.basename(request) === 'test.config.js') {
      const name = path.basename(path.dirname(request));
      if (name in overrides) return overrides[name];
      throw new Error('This case has no test.config.js');
    }
    return noop;
  };
  const context = vm.createContext({
    __filename: filename,
    __dirname: directory,
    require: requireForHarness,
    console,
  });
  const imports: Record<string, Record<string, unknown>> = {
    '@rstest/core': runner,
    path: { default: path },
    'graceful-fs': { default: fileSystem },
    vm: { default: vm },
    url: {
      URL: url.URL,
      pathToFileURL: url.pathToFileURL,
      fileURLToPath: url.fileURLToPath,
    },
    module: { createRequire: () => requireForHarness },
    rimraf: { rimrafSync: noop },
  };
  const harness = new vm.SourceTextModule(
    stripTypeScriptTypes(fs.readFileSync(filename, 'utf8'), {
      mode: 'strip',
    }),
    { context, identifier: filename },
  );
  await harness.link((specifier) => {
    const exports = imports[specifier];
    if (!exports) throw new Error(`Unexpected harness import: ${specifier}`);
    return new vm.SyntheticModule(
      Object.keys(exports),
      function () {
        for (const [name, value] of Object.entries(exports)) {
          this.setExport(name, value);
        }
      },
      { context },
    );
  });
  await harness.evaluate();
  const { describeCases } = harness.namespace as unknown as {
    describeCases: (config: { name: string }) => void;
  };
  describeCases({ name: 'timeout-registration' });
  return registered;
}

describe('config-case timeout registration', () => {
  it.each([60000, 75000])(
    'inherits the project timeout (%i ms) and honors case overrides before setup',
    async (projectTimeout) => {
      expect(await registerCases(projectTimeout)).toEqual([
        { name: 'case-override should compile', timeout: 12345 },
        { name: 'no-timeout should compile', timeout: 0 },
        { name: 'project-default should compile', timeout: projectTimeout },
      ]);
    },
  );
});
