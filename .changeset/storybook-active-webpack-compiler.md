---
'@module-federation/storybook-addon': patch
---

Create the federation plugin using the active compiler's webpack instance when a native `moduleFederationConfig` is provided.

This prevents compilation instance mismatches when the Storybook builder and addon resolve separate webpack copies, including pnpm installations with different peer dependency contexts.
