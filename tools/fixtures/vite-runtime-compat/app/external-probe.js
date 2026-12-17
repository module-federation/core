// Importing this module evaluates the real published Vite lazy shim without
// initializing a host. Its callable exports can be used after a provider loads.
export { ModuleFederation, helpers } from '@module-federation/runtime/core';

export async function consume() {
  const { createInstance } = await import('@module-federation/runtime');
  const instance = createInstance({
    name: 'external-probe',
    remotes: [
      {
        name: 'compatRemote',
        entry: import.meta.env.MF_REMOTE_ENTRY,
        type: 'module',
      },
    ],
    shared: { answer: { version: '1.0.0', lib: () => ({ value: 41 }) } },
  });
  const remote = await instance.loadRemote('compatRemote/value');
  const shared = (await instance.loadShare('answer'))();
  return {
    remoteValue: remote.remoteValue,
    sharedValue: shared.value,
    capabilities: Object.fromEntries(
      ['remote', 'shared', 'snapshot'].map((name) => [
        name,
        Boolean(instance.capabilities?.[name]),
      ]),
    ),
    sameConstructor:
      instance.constructor ===
      globalThis._FEDERATION_RUNTIME_CORE.ModuleFederation,
  };
}
