---
'@module-federation/rspack': patch
---

Verify the runtime package owners and original requests in Rspack's resolved graph, including rule aliases, renamed replacements, absolute runtime externals, mixed module formats, and modules whose runtime capability was disabled.

Use the same resolved runtime family and import conditions for the composed bootstrap and the public runtime alias. Families without the runtime/bundler entry take the documented opt-in fallback instead of failing in a separate late require.resolve call.

Explain in the external-runtime fallback warning when requested disable options cannot prune runtime code supplied by another provider.
