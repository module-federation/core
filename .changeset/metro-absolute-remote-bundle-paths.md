---
'@module-federation/metro': patch
---

Keep remapped exposed and shared module paths absolute when bundling a remote. Metro now computes their bundle URLs from its configured server root, even when the command runs from a different working directory, so nested Expo and workspace projects request the emitted assets without extra parent-directory segments.
