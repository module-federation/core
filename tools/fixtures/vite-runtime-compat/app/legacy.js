import { createInstance } from '@module-federation/runtime';

const instance = createInstance({
  name: `${import.meta.env.MF_APP_NAME}-public`,
  remotes: [
    {
      name: 'compatRemote',
      entry: import.meta.env.MF_REMOTE_ENTRY,
      type: 'module',
    },
  ],
  shared: { answer: { version: '1.0.0', lib: () => ({ value: 41 }) } },
});
const results = {};
for (const [key, action] of [
  [
    'remote',
    async () => (await instance.loadRemote('compatRemote/value')).remoteValue,
  ],
  ['shared', async () => (await instance.loadShare('answer'))().value],
]) {
  try {
    results[key] = { value: await action() };
  } catch (error) {
    results[key] = { error: error.message };
  }
}
globalThis.__MF_RESULT__ = {
  ...results,
  capabilities: Object.fromEntries(
    ['remote', 'shared', 'snapshot'].map((name) => [
      name,
      Boolean(instance.capabilities?.[name]),
    ]),
  ),
  plugins: instance.options.plugins.map((plugin) => plugin.name),
};
