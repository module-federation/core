---
'@module-federation/bridge-react': minor
'@module-federation/enhanced': patch
'@module-federation/manifest': minor
'@module-federation/sdk': minor
---

Unify Bridge Service / SSR stream multiplexing, switch Bridge manifest AST analysis to `acorn` with opt-in `manifest.collectBridgeMetadata`, and add opt-in pure-CSR `direct` + Producer `cors` support:

- Deduplicate NDJSON byte-bounded line framing (`readNdjsonLines`), frame sequence validation (`createBridgeMessageSequenceValidator`), serialized field assertions, and RSC `flight`-only stream normalization (`normalizeBridgeSSR` with `hydrationMode: 'flight'`) across `@module-federation/bridge-react`.
- Replace `@babel/parser` in `@module-federation/manifest` with lightweight ESTree `acorn` (plus Rspack built-in Rust SWC `transformSync` fallback for raw TS/JSX and `node_modules` skip on Webpack parser hooks), gated behind `manifest: { collectBridgeMetadata?: boolean }` (defaults to `false` in Core).
- Support opt-in `direct: true` browser Service mode for pure static serverless CSR hosts paired with opt-in `cors` (`boolean | string | string[]`) preflight and Origin allowlist handling on `createBridgeServiceHandler`, while keeping same-origin server ingress as the recommended default.
