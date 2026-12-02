---
'@module-federation/bridge-react': minor
'@module-federation/sdk': minor
'@module-federation/runtime-core': minor
'@module-federation/rspack': minor
'@module-federation/enhanced': minor
---

Add Edge-Native (WinterTC) Service App SSR support (`module-federation/bridge-ssr/producer/v1`):

- Expose static `fetch` and dynamic `resolveFetch` policy/plugin hooks in `bridgeServicePlugin` (with `'*'` and container-level policy inheritance and function-aware cache keys) for Cloudflare Workers Service Bindings and Workers for Platforms.
- Refactor `ssr-stream` (`frames.server.ts`, `host-stream.ts`, `producer.server.ts`, `compositor.server.ts`, `script-isolation.server.ts`) and `service` (`http.server.ts`, `cache.server.ts`) to pure Web Standard APIs (`TransformStream`, `ReadableStream`, `TextEncoder`/`TextDecoder`, `Uint8Array`, `crypto.randomUUID`, pure-TS SHA-256) with zero `node:*` or `Buffer` dependencies, exposing a WinterTC `@module-federation/bridge-react/ssr-server` entry alongside the Node-compatible `/ssr-node` adapter.
- Add Edge Isolate memory-safe cache defaults (4 MiB / 64 entries / 512 KiB per entry) while preserving Node defaults (32 MiB / 128 entries / 1 MiB).
- Ensure `workerd` compatibility (`redirect: 'manual'` with explicit redirect rejection in `fetchBridgeService`, and esbuild `keepNames` `__name` helper safety in inline bootstrap serialization).
- Support `experiments.optimization.target: 'webworker'` across SDK/Rspack/Enhanced to tree-shake Node `eval`/`vm`/`new Function` entry loaders while preserving non-browser server semantics.
