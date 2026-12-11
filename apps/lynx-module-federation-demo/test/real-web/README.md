# Lynx Web E2E

`run.mjs` mounts the official Rspeedy `main.web.bundle` in the public
`@lynx-js/web-core` `<lynx-view>` client at a mobile viewport. It serves the
Catalog and Activity artifacts over HTTP. It checks compiled imports, runtime
loading, background singleton state, an Activity entry retry, and a remote
worklet. It closes the browser and server on success or failure.

Chromium is the default. Set `LYNX_WEB_E2E_BROWSER` to `chromium`, `firefox`,
or `webkit` to run the same checks in another browser. Install that browser
with `pnpm --filter lynx-module-federation-demo exec playwright install --with-deps <browser>`
before running `e2e:web` (or `node test/real-web/run.mjs` with existing artifacts).
All browsers use the same viewport and federation assertions. Chromium uses
mobile emulation and touch input. Firefox and WebKit use desktop pointer
input, which emits the DOM click events that Lynx maps to tap handlers;
Firefox does not support Playwright's mobile emulation option. The harness
waits for the host's background runtime to enable the load button before
interacting with it.
Set `LYNX_WEB_E2E_EXECUTABLE_PATH` to use an existing browser installation;
otherwise Playwright selects its matching downloaded browser.

Expected artifacts:

- `dist/host-web/main.web.bundle`
- `dist/catalog-web/main.web.bundle`
- `dist/remote-web/mf-manifest.json`
- `dist/remote-web/catalog.web.lynx.bundle`
- `dist/remote-web/activity/mf-manifest.json`
- `dist/remote-web/activity/activity.web.lynx.bundle`

Override them with `LYNX_HOST_WEB_BUNDLE`, `LYNX_CATALOG_WEB_BUNDLE`,
`LYNX_REMOTE_MANIFEST`, and `LYNX_REMOTE_WEB_BUNDLE`. A failed run writes
`test/real-web/artifacts/failure.png`. Set `LYNX_WEB_E2E_SCREENSHOT` to
use another path.
