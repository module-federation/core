---
'@module-federation/bridge-shared': minor
'@module-federation/bridge-react': minor
'@module-federation/dts-plugin': patch
---

Add unified function-only React remote consumers, framework-agnostic router coordination, and hardened consumer/provider boundaries:

- Add `createReactRemote` and `ReactRemote` selecting ordinary React components or Bridge providers from expose metadata, backed by instance-scoped loaded remote provenance (`bridge-provenance`) that supports preloaded namespaces/exports, `onLoad`-decorated factories, runtime recoveries, and `removeRemote` eviction on hot updates.
- Share `createBridgeRouterConnector` across `@module-federation/bridge-shared` and `@module-federation/bridge-react`, preserving original history entry identity across loader redirects, extending `memoryRoute` (`initialEntries`, `initialIndex`, `initialState`, `basename`, `normalizeBridgeMemoryRoute`, `bridgeMemoryEntryToPath`) across all consumer, provider, and Edge entrypoints, and memoizing React Router v6/v7 wrappers across Host rerenders.
- Attach `signal` and `service` onto Bridge `renderProps` as non-enumerable properties so legacy `<= 2.9.x` compiled producers do not leak them into `<RootComponent>`, scope `getDataFetchMapKey` by serialized `dataFetchParams` to prevent multi-mount SSR hydration collisions, and publish independent tree-shakeable `.mjs`/`.cjs` browser, Node, and Edge entrypoints while retaining legacy `*.es.js` / `*.cjs.js` forwarding shims.
- Remove legacy string consumer global type registries from `@module-federation/dts-plugin` while preserving `loadRemote` export inference across ESM and CommonJS consumers.
