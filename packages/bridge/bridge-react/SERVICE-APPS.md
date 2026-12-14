# Service Apps

A Service App runs application SSR and initial data access in its producer HTTP service. The browser loads its real Bridge provider and restores that same application's Root, router and data. Host components continue using `createReactRemote` or `ReactRemote` with a function remote. Props crossing HTTP must be JSON serializable.

## Capabilities and deployment

Export `createBridgeComponent({ rootComponent, isService: true, render, hydrate, renderStream })`. A framework helper can supply the three callbacks. Enable `manifest: { collectBridgeMetadata: true }` in standalone bundler configurations (Modern.js enables it by default for producers). Source declarations keep `isService`, while the generated manifest carries `render: 'bridge'` and a relative `servicePath` for that expose. The deployment supplies one public `metaData.serviceBaseUrl`. Snapshot generation preserves both as the expose's `servicePath` and the Snapshot's `serviceBaseUrl`. A mixed remote's other exposes retain their existing behavior.

The runtime derives the producer HTTP URL from the final resolved Snapshot. For example, `serviceBaseUrl: 'https://weather.example/app/'` and `servicePath: 'services/App'` resolve to `https://weather.example/app/services/App`. This is independent of the manifest's static-asset `publicPath`, remote entry and CDN. A platform can supply its selected Snapshot through the existing snapshot hooks. A present but invalid `servicePath`, missing base URL or invalid URL fails Service loading before the Node entry is attempted.

Register `bridgeServicePlugin` from `@module-federation/bridge-react/service-node` in the server/Edge runtime. Discovery works with `bridgeServicePlugin()` and needs no per-Host URL bindings. Optional policies are keyed by canonical or alias module ID, remote container name, or `'*'` default policy:

```ts
bridgeServicePlugin({
  '*': {
    resolveFetch: ({ remoteName }) =>
      env.DISPATCHER.get(remoteName).fetch.bind(env.DISPATCHER.get(remoteName)),
  },
  'weather/App': {
    timeoutMs: 15000,
    forwardHeaders: ['accept-language'],
    serviceHeaders: { authorization: serviceCredential },
    fetch: (input, init) => env.WEATHER_SERVICE.fetch(input, init),
  },
})
```

You can also pass `{ services, fetch, resolveFetch }` to `bridgeServicePlugin` to configure runtime-wide custom `fetch` or dynamic per-service / per-request `resolveFetch` (such as Cloudflare Workers Service Bindings or Workers for Platforms). For pure WinterTC / Edge runtimes without Node built-ins, use the dedicated Edge entries (`@module-federation/bridge-react/ssr-edge`, `/service-edge`, `/server-edge`, or conditional `workerd`/`worker`/`edge-light` exports) and compose Web streams with `controller.processReadableStream(readableStream)`. Node entries (`/ssr-node`, `/service-node`, `/server`) continue using native `node:stream`, `node:crypto`, and `Buffer` directly.

`forwardHeaders` allows selected incoming business request headers into the serialized renderer request, for application loaders. Its default is an empty list. `serviceHeaders` authenticates the Host's HTTP request to the producer and is not passed to loaders as business headers. Install private policies from server-owned bootstrap configuration, not bundler runtime-plugin arguments. Node SSR bundles may also be downloadable. Neither credentials nor header forwarding policies belong in public discovery metadata.

Framework adapters may pass a synchronous function returning the same policy table, such as `bridgeServicePlugin(() => readServerPolicies(runtimeName))`. The function is stored during runtime initialization and called only after the resolved Snapshot identifies the current expose as Service, when preparing its HTTP provider. Ordinary exposes and preloading do not read it. Missing server context errors remain visible at Service consumption, while a registered empty table uses the default request policy. The function reads the current process's configuration for that runtime name, not another application's server memory or policies. This is deferred configuration lookup, not per-request authentication.

The browser plugin from `@module-federation/bridge-react/service` takes one same-origin ingress prefix, regardless of the number of Service exposes:

```ts
bridgeServicePlugin({
  ingressPath: '/_modern/mf/service/',
  services: { 'weather/App': { timeoutMs: 15000 } }
})
```

`services` is optional. By default the browser appends the encoded resolved module ID to the same-origin ingress prefix (such as `/_modern/mf/service/weather%2FApp`), and the ingress independently resolves the trusted remote's final Snapshot and forwards to the upstream producer without exposing `serviceHeaders` to browsers. For pure static CSR hosts without a server ingress, individual services or defaults may opt into `direct: true` (requiring Producer CORS and optional `credentials` / browser-safe `headers`) to call the Producer's `serviceBaseUrl + servicePath` directly. Browser-safe timeouts may be included in generated configuration, while `serviceHeaders` credentials remain server-only.

The Node plugin examines the current expose after manifest resolution, then supplies a lightweight factory through runtime-core's `beforeLoadRemote` hook. It neither fetches SSR output during module loading nor loads the Node container. Ordinary exposes still load the real entry. Both paths share factory execution hooks, `onLoad`, `afterLoadRemote`, namespace/default behavior, deferred bundler factories and provenance. No virtual container or error recovery represents a successful Service load.

Default Node asset preloading remains empty. Use loaded-first sharing, as Modern does, to avoid eager container discovery. The Service plugin diagnoses a resolved remote containing any Service expose under version-first configuration, including per-share strategies, because eager container discovery precedes expose selection. This works without a configured policy and leaves ordinary-only remotes unchanged. Snapshot plugins run before this diagnosis. A later custom `afterResolve` hook that replaces metadata must run before the Service plugin for shared discovery to see its result.

## HTTP producer

`createBridgeServiceHandler` from `/service-node` adapts a Web Request to a Response. Bind one actual producer renderer and its manifest build identity:

```ts
const handler = createBridgeServiceHandler({
  buildVersion: deploymentBuildVersion,
  authorize: authenticateEveryRequest,
  cache: { maxAgeMs: 60000 },
  render: info => producer.renderStream(info)
})
```

A framework coordinating SSR updates can call `handler(request, { work })`, where
`work.track(promise)` registers original producer work with that HTTP request and
returns the same promise. Both successful and rejected settlement release its
ownership. Rendering, snapshots, normalization and message pumping remain owned
after an abort race has ended the response. Framework-specific background work
must also register through `info.work`. This optional context stays on the server
and does not enter the request body, transcript cache key or response frames.
The producer supplies its own request owner when it runs in a separate process.

`authorize` executes before every cache lookup. `validate` optionally checks deployment-specific module and page constraints. A framework adapter loads the producer's real Node expose and supplies its existing manifest build identity. Configure a unique `MF_BUILD_VERSION` once for each paired browser/Node build. Core otherwise falls back to package version, which does not distinguish rebuilding the same package version. Deploy the manifest, provider artifacts and service together. The Host does not send an expected build or require equality with its discovery snapshot. A stable endpoint may switch deployment without notifying the Host.

Framework adapters attach `client: { name, expose, snapshot, dependencies }` to the render result. The response forwards this selected browser snapshot, and hydration loads that provider in a mount-owned consumer scope instead of evaluating the Host's stale client provider. Optional `client` messages supplement dependencies discovered while rendering the stream, before the affected HTML or data messages. The ready scope retains the live description. Within that scope the selected dependency snapshot also takes precedence over a producer's older configured or dynamically registered manifest URL. Keep versioned entries and chunks available while older responses can still reference them. Modern emits a content-addressed Service client entry for production builds.

`fetchBridgeService` rejects non-success responses with an ordinary Error carrying
an HTTP `status`. Error bodies and deployment version details are not forwarded.
Authorization and validation run before rendering and cache lookup. Service requests are
never automatically replayed.

A transparent ingress may set `forwardHttpErrors: true` to preserve an upstream
HTTP failure before a render result exists. This defaults to `false`, so normal
producer render failures remain HTTP 500. An active stream is terminated through
its existing error path rather than replaced with a new HTTP response.

Host and browser error frames preserve the HTTP status alongside a sanitized
message. A business HTTP 409 does not trigger generic `csr=1` recovery or replay.
It no longer represents an internal expected-build conflict. Service-internal SSR
dependencies use their owning application's update queue and request drain.
Development checks and production update APIs share this cache lifecycle, and
Node readiness never forces a browser reload or route revalidation.

The wire protocol remains `module-federation/bridge-ssr/producer/v1`. The first NDJSON message is `meta` with the selected client description, build identity, identifier prefix, hydration mode and CSS URLs, followed by `html`, `ready`, `update`, optional `client` updates and `done`. Generic complete providers retain their existing `data` mode. Modern only uses initial snapshots plus updates.

The producer alone frames HTML, isolates React scripts and determines readiness. React 19.2+ independent streams use its native queued Suspense marker so document completion does not abandon pending boundaries. React 18 output stays unchanged. Consumers decode and validate JSON messages without reparsing producer HTML. A JSON newline is the record separator, while newlines inside HTML remain escaped JSON content.

`fetchBridgeService(info, binding)` keeps its timeout active until validated EOF after done. The default timeout is 30 seconds. Unmounting and request aborts cancel HTTP reading and producer rendering. No local fallback is provided. Before or after metadata failure, the existing Bridge recovery policy applies, and explicit `csr=1` recovery bypasses Service requests and Service address validation.

## CSR mounts

The Host keeps the Service container empty from its first render and displays loading beside it. After commit it creates an independent receive session, requests the same-origin ingress and creates the browser provider. HTTP reading and waiting for hydration readiness run independently.

The existing receiver manages CSS, HTML insertion, initial snapshot, updates and completion. The existing `hydrateRemoteRoot` calls hydrate once when initial content and resources are ready. Reading continues for slow regions. Props updates, navigation and destroy retain the existing provider lifecycle. An initial SSR session is claimed rather than requested again. `noSSR` renders directly in the browser. A released session cannot deliver into a new mount.

The same-origin ingress must select upstreams from trusted configuration and validate source origin, module, page URL and bounded parameters. Forwarded business headers and upstream authentication are separate. When a pure static CSR Host has no backend server or gateway at all and the producer is publicly reachable, consumers may opt into `bridgeServicePlugin({ direct: true })` (or per-service `services: { 'weather/App': { direct: true } }`) paired with `cors` on `createBridgeServiceHandler` (`cors: ['https://csr-host.example']` or `cors: true`); same-origin server forwarding remains the recommended default. Nested application status, redirects and response headers do not automatically replace the Host response.

## Result cache and limits

Caching is disabled by default. `cache.maxAgeMs` is required when enabled and starts at successful completion. Defaults are 128 entries, 32 MiB retained transcripts and min(1 MiB, maxBytes) per entry in Node.js, and 64 entries, 4 MiB retained transcripts and min(512 KiB, maxBytes) per entry in Edge isolates (configurable via `maxEntries`, `maxBytes`, `maxEntryBytes`, or `runtime: 'node' | 'edge'`). Entries expire without extending on access and capacity uses LRU eviction. Exceeding one entry's limit stops recording while live rendering continues.

The exact serialized request is the cache key, including build identity, module, URL, basename, `memoryRoute`, props, user headers, instance identity, React prefix and nonce. Hits skip the renderer, loader and producer stream processing. The handler retains complete successful message sequences, including progressive ready and updates. This does not require a final snapshot. Failed, cancelled, truncated or illegal sequences are not saved. Replays have independent bytes and cancellation.

When `memoryRoute` is provided on a Service request, the HTTP boundary validates and forwards `entryPath` (starting with `/`), `initialEntries` (up to 256 entries with `/`-prefixed pathnames), integer `initialIndex` within bounds, JSON-serializable `initialState`, and `basename` (starting with `/`) to `render(info)`.

Responses use `Cache-Control: no-store`. That HTTP behavior is independent of the internal result cache. Cache hits do not replay the original data delays. Every-request authentication must precede the cache, and valid input or nonce must not be removed to manufacture hits.

Default limits are 3 MiB per serialized HTTP message and request body, 2 MiB per producer HTML frame and 4 MiB for each pending producer/transport queue. CSS/receiver readiness also retains the existing receiver budget and watchdog. These are individual queue and retained-record budgets, excluding React, parsing, socket buffers and concurrent requests. They are not a process-memory bound or full end-to-end backpressure. There is no request coalescing, distributed storage or proactive invalidation.

## Migration

Existing local Bridge providers and ordinary components need no Service configuration. Earlier experiments using dedicated loaders, manual module IDs, separate Service/browser protocols, hand-filled revisions or complete-snapshot Modern CSR recovery should migrate to function remotes, expose `servicePath`, one deployment `serviceBaseUrl` and progressive hydration. Per-Host Service maps now contain optional request policy instead of repeated producer URLs. The browser takes one same-origin ingress prefix instead of per-expose ingress URLs. Do not merge the older framework-specific Service engine alongside this implementation.
