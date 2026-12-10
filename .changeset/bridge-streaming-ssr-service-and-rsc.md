---
'@module-federation/bridge-react': minor
---

Add Bridge streaming SSR composition, HTTP & Edge-Native Service Apps, and RSC Service App multiplexed Flight streaming:

- Add framework-neutral Bridge streaming SSR composition (`@module-federation/bridge-react/ssr`, `/ssr-node`, `/server`) with request-scoped reservations, script isolation, pre-minified inline bootstrap receiver, progressive and complete hydration, and local error-boundary isolation for fallback-owned remotes.
- Add Service App HTTP SSR (`@module-federation/bridge-react/service`, `/service-node`, `/service-runtime-plugin`, `/service-runtime-plugin.node`) with snapshot-driven endpoint discovery (`serviceBaseUrl` + `servicePath`), lazy request policy resolution, opt-in response caching partitioned by `buildVersion`, opt-in pure-CSR `direct` + Producer `cors` support, and custom `fetch` / `resolveFetch` hooks.
- Add pure WinterTC Edge-Native entrypoints (`/ssr-edge`, `/service-edge`, `/server-edge`, plus `workerd`/`worker`/`edge-light` export conditions) with zero `node:*` or `Buffer` dependencies.
- Add first-class RSC Service App entrypoints (`/rsc-server` `createBridgeRscServerComponent` and `/rsc-client` `createBridgeRscClientComponent`) with single-connection `html+flight` first-screen streaming and `flight`-only client transitions preserving client component state.
