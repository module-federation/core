---
"@module-federation/runtime": patch
---

Validate known external runtime provider capabilities against the consumer's own optimization flags and explicit platform target before registering a new consumer or changing a reused instance. Incompatible reduced providers now report an actionable initialization error instead of accepting unavailable remote/shared operations. Full providers and older providers without capability metadata retain their existing behavior; name/version metadata is not treated as a capability guarantee.
