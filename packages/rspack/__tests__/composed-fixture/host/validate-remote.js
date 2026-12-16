export default async function validateRemote() {
  await __webpack_init_sharing__('default');
  const { runtime } = __webpack_require__.federation;
  let applied = 0;
  let registered = 0;
  let error;
  try {
    runtime.init({
      name: 'host',
      remotes: [
        { name: 'bad', entry: 'https://example.test/mf-manifest.json' },
      ],
      plugins: [
        {
          name: 'failed-config',
          apply() {
            applied++;
          },
          registerRemote() {
            registered++;
          },
        },
      ],
    });
  } catch (failure) {
    error = failure.message;
  }
  runtime.registerRemotes([
    { name: 'ok', entry: 'https://example.test/ok.js' },
  ]);
  return { error, applied, registered };
}
