---
'@module-federation/enhanced': patch
---

Validate every composed-runtime owner on a compiler before choosing its runtime family, target, or external-runtime policy. Equivalent family anchors and standalone sharing/container participants continue to cooperate; incompatible installed plugin contracts and conflicting owners fail with deterministic diagnostics. Explicit federation owners on child compilers are rejected before changing inherited options when the child or parent composes its runtime.

Pass the selected composition plan and imports to runtime graph verification so disabled capabilities, unexpected runtime packages, and externalized absolute runtime paths are checked against the bootstrap actually generated.

Explain in the external-runtime fallback warning when requested disable options cannot prune runtime code supplied by another provider.

Let the explicit federation owner select runtime plugins, platform, and external runtime when standalone sharing registers first. Check the resolved bootstrap imports and use the external provider for runtime registry access.
