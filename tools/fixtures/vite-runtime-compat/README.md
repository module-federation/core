# Packed Vite runtime compatibility

Run after building and packing the repository packages:

```sh
node tools/scripts/verify-vite-runtime-compat.mjs artifacts/node20-compat artifacts/vite-runtime-compat --vite=7 --with-browser-deps
node tools/scripts/verify-vite-runtime-compat.mjs artifacts/node20-compat artifacts/vite-runtime-compat --vite=8 --with-browser-deps
```

The harness installs each consumer outside the workspace with pnpm, forces the packed runtime, runtime-core, SDK, and error-code packages throughout the dependency graph, and executes Chromium. It never substitutes repository source aliases for published package exports. `--plugin=current` and `--plugin=rfc` select one plugin profile. Both profiles run by default. Browser operating-system dependency installation is opt-in through `--with-browser-deps`.

## Version scope

Both profiles run on Vite 7.3.8 with esbuild and Rollup 4.69.2, and on Vite 8.4.0 with Rolldown 1.3.4.

| Profile   | External host plugin | Remote and other apps | Host exposes a module |
| --------- | -------------------- | --------------------- | --------------------- |
| `current` | 1.26.0               | 1.26.0                | Yes                   |
| `rfc`     | 1.26.0               | 1.21.6                | No                    |

The `rfc` profile keeps the [plugin reviewed in RFC #5036](https://github.com/module-federation/vite/blob/ae75516387f4f5771bae2cdd584299c64cfee477/package.json) for the remote, ordinary apps, and library probe. Both profiles use `@module-federation/vite` 1.26.0 for the external host. This version [waits for the host to publish the runtime](https://github.com/module-federation/vite/pull/1604) before importing the remote entry.

## Complete integration checks

Each cell starts independent host and remote development servers, loads their real generated container entries in Chromium, shuts them down, and starts them again with the same dependency cache. A warm pass must preserve the runtime and helpers' optimizer metadata, contents, and modification times. The same applications are then built and executed as production assets.

Assertions require remote value `42`, local shared value `40`, shared object identity across host and remote, a preserved application alias, valid root/helpers/core exports, and the public runtime's initialized instance. Separate public API applications exercise the old Vite all-off and no-snapshot defines in development and production, including literal enabled-operation results and disabled-operation errors.

The host enables `provideExternalRuntime` and the remote enables `externalRuntime`. Both profiles check that the host publishes the runtime before `beforeInit`, that only one constructor is used, and that the host can load the remote. The `current` profile also loads the host's exposed module. The report records `providerPlugin`, `externalHostExposes`, and all 20 browser results for each combination.

## External provider boundary

Separate library images isolate the published Vite external-core shim from its generated app bootstrap. These are tests of the existing shim, not an additional claim that Vite automatically generates selective composition or library bootstraps. The probes cover:

- Provider publication before consumer module evaluation and publication after lazy shim evaluation but before first use.
- A full provider without `_FEDERATION_RUNTIME_CORE_FROM` owner metadata.
- A second, differently labeled published provider warns and retains the first provider and constructor.
- An absent provider's actionable error, with no consumer instance registered. Ordinary full-runtime standalone applications are tested separately; the external-only shim does not promise an automatic bundled fallback.
- A provider compiled without remote/shared capabilities: a full consumer must reject it during initialization, before registration, rather than fail at its first import.
- A second actual production bundling pass over an already-built full provider. Consumer-side disable defines cannot prune or restore capabilities in that prebuilt image.

`legacy-provider.cjs <current-consumer-directory> <legacy-consumer-directory>` additionally exercises the actual published older runtime-core constructor installed by the cross-version harness, with and without name/version owner metadata. It asserts shared value `42`, instance identity, and absence of capability metadata. It runs in a separate process so the older constructor cannot affect compiler fixture state.

The runtime guard uses existing per-instance capability metadata only when the instance belongs to the explicit `_FEDERATION_RUNTIME_CORE` provider. Its flags are compiled in the consumer. Missing capability metadata remains the legacy compatibility path; name/version alone proves nothing about features. A supplied `ENV_TARGET` must agree with the known provider's platform. Without an explicit target, the provider remains authoritative; custom evaluators do not need a built-in cache key. The common entry coordinator separately controls evaluated-entry reuse. The supported lifecycle has one stable provider per realm; manually replacing the global after initialization is outside that lifecycle.

On incompatibility, existing instances are validated before options change. A newly constructed provider is checked before global instance registration. Its constructor hooks have already run; cleanup removes only newly added registrations that still point to the rejected instance's map, including a key published before a later hook changed the id. Existing keys, nested registered owners, unrelated maps, and arbitrary provider hook side effects are preserved.

## Published runtime diagnostic control

The optional `--published-runtime-control` flag installs the exact published 2.9.3 runtime family, using the registry URLs and integrity pins already recorded by the plugin compatibility fixture. It runs only the external host/remote cold development, warm development, and production cases. The applications, provider publication, singleton constructor, shared identity, literal values, aliases, helpers, and optimizer assertions are the same. The only adjusted assertion is that this older runtime has no capability metadata.

```sh
node tools/scripts/verify-vite-runtime-compat.mjs artifacts/node20-compat artifacts/vite-runtime-control --vite=8 --plugin=rfc --published-runtime-control --with-browser-deps
```

This control does not consume the checkout's archives or certify its runtime. Its separate report directories and provenance mark `publishedRuntimeControl: true`. A control failure remains a failure and retains the same emitted assets and browser diagnostics. The ordinary compatibility matrix continues to require all 20 results per cell from the checkout's packed packages.

CI runs the control with the `rfc` profile after a failed Vite 8 matrix and uploads both sets of evidence. A passing control cannot override a failed compatibility check.

## Evidence

The report contains archive integrity/version provenance, installed integrator/bundler/runtime versions, literal browser results, warm-cache evidence, actual Vite module graphs and resolved aliases, emitted production assets, and process logs. Browser failures also retain the observed result and page-error stacks so emitted import order can be inspected. Source checks and syntax checks do not replace this browser run. A successful cell is reported only after every assertion finishes.
