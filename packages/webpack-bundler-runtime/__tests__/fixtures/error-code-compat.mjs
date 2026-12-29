import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as sharedEsm from '@module-federation/error-codes';

const require = createRequire(import.meta.url);
const sharedCjs = require('@module-federation/error-codes');
const prefix =
  '@module-federation/webpack-bundler-runtime/dist/error-codes/dist/';
const code = 'RUNTIME-012';
const message =
  'The getter for the shared module is not a function. This may be caused by setting "shared.import: false" without the host providing the corresponding lib.';
const expected = `${message} #${code}\nargs: {"shareKey":"react"}\nView the docs to see how to solve: https://module-federation.io/guide/troubleshooting/runtime#runtime-012`;

for (const [extension, shared] of [
  ['js', sharedEsm],
  ['cjs', sharedCjs],
]) {
  const loaded = {};
  for (const [file, key] of [
    ['error-codes', 'RUNTIME_012'],
    ['getShortErrorMsg', 'getShortErrorMsg'],
  ]) {
    const resolved = require.resolve(`${prefix}${file}.${extension}`);
    const module =
      extension === 'js'
        ? await import(pathToFileURL(resolved).href)
        : require(resolved);
    assert.deepEqual(Object.getOwnPropertyNames(module), [key]);
    assert.equal(module[key], shared[key]);
    if (extension === 'cjs') {
      assert.deepEqual(Object.getOwnPropertySymbols(module), []);
      assert.equal(Object.getPrototypeOf(module), Object.prototype);
      assert.deepEqual(Object.getOwnPropertyDescriptor(module, key), {
        value: shared[key],
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    const map = JSON.parse(fs.readFileSync(`${resolved}.map`, 'utf8'));
    assert.equal(map.version, 3);
    assert.ok(map.mappings.length > 0);
    assert.ok(
      map.sourcesContent.some((source) =>
        source.includes("from '@module-federation/error-codes'"),
      ),
    );
    assert.ok(
      fs.existsSync(
        resolved.replace(
          /\.(js|cjs)$/,
          extension === 'js' ? '.d.ts' : '.d.cts',
        ),
      ),
    );
    loaded[key] = module[key];
  }

  assert.equal(loaded.RUNTIME_012, code);
  const format = loaded.getShortErrorMsg;
  assert.equal(format.name, 'getShortErrorMsg');
  assert.equal(format.length, 4);
  assert.equal(
    format(code, { [code]: message }, { shareKey: 'react' }),
    expected,
  );
  assert.equal(
    format(code, { [code]: message }, { shareKey: 'react' }, 'original'),
    `${expected}\nOriginal Error Message:\n original`,
  );
  assert.equal(
    format(code, {}),
    ` #${code}\nView the docs to see how to solve: https://module-federation.io/guide/troubleshooting/runtime#runtime-012`,
  );
  const sentinel = new Error('description getter');
  assert.throws(
    () =>
      format(code, {
        get [code]() {
          throw sentinel;
        },
      }),
    (error) => error === sentinel,
  );
  const circular = {};
  circular.self = circular;
  assert.throws(() => format(code, { [code]: message }, circular), TypeError);

  const consumesPath = require.resolve(
    `@module-federation/webpack-bundler-runtime/dist/consumes.${extension}`,
  );
  const { consumes } =
    extension === 'js'
      ? await import(pathToFileURL(consumesPath).href)
      : require(consumesPath);
  const installedModules = {};
  const promises = [];
  const webpackRequire = {
    o: (object, key) => Object.prototype.hasOwnProperty.call(object, key),
    m: {},
    c: {},
    federation: {
      instance: { loadShare: () => Promise.resolve(false) },
    },
  };
  consumes({
    chunkId: 'chunk',
    chunkMapping: { chunk: ['react'] },
    moduleToHandlerMapping: {
      react: {
        shareKey: 'react',
        getter: undefined,
        shareInfo: { scope: ['default'], shareConfig: {} },
      },
    },
    installedModules,
    promises,
    webpackRequire,
  });
  assert.equal(promises.length, 1);
  await promises[0];
  assert.equal(Object.hasOwn(installedModules, 'react'), false);
  assert.throws(
    () => webpackRequire.m.react({ exports: {} }),
    (error) => error instanceof Error && error.message === expected,
  );
}
