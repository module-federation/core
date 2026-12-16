# Packed plugin/runtime compatibility

This fixture exercises the two plugin/runtime version directions promised by
RFC #5128 and the compatibility review on #5036. The baseline is the real
published `@module-federation/enhanced` and `@module-federation/rspack` 2.9.3
packages, together with their 2.9.3 runtime family. `published-baseline.json`
records npm's tarball URLs and SHA-512 integrity values. Updating the baseline
requires verifying another published release and recording its actual digests.

After building and packing the current packages, run:

```sh
node tools/scripts/verify-plugin-runtime-compat.mjs \
  --artifacts artifacts/node20-compat \
  --output artifacts/plugin-runtime-compat.json
```

The check reads the default for `experiments.composedRuntime` from the Enhanced
plugin schema. Both compilers default to composition. Set the option to `false`
to use the full bootstrap. A missing or malformed experiments schema fails the check.
When testing artifacts from another checkout, use `--default-mode legacy` or
`--default-mode composed` to specify the expected behavior. The check uses the
compiler versions pinned in the root manifest.

The harness installs two isolated consumers outside the workspace, using pnpm
and a temporary store. Packed dependencies override nested package copies.
Compiler plugins retain their own release's build dependencies; their
`implementation` option selects the other consumer's actual runtime family.
Each row runs in a separate Node process and records the compiler/plugin
versions, package roots, compiled module graph, diagnostics, and runtime results.

For both Webpack and Rspack, the matrix covers:

| Row                                                                       | Required behavior                                                                              |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Current plugin and runtime, flag omitted or enabled                       | Both compilers compose the runtime.                                                            |
| Current plugin and current or older runtime, flag disabled                | The generated runtime exposes the complete namespace.                                          |
| Published plugin and current runtime                                      | The full bootstrap executes and respects legacy snapshot flags.                                |
| Current plugin and older runtime, flag omitted or enabled                 | The full runtime executes with a warning when composition was requested or enabled by default. |
| Current host and published remote, then published host and current remote | Independent deployments load a remote over HTTP and share one singleton.                       |

Successful rows assert literal remote and shared values, one shared-module
evaluation, and public and generated instance identity. Each host changes the
singleton state and replaces the remote over HTTP. The original deployment
exports 42; the replacement must export 43 and see the same singleton object
and state. Strict TypeScript consumers compile and run
the composed bootstrap in ESM and CommonJS. Both bootstraps exercise
`federation.runtime.getInstance`, `loadRemote`, and `loadShare`. The public
bundler-runtime and runtime-tools roots always expose the full namespace.
The resolved state-owning runtime packages must belong to the selected family.
Older build plugins may retain their own stateless SDK helper copy.

A production Webpack consumer also loads a tree-shaken share through the
published 2.9.3 external runtime provider. It must return 721 even though the
provider exposes the snapshot lookup only through its helpers. Vite and native
packed ESM, CommonJS and declaration checks have separate integration tests.
