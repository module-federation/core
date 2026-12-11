---
'@module-federation/lynx': patch
---

Retain paired main-thread preparation ownership until the background runtime receives its successful completion. Roll back completed preparations whose replies arrive after timeout, and release accepted preparations without waiting for a receipt callback. Negotiate receipt retention per request so older runtimes keep their existing completion cleanup behavior.
