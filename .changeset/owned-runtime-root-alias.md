---
'@module-federation/rspack': patch
---

Preserve default and named full-runtime imports when composing native Rspack bootstraps. Restrict compiler-owned aliases to the runtime root so public subpaths such as `runtime/instance` retain their export-map resolution, and preserve user aliases through the full-runtime fallback.
