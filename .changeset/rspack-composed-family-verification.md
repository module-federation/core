---
'@module-federation/rspack': patch
---

Verify the runtime package owners and original requests in Rspack's resolved graph, including rule aliases, renamed replacements, absolute runtime externals, mixed module formats, and modules whose runtime capability was disabled.

Use the same resolved runtime family and import conditions for the composed bootstrap and the public runtime alias. Families without the runtime/bundler-interop entry take the documented opt-in fallback instead of failing in a separate late require.resolve call. The interop entry preserves both named APIs and the full default namespace; the existing named-only runtime/bundler entry remains available.

Explain in the external-runtime fallback warning when requested disable options cannot prune runtime code supplied by another provider.

Check resolved bootstrap imports even when the compiler and plugin load separate Rspack bindings. Reject ignored and redirected imports during compilation. Resolve the kernel through the same external provider as the full runtime.
