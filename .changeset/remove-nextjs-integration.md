---
'@module-federation/sdk': major
'@module-federation/utilities': major
'@module-federation/node': major
'@module-federation/typescript': major
---

Remove the Next.js federation integration and its framework-specific public APIs.

- `getWebpackPath` now accepts only the webpack compiler. The optional `framework` argument and Next.js bundled-webpack handling are removed.
- Remove the `NextFederationPluginOptions` and `NextFederationPluginExtraOptions` exports from utilities.
- Remove `NextFederationPlugin` recognition from the Node chunk correlation and TypeScript plugins, together with Next.js peer dependency metadata.

The `@module-federation/nextjs-mf` workspace package, Next.js examples, dedicated CI jobs, and integration guides are removed from this repository. Existing published package versions are unchanged; applications relying on this integration must remain on those versions or migrate before adopting this release.

Generic webpack resolution, Node federation and SSR, and framework-independent utilities remain supported. The SDK major version participates in the existing fixed release group.
