# Lynx Module Federation demo

This demo uses Rspeedy and ReactLynx to build native and Web applications.
It includes:

- a standalone UIKit iOS application derived from Lynx's official
  `HelloLynxSwift` starter;
- a standalone Orbit Catalog app for native Lynx and Lynx Web;
- a native background host with paired ReactLynx remote UI built as
  `.lynx.bundle` artifacts;
- a Lynx for Web host mounted in the official `<lynx-view>` custom element;
- compile-time `import ... from 'catalog/Card'`, dynamic
  `import('catalog/Details')`, and runtime `loadRemote()` consumers;
- two independently compiled providers, each with its own manifest and container;
- three lazy exposures and ActivityFeed's nested chunk loaded over HTTP;
- one background singleton shared by the host and both providers;
- a remote main-thread tap that updates the Activity filter on the background thread.

Both providers use the default split transport:

```mermaid
flowchart LR
  S["Catalog product source"] --> A["Standalone Catalog app"]
  S --> E["Federation exposes"]
  A -->|"direct imports"| X["Card + Details + ActivityFeed"]
  E --> X
  H["Orbit Control host"] -->|"GET"| M["Catalog manifest"]
  H -->|"GET"| AM["Activity manifest"]
  H -->|"asyncStartup"| T["host startup lazy .bundle"]
  M -->|"remoteEntry"| C["catalog.*.lynx.bundle"]
  AM -->|"remoteEntry"| F0["activity.*.lynx.bundle"]
  F0 -->|"on demand"| F["ActivityFeed .bundle"]
  F -->|"dynamic import"| N["activity-metadata .bundle"]
  C -->|"on demand"| G["Card .bundle"]
  C -->|"on demand"| D["Details .bundle"]
```

The host never addresses a generated `remoteEntry.js` directly. Both import
styles resolve a manifest, whose `metaData.remoteEntry` names the public
`.lynx.bundle` container. Lazy expose bundles are fetched separately. The Web
providers use `publicPath: 'auto'`. Module Federation resolves their containers and
split assets from the fetched manifest URL instead of Lynx Web's internal
`document.currentScript`. Native remotes use the explicit
`LYNX_REMOTE_ORIGIN` because they have no browser script URL. Native host assets
default to `/host-native/`, which works for a root deployment and the bundled
iOS resource provider; set `LYNX_HOST_ORIGIN` when they live elsewhere.

## Rspeedy compiler resolution

Rspeedy resolves its own `@rspack/core`, while this demo pins the
pkg.pr.new preview of the [Rspack layers stack](https://github.com/web-infra-dev/rspack/pull/14913)
at `12d01ffff687dc14087ef875048249b4bb02c034`, also installed under the existing
`@rspack-canary/core` alias. `rspack-canary-rspeedy.mjs` starts Rspeedy with
Node resolution hooks that map
`@rspack/core` to the pinned preview and `@rsbuild/core` to the workspace's
matching package.

Every demo build, development, and preview script in `package.json` invokes
that wrapper. Application and federation source import neither the wrapper nor
the canary package. Remove the wrapper when Rspeedy supports the repository's
Rspack package directly; then point those package scripts back to the public
Rspeedy CLI and remove the canary alias together.

The repository also pins Lynx package previews containing the fixes from
[lynx-family/lynx-stack#3043](https://github.com/lynx-family/lynx-stack/pull/3043)
needed by the public `FetchBundle` transport. Replace those previews with
released versions once the upstream fixes are available.

## Run the standalone Catalog app

The Catalog directly renders `Card`, `Details`, and `ActivityFeed` from the
same source files published by `federation.config.mjs`:

```sh
pnpm dev:catalog:native
pnpm dev:catalog:web
```

The native command prints a QR code for Lynx Explorer on port 3001. Production
builds emit regular root apps at `dist/catalog-native/main.lynx.bundle` and
`dist/catalog-web/main.web.bundle`.

The Catalog app, Catalog provider, and Activity provider are separate Rspeedy builds.
ReactLynx's `experimental_isLazyBundle` mode applies to the whole compilation
and emits `DynamicComponent` bundles. Each provider ships its own manifest,
container, and lazy exposure bundles. Activity also ships a nested lazy chunk.
The standalone Catalog bundles its local shared-state implementation. Both
providers set `import: false`, so Orbit supplies the background singleton.

The federation configs enable `experiments.asyncStartup`. Shared
modules do not use `eager: true`: the host waits for share-scope initialization
and loads its singleton provider from a host `lazy-bundle/*.bundle` before
application startup. The remote's `import: false` consumer then reuses that
initialized background-realm singleton.

Every ReactLynx build targets engine 3.9. That selects ReactLynx's public
`FetchBundle` and `loadScript` lazy-bundle transport, which can resolve the
host's non-eager startup share before the first render. Both host builds use
the built-in `jsReady` first-screen handoff; no private or manual readiness API
is involved.

`src/app/staticCard.ts` contains a module-scope static import from
`catalog/Card`. The host imports `staticCard.ts` asynchronously to delay
evaluation until shared modules are ready. The federated import remains static.

On iOS, root-relative host and standalone Catalog lazy-bundle paths resolve
against an HTTP root bundle's origin. Embedded Release host assets resolve
against the signed app bundle.

## Run the standalone iOS app

The app under `ios/` embeds `LynxView` on iPhone and iPad and requires iOS 15 or later.
The simulator CI job uses Xcode 16.4 on macOS 15. This minimum applies only
to the standalone app, not to the Federation adapter or Lynx Explorer.
It does not require Lynx Explorer. Its exact official starter source and commit
are recorded in `ios/UPSTREAM.md`.

On macOS:

```sh
pnpm ios:prepare
pnpm ios:pods
pnpm ios:open
pnpm dev
```

Run the `OrbitControl` scheme in Xcode. The Debug app loads
`http://localhost:3000/main.lynx.bundle`; set the `LYNX_BUNDLE_URL` scheme
environment variable to a LAN-reachable URL for a physical device. The shell
injects both Lynx template and generic resource fetchers, so the root Bundle,
federated container, and Lazy Bundles can arrive over HTTP(S).

To launch Catalog in the same shell, run `pnpm dev:catalog:native` and set
`LYNX_BUNDLE_URL` to `http://localhost:3001/main.lynx.bundle`. This starts
Catalog's own development server; `pnpm dev` serves the federated host and
remote. The iOS E2E covers both root apps.

For a physical device, use the same LAN origin for both the host bundle and
the manifest URL compiled into it:

```sh
export LYNX_REMOTE_ORIGIN=http://<your-lan-ip>:3000
pnpm ios:prepare
pnpm ios:device
```

Set the Xcode scheme's `LYNX_BUNDLE_URL` to
`http://<your-lan-ip>:3000/main.lynx.bundle`. `ios:device` rejects loopback
origins and binds Rspeedy to `0.0.0.0`, so the phone can fetch the host,
manifest, container, and lazy bundles from the same server.

Release builds embed `ios/Resources/main.lynx.bundle`. ATS permits only local
networking for the simulator/LAN demo; arbitrary and public insecure HTTP loads
remain disabled. Build the host with the production manifest origin before
syncing it:

```sh
LYNX_REMOTE_ORIGIN=https://cdn.example.com/catalog/ pnpm build:native
pnpm ios:sync
```

The root host bundle and its non-eager async-startup lazy bundles are embedded.
The manifest, container, and lazy expose bundles remain separately deployable
HTTP(S) artifacts. One Release simulator build runs all three UI scenarios: it
launches the app, taps **Load remote catalog**, verifies compiled imports,
runtime `loadRemote()`, and shared singleton identity, then checks every native
bundle request observed by the test server; launches Catalog as a standalone
root; and launches without a root URL override to prove the embedded host.

## Run with Lynx Explorer

Build the official native host and remote and validate their manifests:

```sh
pnpm e2e:native
```

For Lynx Explorer on a phone, use a LAN-reachable origin and bind the Rspeedy
server to the network:

```sh
LYNX_DEV_HOST=0.0.0.0 \
LYNX_REMOTE_ORIGIN=http://<your-lan-ip>:3000 \
  pnpm dev
```

The configured official `pluginQRCode()` prints the app QR code. Open Lynx
Explorer on the device and scan it. The phone must be able to reach
`<your-lan-ip>:3000`; `127.0.0.1` refers to the phone itself and will not work.
Override `CATALOG_NATIVE_MANIFEST_URL` or `ACTIVITY_NATIVE_MANIFEST_URL`
when you host the corresponding manifest elsewhere.

`e2e:native` validates artifacts and HTTP loading. It compiles the Rspeedy
host, Catalog app, and both providers. It verifies the standalone root bundle, two
separately transported host lazy bundles (including the async-startup
singleton), both paired containers, three lazy UI roots, and ActivityFeed's
nested dynamic-import bundle. It checks public expose and share metadata and
fetches the artifacts over HTTP. The macOS CI job loads those artifacts in iOS
Simulator and taps the runtime filter in the federated ActivityFeed.

## Run the Lynx Web E2E

Install Chromium once, then run:

```sh
pnpm exec playwright install chromium
pnpm e2e:web
```

The test builds the Rspeedy host, Catalog app, and both providers. It starts
an HTTP server and mounts both `dist/host-web/main.web.bundle` and
`dist/catalog-web/main.web.bundle` through
`@lynx-js/web-core`'s public `<lynx-view>`. Playwright uses a mobile viewport
and touch input. The test verifies:

- manifest, container, lazy expose, and nested remote chunk requests over HTTP;
- an HTTP 503 from Activity's container and a successful same-page retry;
- async-startup share initialization over its host lazy-bundle request;
- static import, dynamic `import()`, and runtime `loadRemote()` results;
- rendering and navigation through the ReactLynx UI, including output from the
  nested dynamic import;
- background singleton identity across both providers, with no duplicate startup mutations on retry;
- a main-thread tap in ActivityFeed that changes the selected filter;
- direct local composition and shared state in the standalone Catalog;
- no federation requests while Catalog runs through direct imports;
- no unexpected Lynx, page, or console errors.

A failed run writes `test/real-web/artifacts/failure.png`. Override artifact
paths with `LYNX_HOST_WEB_BUNDLE`, `LYNX_REMOTE_MANIFEST`,
`LYNX_REMOTE_WEB_BUNDLE`, `LYNX_CATALOG_WEB_BUNDLE`, and
`LYNX_WEB_E2E_SCREENSHOT`.

## Test matrix

| Command                 | Evidence                                                         |
| ----------------------- | ---------------------------------------------------------------- |
| `pnpm e2e:native`       | Native Catalog + host/provider binary and transport validation   |
| `pnpm e2e:ios`          | iOS Catalog launch plus Orbit federation/runtime E2E             |
| `pnpm e2e:web`          | Standalone Catalog and federated Orbit in official `<lynx-view>` |
| `pnpm test:ios-project` | Cross-platform iOS project, provenance, pod, and ATS policy gate |
| `pnpm test:ci-policy`   | Wrapper ownership and Android emulator partition policy          |
| `pnpm test`             | Cross-platform native artifact and Lynx Web checks               |

The Web and iOS tests prove that a remote worklet runs on the main thread and
can call back to the background thread. They do not prove main-thread sharing.
The demo shares `orbit-shared-state` only in the background realm. Native
main-thread sharing is unsupported, and object identity does not cross realms.
