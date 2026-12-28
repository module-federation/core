# `@module-federation/react`

Modern, router-agnostic Module Federation runtime and React 18/19 primitives for Node `>= 20.19.0` (Node `>= 22 LTS` recommended for production Service App SSR servers):

- Unified Component + Bridge kernel (`createReactRemote`, `<ReactRemote>`, `createReactRemoteFactory`, `<BridgeRouterProvider>`) with inline rendering for plain React components (zero extra wrapper DOM, shared host React Context, exact Props inference, zero routing listeners), automatic Bridge container lifecycles, `ssr: false`, and `App.prefetch(...)` / `factory.prefetch(...)`
- Producer application bridging (`createBridgeComponent`, `useBridgeRouter`)
- Framework-agnostic bidirectional route synchronization (`useBridgeNavigationSync`, `<BridgeRouterSync>`, `connectBridgeRouter`, `createBrowserNavigation`, `inferBasenameFromSplat`, `resolveInitialBridgeLocation`)
- Pure-memory pluggable Service App hydration & prefetch (`serviceApp()` from `@module-federation/react/service`, or instance-scoped `@module-federation/react/service/plugin`) — **0 B** when unused, **0** extra async chunks when enabled, zero `globalThis` capability registries
- Streaming SSR composition (`@module-federation/react/ssr`, `@module-federation/react/server`)
- React Server Components over Service Apps (`@module-federation/react/rsc-server`, `@module-federation/react/rsc-client`)
- Zero-React, zero-Service data loader & early prefetch primitives (`@module-federation/react/data-loader`, `@module-federation/react/prefetch`)

## Key Design Principles

- **Node 20.19+ & React 18/19 native**: uses `react-dom/client` (`createRoot` / `hydrateRoot`), native `exports` resolution, and global WinterTC Web Streams (`ReadableStream` / `TransformStream` / `fetch`). No `/v18`, `/v19`, `node10` `typesVersions`, or legacy React 16/17 entrypoints.
- **Zero router / framework lock-in**: zero dependencies on `react-router*`, `@tanstack/*`, `@modern-js/*`, or `@module-federation/bridge-react`. Never triggers build-time `enableBridgeRouter` alias rewriting.
- **Zero top-level side effects & pure tree-shaking**: legacy v2 `createLazyComponent`, `autoFetchDataPlugin`, and global LRU `cache` are removed; `createContext` calls are pure-annotated and prefetch caches are lazily allocated inside component/factory closures or `FederationHost` instance slots.
- **WinterTC Edge native**: dedicated `workerd` / `worker` / `edge-light` conditional exports with zero `node:*` or `Buffer` dependencies.

---

## Subpath Exports

| Subpath                                   | Purpose                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@module-federation/react`                | Unified Component + Bridge consumer & provider APIs + universal routing primitives (conditional `workerd`/`worker`/`edge-light`, `node`, browser; zero Service code)                                                             |
| `@module-federation/react/ssr`            | Streaming SSR compositor & `BridgeSSRContext`                                                                                                                                                                                    |
| `@module-federation/react/server`         | Server-only `createBridgeComponent` (conditional Node / Edge)                                                                                                                                                                    |
| `@module-federation/react/service`        | Pure-memory `serviceApp()` plugin & browser prefetch helpers (browser entry excludes server-only `proxy`); Node/Edge server entries expose `createBridgeServiceHandler`, `createBridgeServiceProxyHandler`, `fetchBridgeService` |
| `@module-federation/react/service/edge`   | Explicit WinterTC Edge Service App entrypoint                                                                                                                                                                                    |
| `@module-federation/react/service/plugin` | Service App MF runtime plugin (attaches Service adapter to `FederationHost` non-enumerable instance slot in browsers; conditional Node+Edge / Browser)                                                                           |
| `@module-federation/react/rsc-server`     | RSC Service provider helper                                                                                                                                                                                                      |
| `@module-federation/react/rsc-client`     | RSC Service client helper                                                                                                                                                                                                        |
| `@module-federation/react/data-loader`    | Zero-dependency `defineDataLoader` primitive                                                                                                                                                                                     |
| `@module-federation/react/prefetch`       | Zero-React, zero-Service `prefetch` & `prefetchPlugin`                                                                                                                                                                           |
| `@module-federation/react/plugin`         | Bridge runtime plugin                                                                                                                                                                                                            |

---

## Integration Guide

### 1. Unified Plain Component & Bridge Consumption

```tsx
// Consumer: works polymorphically for both plain React components (inline, shared Context,
// zero extra wrapper DOM) and createBridgeComponent sub-apps (isolated Root + routing sync).
import { loadRemote } from '@module-federation/enhanced/runtime';
import { createReactRemote } from '@module-federation/react';

const RemoteCard = createReactRemote(() => loadRemote('remote/Card'), {
  ssr: false,
});

export function Page() {
  return <RemoteCard title="Hello" />;
}
```

### 2. Opt-In Pure-Memory Service App Plugin (`serviceApp()`)

```tsx
import { loadRemote } from '@module-federation/enhanced/runtime';
import { createReactRemote, createReactRemoteFactory } from '@module-federation/react';
import { serviceApp } from '@module-federation/react/service';

// Component-scoped closure plugin + App.prefetch()
const WeatherApp = createReactRemote(() => loadRemote('weather/App'), {
  id: 'weather/App',
  basename: '/weather',
  plugins: [serviceApp({ ingressPath: '/_modern/mf/service' })],
});

WeatherApp.prefetch({ props: { city: 'Tokyo' } });

// Factory-scoped closure sharing plugins & lazy consume-once prefetch cache
const mf = createReactRemoteFactory({
  plugins: [serviceApp({ ingressPath: '/_modern/mf/service' })],
});

mf.prefetch({ id: 'weather/App', basename: '/weather' });
```

### 3. Bare React + React Router (v6 / v7)

```tsx
// Host (e.g. inside <Route path="/shop/*" element={<ShopRoute />} />)
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { loadRemote } from '@module-federation/enhanced/runtime';
import { BridgeRouterProvider, createReactRemote } from '@module-federation/react';

const RemoteShop = createReactRemote(() => loadRemote('shop/App'));

export function ShopRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams();

  return (
    <BridgeRouterProvider value={{ location, navigate, splat: params['*'] }}>
      <RemoteShop />
    </BridgeRouterProvider>
  );
}
```

```tsx
// Producer (no build-time alias magic needed)
import { BrowserRouter, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { BridgeRouterSync, createBridgeComponent, useBridgeRouter } from '@module-federation/react';

function SyncWithHost() {
  const location = useLocation();
  const navigate = useNavigate();
  return <BridgeRouterSync location={location} navigate={navigate} />;
}

function ShopApp() {
  const bridge = useBridgeRouter();

  if (bridge?.normalizedMemoryRoute) {
    return (
      <MemoryRouter basename={bridge.routerBasename} initialEntries={bridge.normalizedMemoryRoute.initialEntries} initialIndex={bridge.normalizedMemoryRoute.initialIndex}>
        <ShopRoutes />
      </MemoryRouter>
    );
  }

  return (
    <BrowserRouter basename={bridge?.routerBasename}>
      <SyncWithHost />
      <ShopRoutes />
    </BrowserRouter>
  );
}

export default createBridgeComponent({ rootComponent: ShopApp });
```

### 4. TanStack Router & Meta-Framework Adapter

```tsx
import { createReactRemoteFactory } from '@module-federation/react';

export const { createReactRemote, ReactRemote, prefetch } = createReactRemoteFactory({
  getInstance: () => getActiveFederationInstance(),
  useHostRouter: ({ inferBasename, hasMemoryRoute }) => {
    const router = useOptionalFrameworkRouter();
    if (!router) return null; // Automatically falls back to createBrowserNavigation()
    return {
      location: router.location,
      navigate: router.navigate,
      routerBasename: router.basepath,
      basename: inferBasename && !hasMemoryRoute ? router.matchedBase : undefined,
    };
  },
});
```

---

## Migrating from `@module-federation/bridge-react`

See the full bilingual migration guide in the official documentation:

- English: [`apps/website-new/docs/en/guide/bridge/react/migration.mdx`](../../apps/website-new/docs/en/guide/bridge/react/migration.mdx) (`https://module-federation.io/guide/bridge/react/migration.html`)
- 简体中文: [`apps/website-new/docs/zh/guide/bridge/react/migration.mdx`](../../apps/website-new/docs/zh/guide/bridge/react/migration.mdx) (`https://module-federation.io/zh/guide/bridge/react/migration.html`)
