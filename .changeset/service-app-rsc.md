---
'@module-federation/bridge-react': minor
'@module-federation/manifest': minor
---

Add first-class RSC Service App support (`@module-federation/bridge-react/rsc-server`, `@module-federation/bridge-react/rsc-client`, and multiplexed `html+flight` / `flight` NDJSON protocol):

- Extend the Bridge Service NDJSON protocol (`module-federation/bridge-ssr/producer/v1`) and compositor/bootstrap runtime with `mode: 'ssr' | 'rsc'`, `hydration: 'progressive' | 'complete' | 'flight'`, `acceptMode: 'html+flight' | 'flight'`, and UTF-8 / base64 `flight` frames (pure WinterTC, zero `node:*` or `Buffer`), while preserving full compatibility with non-RSC Service Apps, Service Cache, and `AbortSignal`.
- Add pure WinterTC `@module-federation/bridge-react/rsc-server` (`createBridgeRscServerComponent`) supporting single-connection `html+flight` first-screen streaming (`flightStream.tee()` + abort-safe branch cancellation) and `flight`-only client refreshes (skipping HTML SSR).
- Add `@module-federation/bridge-react/rsc-client` (`createBridgeRscClientComponent`) with synchronous initial-shell hydration (preserving inner `<Suspense>` streaming), `React.startTransition` `flight`-only updates preserving client state, and dynamic CSR mounting via `service` ingress.
- Register `createBridgeRscServerComponent` and `createBridgeRscClientComponent` in `@module-federation/manifest` bridge factory detection so RSC Service exposes are tagged `render: 'bridge'`.
