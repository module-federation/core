# bundle-size

This is the example application for Module Federation core.

## Usage

Run the development server and navigate to the provided localhost URL.

## Scripts

- `pnpm start`: Start dev server
- `pnpm build`: Build production bundle

## Configuration

Check `webpack.config.js` or `next.config.js` for federation settings.

---

_Optimized by Aiden_

## Features

- Remote loading
- Shared dependencies
- Type safety

## Links

- [Module Federation Docs](https://module-federation.io/)

## Troubleshooting

Clear `.nx` cache if you encounter unexpected build issues.

## Build

Output will be located in the `dist` or `.next` folder.

## Description

This package demonstrates a specific use case of Module Federation within the ecosystem.

## Installation

```bash
pnpm install
```

### Bridge entry isolation and cold SSR

The Bridge report measures `createRemoteAppComponent` (fixed Bridge),
`createLazyComponent` (ordinary components), and `createReactRemote` (unified
consumer) independently on browser and Node targets with identical bundle
settings. The unified API retains both renderers; a runtime `render: 'bridge'`
hint does not guarantee tree shaking. CommonJS exposes a complete entry object;
independent export tree shaking is an ESM consumer contract.

Non-peer dependencies are bundled. JSON reports include minified/gzip bytes,
revision, lockfile hash, tool settings, input modules, and the provenance of
prebundled parser code. `dist/build-modules.{es,cjs}.json` records Rollup's
retained modules and rendered bytes before downstream minification. Browser
producers, Node producer/controller, and per-response receiver HTML remain
separate fixtures. Their sizes are not additive.

Use the head's reporting script against independently installed and built
base/head worktrees:

```sh
node scripts/bundle-size-report.mjs --packages-dir /path/to/base/packages --output base.json
node scripts/bundle-size-report.mjs --output current.json
node scripts/bundle-size-report.mjs --compare base.json --current current.json --output stats.txt
```

Execution time is measured separately. This fixture starts a fresh Node process
for every sample and performs native ESM/CJS imports followed by the first real
streaming Host/producer SSR response, including Suspense, a snapshot, and UTF-8
content. It uses a local remote resolver, with no network loading or application
cache warmup. Keep the Node binary, React version, script and machine identical
between revisions; inspect raw samples as well as p50/p95. Native loader warnings
are preserved on stderr.

```sh
node scripts/bridge-ssr-cold.mjs --package-dir /path/to/base/packages/bridge/bridge-react --node /path/to/node20 --samples 15 --output cold-base.json
node scripts/bridge-ssr-cold.mjs --node /path/to/node20 --samples 15 --output cold-head.json
```

This narrow fixture does not replace application or Modern end-to-end acceptance.

The published `*.es.js` and `*.cjs.js` compatibility entries only forward to the
canonical artifacts, preserving older plugins and documented physical aliases.
Public exports use `.mjs`/`.cjs`. The raw dist report includes these forwarding
files, ESM type wrappers, parser code for both module formats, and local module graph
metadata. The graph JSON is excluded from the published package. A larger package dist can accompany a smaller complete SSR bundle;
htmlparser2 is build-only so consumers no longer install its DOM utilities.

Cross-version compatibility can be checked against real independently built
base/head plugin artifacts. The check invokes plugin hooks, follows the produced
aliases through the package filesystem, and builds every router version plus
the router-free browser entry. It also checks current CJS forwarding identity.

```sh
node scripts/check-bridge-alias-compatibility.mjs --base-packages /path/to/base/packages
```

## Maintainer bundle-size reports

The existing Bundle Size workflow compares the PR head with its Git merge-base,
using the head's measurement fixtures and toolchain for both builds. Existing
browser provider entries have before/after deltas. SSR-only exports absent from
the base are reported as new capabilities with absolute sizes, never as a zero
baseline. Non-peer runtime dependencies are bundled, while declared peers and
Node builtins remain external. Bundle fixtures emit ESM. The receiver's response HTML is measured separately
from JavaScript bundles. Size measurements do not establish runtime performance.

Fixed Bridge (`createRemoteAppComponent`), ordinary component
(`createLazyComponent`), and unified consumer (`createReactRemote`) fixtures
compare independent ESM imports through `/base` under identical browser and Node
settings. Fixed APIs tree shake independently; the unified consumer retains both
renderers, including when `render: 'bridge'` is supplied as a runtime hint.

The unified consumer fixtures compare `createReactRemote` through `/base`
under browser and Node conditions. An older Node consumer may only emit Bridge
placeholders, so its bundle delta measures the implementation change, without
claiming that both revisions support the same SSR behavior.

Published JavaScript uses explicit `.mjs` and `.cjs` extensions. Conditional ESM
type wrappers share the CommonJS declaration tree, including global data types.
Node SSR bundles contain only the public htmlparser2 Parser path and its required
entity decoder; htmlparser2 remains a build dependency and Acorn remains the
runtime JavaScript parser. Prebundled module provenance is recorded in
`dist/build-modules.{es,cjs}.json` for local measurement and excluded from
the published package. See the sections above for the separate fresh-process
Node 20 SSR sampling command and its limitations.

Legacy physical `*.es.js` and `*.cjs.js` files remain thin forwarding entries,
so older Bridge plugins and documented browser aliases keep working without
requiring synchronized package upgrades. Built-in aliases continue to use those
compatible paths. Public package exports, including legacy `dist/*.es.js` module specifiers,
select `.mjs`/`.cjs` directly. Importing legacy ESM files by absolute filesystem
path retains their historical Node module-format detection behavior.
The forwarding files do not duplicate the renderer or parser implementation.

After building both revisions, the Bridge section can also be reproduced locally
from the current checkout:

```sh
node scripts/bundle-size-report.mjs --bridge-only --output head.json
node scripts/bundle-size-report.mjs --bridge-only --packages-dir /path/to/base/packages --output base.json
node scripts/bundle-size-report.mjs --bridge-only --compare base.json --current head.json --output stats.txt
```

CI displays the comparison in the job summary and existing PR report, and uploads
both JSON measurements with the Markdown report. The JSON records source SHAs,
lockfile hashes, tool versions, build settings, resolved modules and external
imports. Git retains the inputs needed to rebuild each revision, while report
artifacts are retained according to the repository's Actions retention policy.

## Maintainer SSR stream benchmarks

Build each revision independently with Node 24 and the frozen pnpm lockfile.
Then use Node 20 to run the same head benchmark against both built directories:

```sh
node packages/bridge/bridge-react/scripts/benchmark-ssr-stream.mjs --runs 15 --compare-dist /path/to/base/packages/bridge/bridge-react/dist --output stream-performance.json
```

Each sample uses a fresh production Node process without application warmup.
Paired runs alternate baseline/head order. The report includes raw samples,
medians, p95, runtime/toolchain provenance and artifact hashes. It measures the
SSR controller import, first Host and remote HTML, full response, CPU, heap,
RSS and process peak RSS. Request times start after the controller import;
`importAndResponseMs` includes it. Process spawn time is excluded and the OS file
cache is not purged. Both variants must use the same peer versions and fixtures.
Entries resolve from each package's Node/import exports, including `.mjs`/`.cjs`
layouts. For saved standalone builds, use `--dist` with `--entry` and, when
comparing, `--compare-dist` with `--compare-entry` (absolute entry-file paths).

Fixtures cover 1/10/100 instances, large fragments, single-code-point-sized
Unicode chunks, a slow reader and deferred hydration data. They use a real React
Host with generated remote HTML and Fizz instructions; they do not measure
network loading, business loaders or browser hydration. Correctness tests cover
cancellation, deadlines, late registration, late containers, independent
hydration and failure recovery separately. Keep runtime warnings in the logs.

Producer framing now supplies script offsets and shell-marker information to
the instruction adapter in the same HTML scan. Entity-encoded marker IDs retain
the previous decoding semantics by parsing only that exceptional opening tag.
Pending-byte counters and search cursors avoid repeatedly scanning accumulated
chunks. Script namespaces are stream-local, and ordered substitutions join the
source once. HTML messages skip the redundant JSON parse; snapshot/update JSON
capture, exact serialized-byte budgets and script escaping remain intact.
