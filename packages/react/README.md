# `@module-federation/react`

Modern, router-agnostic Module Federation runtime and React 18/19 primitives for:

- Unified remote consumption (`createReactRemote`, `<ReactRemote>`, `createReactRemoteFactory`, `<BridgeRouterProvider>`)
- Producer application bridging (`createBridgeComponent`, `useBridgeRouter`)
- Framework-agnostic bidirectional route synchronization (`useBridgeNavigationSync`, `<BridgeRouterSync>`, `connectBridgeRouter`, `createBridgeRouterConnector`, `createBrowserNavigation`, `inferBasenameFromSplat`, `resolveInitialBridgeLocation`)
- Streaming SSR composition (`@module-federation/react/ssr`, `@module-federation/react/server`)
- Service App HTTP SSR & same-origin proxy (`@module-federation/react/service`, `@module-federation/react/service/edge`, `@module-federation/react/service/plugin`)
- React Server Components over Service Apps (`@module-federation/react/rsc-server`, `@module-federation/react/rsc-client`)
- Zero-React data loader & early prefetch primitives (`@module-federation/react/data-loader`, `@module-federation/react/prefetch`)

## Key Design Principles

- **React 18 & 19 isomorphic**: uses `react-dom/client` (`createRoot` / `hydrateRoot`) and Web Streams (`ReadableStream` / `TransformStream`). No `/v18`, `/v19`, or legacy React 16/17 entrypoints.
- **Zero router / framework lock-in**: zero dependencies on `react-router*`, `@tanstack/*`, `@modern-js/*`, or `@module-federation/bridge-react`. Never triggers build-time `enableBridgeRouter` alias rewriting.
- **WinterTC Edge native**: dedicated `workerd` / `worker` / `edge-light` conditional exports with zero `node:*` or `Buffer` dependencies.

---

## Subpath Exports

| Subpath                                   | Purpose                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `@module-federation/react`                | Main consumer & provider APIs + universal routing/navigation primitives (conditional `workerd`/`worker`/`edge-light`, `node`, browser) |
| `@module-federation/react/ssr`            | Streaming SSR compositor & `BridgeSSRContext`                                                                                          |
| `@module-federation/react/server`         | Server-only `createBridgeComponent` (conditional Node / Edge)                                                                          |
| `@module-federation/react/service`        | Service App runtime, handler & same-origin proxy (conditional Node / Edge / Browser)                                                   |
| `@module-federation/react/service/edge`   | Explicit WinterTC Edge Service App entrypoint                                                                                          |
| `@module-federation/react/service/plugin` | Service App MF runtime plugin (conditional Node+Edge / Browser)                                                                        |
| `@module-federation/react/rsc-server`     | RSC Service provider helper                                                                                                            |
| `@module-federation/react/rsc-client`     | RSC Service client helper                                                                                                              |
| `@module-federation/react/data-loader`    | Zero-dependency `defineDataLoader` primitive                                                                                           |
| `@module-federation/react/prefetch`       | Zero-React `prefetch` & `prefetchPlugin`                                                                                               |
| `@module-federation/react/plugin`         | Bridge runtime plugin                                                                                                                  |

---

## Integration Guide (4 Modes)

### 1. Router-Free Plain Component / App

```tsx
// Producer
import { createBridgeComponent } from '@module-federation/react';

function Widget({ title }: { title: string }) {
  return <div>{title}</div>;
}

export default createBridgeComponent({ rootComponent: Widget });
```

```tsx
// Consumer
import { loadRemote } from '@module-federation/enhanced/runtime';
import { createReactRemote } from '@module-federation/react';

const RemoteWidget = createReactRemote(() => loadRemote('remote/Widget'));

export function Page() {
  return <RemoteWidget title="Hello" />;
}
```

### 2. Bare React + React Router (v6 / v7) — No Meta-Framework

#### Minimal Host (built-in `createBrowserNavigation()`)

```tsx
import { loadRemote } from '@module-federation/enhanced/runtime';
import { createReactRemote } from '@module-federation/react';

const ShopApp = createReactRemote(() => loadRemote('shop/App'), {
  basename: '/shop',
});
```

#### Deep Host-Remote React Router Sync (SPA transitions + automatic splat `basename`)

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

### 3. TanStack Router

```tsx
// Host
import { useParams, useRouter } from '@tanstack/react-router';
import { BridgeRouterProvider, createReactRemote } from '@module-federation/react';

const RemoteShop = createReactRemote(() => loadRemote('shop/App'));

function ShopRoute() {
  const router = useRouter();
  const { _splat } = useParams({ strict: false });

  return (
    <BridgeRouterProvider value={{ router, splat: _splat }}>
      <RemoteShop />
    </BridgeRouterProvider>
  );
}
```

```tsx
// Producer
import { useEffect, useMemo } from 'react';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { connectBridgeRouter, createBridgeComponent, useBridgeRouter } from '@module-federation/react';

function TanStackShopApp() {
  const bridge = useBridgeRouter();
  const router = useMemo(() => createRouter({ routeTree, basepath: bridge?.routerBasename }), [bridge?.routerBasename]);

  useEffect(() => {
    if (!bridge?.navigation) return;
    const connection = connectBridgeRouter(router, {
      navigation: bridge.navigation,
      basename: bridge.routerBasename,
    });
    return () => connection.dispose();
  }, [router, bridge?.navigation, bridge?.routerBasename]);

  return <RouterProvider router={router} />;
}

export default createBridgeComponent({ rootComponent: TanStackShopApp });
```

### 4. Meta-Framework Adapter (Modern.js, TanStack Start, etc.)

Meta-frameworks only supply a thin `useHostRouter` hook; `autoInject`, `inferBasename`, `memoryRoute` isolation, and browser fallback are all handled by `@module-federation/react`:

```tsx
import { createReactRemoteFactory } from '@module-federation/react';

export const { createReactRemote, ReactRemote } = createReactRemoteFactory({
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

- **Stable `bridge-react` 2.9.x users**: `@module-federation/bridge-react` remains maintained for React 16 / 17, React Router v5, and existing CSR setups relying on build-time `bridge.enableBridgeRouter` alias rewriting. Migrate when upgrading to React 18 / 19 and adopting unified `createReactRemote` consumption, router-agnostic routing (TanStack Router, explicit React Router v6/v7 wiring), Streaming SSR, or Service Apps.
- **Integration-branch preview users**: Experimental unified consumer, `/base`, `/ssr`, `/server*`, `/service*`, and `/rsc-*` surfaces previously previewed on `bridge-react` have moved permanently to `@module-federation/react`.
- **Key non-trivial changes beyond import paths**:
  1. Remove build-time `bridge.enableBridgeRouter` alias expectations and enable `manifest: { collectBridgeMetadata: true }` on producers so `mf-manifest.json` marks `render: 'bridge'`.
  2. In routed producers, read `useBridgeRouter()` explicitly to forward `routerBasename`, switch to `MemoryRouter` when `normalizedMemoryRoute` is present, and mount `<BridgeRouterSync>` or `connectBridgeRouter`.
  3. In routed hosts without a meta-framework wrapper, wrap the mount route in `<BridgeRouterProvider>` (or pass `basename` directly to `createReactRemote`), and update `createRemoteAppComponent` options (`loader` -> `remote`, `export` -> `exportName`, `fallback` -> `({ error, retry }) => ReactNode`).

See the full bilingual migration guide in the official documentation:

- English: [`apps/website-new/docs/en/guide/bridge/react/migration.mdx`](../../apps/website-new/docs/en/guide/bridge/react/migration.mdx) (`https://module-federation.io/guide/bridge/react/migration.html`)
- 简体中文: [`apps/website-new/docs/zh/guide/bridge/react/migration.mdx`](../../apps/website-new/docs/zh/guide/bridge/react/migration.mdx) (`https://module-federation.io/zh/guide/bridge/react/migration.html`)
