---
'@module-federation/manifest': patch
---

fix(manifest): stop reading Webpack's eager flag as a shared layer. With Webpack's built-in `ModuleFederationPlugin`, a consume module's identifier ends with `eager` and has no layer field, so the stats collector recorded an unlayered share twice, once with a `"false"` or `"true"` layer. The collector now uses the layer that stats report for the module and reads the identifier's last field only when stats give none.
