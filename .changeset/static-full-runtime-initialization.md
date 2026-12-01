---
'@module-federation/webpack-bundler-runtime': patch
---

Keep the full bundler runtime's static method table and initialize through the runtime namespace installed on the owning federation. This preserves externally supplied runtime initialization and avoids retaining composition adapter assembly in full-runtime bundles.
