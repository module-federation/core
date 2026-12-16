# `@module-federation/webpack-bundler-runtime`

Webpack and Rspack use this package to initialize federation, load remotes and share dependencies.

## Choosing an entry

Webpack and Rspack use `@module-federation/webpack-bundler-runtime/compose` by default. Its `createFederation` function installs the adapters and capabilities selected for the build. The generated `federation.runtime` provides `init`, `createInstance` and the methods from `@module-federation/runtime/instance`, including `getInstance`, `loadRemote` and `loadShare`.

Set `experiments.composedRuntime: false` if a plugin reads constructors or `loadScriptNode` from the generated object. Use the same setting to reuse an older instance with the same name and version when it lacks capability metadata. If the installed runtime packages predate composition, the plugins warn and select the full bootstrap.

Direct package imports keep the full runtime namespace. The package root honors legacy adapter flags. Bundler integrations can import either the federation object or its runtime namespace.

```ts
import federation, { runtime } from '@module-federation/webpack-bundler-runtime';

const instance = runtime.getInstance();
const adapters = federation.bundlerRuntime;
```

## Shared tree-shaking snapshots

The host snapshot describes its build's local shared fallbacks. During
initialization, snapshot metadata is matched to each fallback by name, version,
scope, and layer. It does not describe the provider that version negotiation
will later select. This applies to unlayered shares too: metadata for a different
version or scope cannot install its secondary getter or tree-shaking status on
that fallback.
Older snapshots without version or scope metadata retain their existing matching
behavior.

For example, a host's local fallback can be version 1 while the shared scope
supplies version 2. The version 1 snapshot applies only to the local fallback;
the runtime can still select version 2 under the configured sharing strategy.
Initialization first saves the configured local getter as `treeShaking.get`
and wraps `get` to load the full fallback entry. This replaces any pre-existing
`treeShaking.get`. A matching snapshot can then install a secondary entry getter.
If no snapshot matches, `treeShaking.get` keeps the configured local getter and
the existing tree-shaking status stays unchanged. The wrapped `get` still loads
the full fallback entry.

The full bootstrap can read snapshots through `helpers.global` on an older external runtime provider. The composed bootstrap imports the lookup directly from the kernel.
