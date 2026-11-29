---
'@module-federation/metro': patch
---

Allow later calls to retry a rejected remote load while preserving imported placeholders and deduplicating concurrent or reentrant attempts. Keep failures during namespace copying cached so a partially populated placeholder cannot mix exports from different loads. Shared-provider loading behavior is unchanged.
