export default async function probe() {
  await __webpack_require__.I('default');
  const { bundlerRuntime, instance, declaredShareScopes } =
    __webpack_require__.federation;
  const values = [];
  for (const layer of ['server', 'client']) {
    const factory = await instance.loadShare('layered-value', {
      customShareInfo: {
        scope: ['default'],
        shareConfig: { layer, requiredVersion: false },
      },
    });
    values.push(factory && factory().default);
  }
  return {
    supportsSharedIdentity: bundlerRuntime.supportsSharedIdentity,
    supportsDeclaredShareScopes: bundlerRuntime.supportsDeclaredShareScopes,
    hasConsumes: typeof bundlerRuntime.consumes === 'function',
    declaredShareScopes,
    values,
  };
}
