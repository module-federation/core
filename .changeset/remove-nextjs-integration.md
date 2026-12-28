---
'@module-federation/sdk': minor
'@module-federation/utilities': minor
'@module-federation/node': minor
'@module-federation/typescript': minor
---

Remove the Next.js federation integration and its framework-specific public APIs.

- `getWebpackPath` now accepts only the webpack compiler. The optional `framework` argument and Next.js bundled-webpack handling are removed.
- Remove the `NextFederationPluginOptions` and `NextFederationPluginExtraOptions` exports from utilities.
- Remove `NextFederationPlugin` recognition from the Node chunk correlation and TypeScript plugins, together with Next.js peer dependency metadata.

The `@module-federation/nextjs-mf` workspace package, Next.js examples, dedicated CI jobs, and integration guides are removed from this repository. Applications that rely on this integration must stay on compatible published versions or migrate before upgrading.

Generic webpack resolution, Node federation and SSR, and framework-independent utilities remain supported.
