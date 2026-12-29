import runtimeDefault, {
  createInstance,
  getInstance,
  init,
  loadRemote,
  loadShare,
  loadShareSync,
  ModuleFederation,
} from '@module-federation/runtime/bundler-interop';
import * as runtime from '@module-federation/runtime';

const namespace: typeof runtime = runtimeDefault;
const sameNamespace: typeof runtimeDefault = runtime;
const constructor: typeof ModuleFederation = namespace.ModuleFederation;
const instance: ModuleFederation = init({ name: 'interop-types', remotes: [] });
const created: ModuleFederation = createInstance({
  name: 'created',
  remotes: [],
});
const existing: ModuleFederation | null = getInstance();
const remote: Promise<string | null> = loadRemote<string>('catalog/value');
const share: Promise<false | (() => string | undefined)> =
  loadShare<string>('shared');
const shareSync: () => string | never = loadShareSync<string>('shared');
void [
  sameNamespace,
  constructor,
  instance,
  created,
  existing,
  remote,
  share,
  shareSync,
];
