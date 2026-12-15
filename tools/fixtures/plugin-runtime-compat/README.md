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

The harness reads the checkout's Enhanced plugin schema. The minor release
requires an explicit opt-in. The major release declares `composedRuntime` with
`default: true` and keeps `false` as an opt-out. A missing or malformed
experiments schema fails the check.
`--release-policy minor|major` can override that choice when consuming artifacts
from another checkout. The flag states the acceptance policy; it does not patch
or simulate a different plugin implementation. CI runs each policy on its
corresponding stack layer. The same exact Webpack and Rspack compiler versions
from the checkout's root manifest are used in both directions.

The harness installs two isolated consumers outside the workspace, using pnpm
and a temporary store. Packed dependencies override nested package copies.
Compiler plugins retain their own release's build dependencies; their
`implementation` option selects the other consumer's actual runtime family.
Each row runs in a separate Node process and records the compiler/plugin
versions, package roots, compiled module graph, diagnostics, and runtime results.

For both Webpack and Rspack, the matrix covers:

| Row                                                                   | Required behavior                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Current plugin and current runtime                                    | Composed control executes.                                                   |
| Published older plugin and current runtime                            | Existing full bootstrap executes and retains the complete runtime namespace. |
| Published older plugin, current runtime, legacy `disableSnapshot`     | The old define still disables the snapshot capability.                       |
| Current plugin and older runtime, experiment off                      | Existing full bootstrap executes on both release lines.                      |
| Opt-in plugin and older runtime, experiment on                        | Missing composition exports select a diagnosed full-runtime fallback.        |
| Major plugin and older runtime, default, enabled or `externalRuntime` | Missing composition exports fail with the named export-contract diagnostic.  |

Successful rows compile a real host and remote, fetch the remote entry over local
HTTP, and execute literal remote/shared values. They assert one shared-module
evaluation, host/remote singleton identity, public/generated instance identity,
and the complete namespace through the bundler-runtime and runtime-tools roots.
The host also imports the public `runtime/helpers` and `runtime/core` entries.
The resolved state-owning runtime packages must belong to the selected family.
Older build plugins may retain their own stateless SDK helper copy.

Major rejection of an older **bundled family** is distinct from using an older
external runtime **provider** with a compatible current family. This fixture does
not claim to cover provider negotiation or Vite's external-core shim; those have
their own integration gate. Native packed ESM/CommonJS exports and declaration
checks also remain covered by the Node 20 packed-consumer gate.
