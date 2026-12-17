---
'@module-federation/nextjs-mf': patch
'@module-federation/node': patch
---

Inject the ESM runtime plugins from NextFederationPlugin, NodeFederationPlugin, and UniversalFederationPlugin regardless of whether the build-time plugin was loaded through CommonJS or ESM. This keeps the injected plugins in the same module format as the composed runtime and prevents Next.js builds from loading both CommonJS and ESM copies of runtime-core and SDK.
