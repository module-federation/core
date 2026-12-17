import assert from 'node:assert/strict';
import * as runtime from '@module-federation/runtime';
import helpers from '@module-federation/runtime/helpers';
import * as core from '@module-federation/runtime/core';
import * as bundlerRuntime from '@module-federation/webpack-bundler-runtime';
import runtimeTools from '@module-federation/runtime-tools/webpack-bundler-runtime';
import { token } from 'packed-compat-shared';
import { readShared, value } from 'packed_remote/value';
import expectations from './expectations.json';

export async function run() {
  const federation = __webpack_require__.federation;
  const instance = federation.instance;
  assert(instance, 'The generated bootstrap must initialize the host');
  assert.equal(
    runtime.getInstance(),
    instance,
    'Public/generated host identity',
  );
  assert.equal(instance.name, 'packed_host');
  assert.equal(
    globalThis.__FEDERATION__.__SHARE__[instance.options.id],
    instance.shareScopeMap,
    'The host owns the share map registered under its build ID',
  );
  assert.equal(value, 42, 'Literal compiled remote export');
  assert.equal(token.value, 23, 'Literal shared export');
  assert.equal(readShared(), token, 'Host/remote singleton identity');
  assert.equal(globalThis.__PACKED_COMPAT_SHARED_EVALUATIONS__, 1);

  const apiRemote = await runtime.loadRemote('packed_remote/value');
  assert.equal(
    apiRemote.value,
    42,
    'Public remote API reaches the same remote',
  );
  assert.equal(apiRemote.readShared(), token);
  const shareFactory = await runtime.loadShare('packed-compat-shared');
  assert.equal(shareFactory().token, token, 'Public shared API identity');

  assert.equal(typeof core.ModuleFederation, 'function');
  assert.equal(typeof helpers.global.getGlobalFederationInstance, 'function');
  const keys = Object.keys(runtime)
    .filter((key) => key !== 'default')
    .sort();
  const namespaces = [bundlerRuntime.runtime, bundlerRuntime.default.runtime];
  namespaces.push(runtimeTools.runtime);
  const generated = federation.runtime;
  assert.equal(generated.getInstance(), instance, 'Generated host identity');
  const remote = await generated.loadRemote('packed_remote/value');
  assert.equal(remote.value, 42);
  assert.equal(
    remote.readShared(),
    token,
    'Generated remote singleton identity',
  );
  assert.equal(
    (await generated.loadShare('packed-compat-shared'))().token,
    token,
  );
  if (expectations.mode === 'legacy') namespaces.push(generated);
  for (const namespace of namespaces) {
    assert(namespace, 'Legacy roots must retain their runtime namespace');
    assert.deepEqual(
      Object.keys(namespace)
        .filter((key) => key !== 'default')
        .sort(),
      keys,
      'Complete legacy namespace',
    );
    assert.equal(
      namespace.getInstance(),
      instance,
      'Legacy/public host identity',
    );
    assert.equal(
      (await namespace.loadShare('packed-compat-shared'))().token,
      token,
    );
  }
  if (expectations.snapshot !== undefined) {
    assert.equal(
      Boolean(instance.capabilities.snapshot),
      expectations.snapshot,
    );
  }

  token.state = 'consumed';
  runtime.registerRemotes(
    [{ name: 'packed_remote', entry: expectations.replacementEntry }],
    { force: true },
  );
  const replacement = await runtime.loadRemote('packed_remote/value');
  assert.equal(
    replacement.value,
    43,
    'Host must execute the replacement deployment',
  );
  assert.equal(
    replacement.readShared(),
    token,
    'Replacement reuses the consumed singleton',
  );
  assert.equal(replacement.readShared().state, 'consumed');
  assert.equal(
    (await runtime.loadShare('packed-compat-shared'))().token,
    token,
  );
  assert.equal(globalThis.__PACKED_COMPAT_SHARED_EVALUATIONS__, 1);
  return {
    remote: value,
    replacement: replacement.value,
    shared: token.value,
    evaluations: globalThis.__PACKED_COMPAT_SHARED_EVALUATIONS__,
    instanceIdentity: true,
    singletonIdentity: true,
    namespaceKeys: keys,
    snapshot: expectations.snapshot,
  };
}
