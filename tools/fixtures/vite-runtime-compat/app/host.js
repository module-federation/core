import { remoteValue, remoteIdentity } from 'compatRemote/value';
import { identity, value } from 'mf-compat-shared';
import * as runtime from '@module-federation/runtime';
import helpers, {
  global,
  share,
  utils,
} from '@module-federation/runtime/helpers';
import core, { ModuleFederation } from '@module-federation/runtime/core';
import { aliasValue } from 'compat-local';

const appName = import.meta.env.MF_APP_NAME;
const instance = runtime.getInstance((candidate) => candidate.name === appName);
globalThis.__MF_RESULT__ = {
  remoteValue,
  sharedValue: value,
  sameShared: identity === remoteIdentity,
  aliasValue,
  name: instance?.name,
  helpers:
    helpers.global === global &&
    helpers.share === share &&
    helpers.utils === utils,
  sameInstance: global.getGlobalFederationInstance(appName) === instance,
  core:
    core.ModuleFederation === ModuleFederation &&
    instance instanceof ModuleFederation,
  capabilitiesMetadata: instance.capabilities !== undefined,
  capabilities: Object.fromEntries(
    ['remote', 'shared', 'snapshot'].map((name) => [
      name,
      Boolean(instance.capabilities?.[name]),
    ]),
  ),
  provider: globalThis._FEDERATION_RUNTIME_CORE_FROM ?? null,
  constructors: new Set(
    globalThis.__FEDERATION__.__INSTANCES__.map((item) => item.constructor),
  ).size,
  beforeInit: globalThis.__MF_PROVIDER_TRACE__ ?? [],
};
