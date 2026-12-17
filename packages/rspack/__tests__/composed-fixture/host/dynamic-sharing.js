export default async function initialize(containerPromise) {
  const container = await containerPromise;
  await __webpack_init_sharing__('default');
  await container.init(__webpack_share_scopes__.default);
  return __webpack_require__.federation.instance.shareScopeMap.default;
}
