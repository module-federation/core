export default async function shareMapIdentity() {
  await __webpack_init_sharing__('default');
  const { instance } = __webpack_require__.federation;
  const { id } = instance.options;
  return {
    id,
    ownsMap: globalThis.__FEDERATION__.__SHARE__[id] === instance.shareScopeMap,
  };
}
