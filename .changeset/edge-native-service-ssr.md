---
'@module-federation/bridge-react': minor
'@module-federation/sdk': minor
'@module-federation/runtime-core': minor
'@module-federation/rspack': minor
'@module-federation/enhanced': minor
---

Add Edge-Native (WinterTC) Service App SSR support (`module-federation/bridge-ssr/producer/v1`):

- Expose static `fetch` and dynamic `resolveFetch` policy/plugin hooks in `bridgeServicePlugin` (with `'*'` and container-level policy inheritance and function-aware cache keys) for Cloudflare Workers Service Bindings and Workers for Platforms.
- Split thin runtime primitives into `.node` (`Buffer`, native `node:crypto` OpenSSL SHA-256, native `node:stream` `PassThrough`, 32 MiB cache defaults) and `.edge` (pure WinterTC `ReadableStream`/`TransformStream`, `TextEncoder`/`TextDecoder`, `Uint8Array`, pure-TS SHA-256, 4 MiB cache defaults) while sharing the core HTML framing, script isolation, compositor session, and LRU cache state machines. Expose dedicated `@module-federation/bridge-react/ssr-edge`, `/service-edge`, and `/server-edge` entries plus `workerd`/`worker`/`edge-light` conditional exports, keeping `/ssr-node`, `/service-node`, and `/server` at full native Node performance.
- Ensure `workerd` compatibility (`redirect: 'manual'` with explicit redirect rejection in `fetchBridgeService`, and esbuild `keepNames` `__name` helper safety in inline bootstrap serialization).
- Support `experiments.optimization.target: 'webworker'` across SDK/Rspack/Enhanced to tree-shake Node `eval`/`vm`/`new Function` entry loaders while preserving non-browser server semantics.
