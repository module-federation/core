import assert from 'node:assert/strict';
import { access, mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createArtifactServer } from '../support/artifact-server.mjs';

const testRoot = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testRoot, '../..');
const requireFromApp = createRequire(path.join(appRoot, 'package.json'));
const browserName = process.env.LYNX_WEB_E2E_BROWSER ?? 'chromium';
assert.ok(
  ['chromium', 'firefox', 'webkit'].includes(browserName),
  `Unsupported Lynx Web E2E browser: ${browserName}`,
);

const resolveFromApp = (specifier) =>
  path.dirname(requireFromApp.resolve(`${specifier}/package.json`));
const webCoreRoot = resolveFromApp('@lynx-js/web-core');
const requireFromWebCore = createRequire(
  path.join(webCoreRoot, 'package.json'),
);
const webElementsRoot = path.dirname(
  requireFromWebCore.resolve('@lynx-js/web-elements/package.json'),
);

const fromAppRoot = (value, fallback) =>
  path.resolve(appRoot, value ?? fallback);
const hostBundlePath = fromAppRoot(
  process.env.LYNX_HOST_WEB_BUNDLE,
  'dist/host-web/main.web.bundle',
);
const standaloneBundlePath = fromAppRoot(
  process.env.LYNX_CATALOG_WEB_BUNDLE,
  'dist/catalog-web/main.web.bundle',
);
const remoteManifestPath = fromAppRoot(
  process.env.LYNX_REMOTE_MANIFEST,
  'dist/remote-web/mf-manifest.json',
);
const remoteBundlePath = fromAppRoot(
  process.env.LYNX_REMOTE_WEB_BUNDLE,
  'dist/remote-web/catalog.web.lynx.bundle',
);
const hostOutputRoot = path.dirname(hostBundlePath);
const remoteOutputRoot = path.dirname(remoteManifestPath);
const activityEntryRoute = '/remote-web/activity/activity.web.lynx.bundle';
const activityBundlePath = path.join(
  remoteOutputRoot,
  'activity/activity.web.lynx.bundle',
);
const standaloneOutputRoot = path.dirname(standaloneBundlePath);
const screenshotPath = fromAppRoot(
  process.env.LYNX_WEB_E2E_SCREENSHOT,
  'test/real-web/artifacts/failure.png',
);
const readinessTimeout = Number(process.env.LYNX_WEB_E2E_TIMEOUT ?? 60_000);

const requiredArtifacts = [
  ['Rspeedy host web bundle', hostBundlePath],
  ['standalone Catalog web bundle', standaloneBundlePath],
  ['federation manifest', remoteManifestPath],
  ['federated Lynx web bundle', remoteBundlePath],
  [
    'Activity federation manifest',
    path.join(remoteOutputRoot, 'activity/mf-manifest.json'),
  ],
  ['Activity federation bundle', activityBundlePath],
];
for (const [name, file] of requiredArtifacts) {
  await assert.doesNotReject(
    access(file),
    `${name} is missing at ${file}; build the official Rspeedy demo first`,
  );
}

let rejectActivityEntry = true;
const artifactServer = await createArtifactServer({
  root: testRoot,
  routes: {
    [activityEntryRoute]: async (_request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      if (rejectActivityEntry) {
        rejectActivityEntry = false;
        response.writeHead(503).end('Activity is temporarily unavailable');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      response.end(await readFile(activityBundlePath));
    },
    '/dist/catalog-web/': standaloneOutputRoot,
    '/dist/host-web/': hostOutputRoot,
    '/dist/remote-web/': remoteOutputRoot,
    '/node_modules/@lynx-js/web-core/': webCoreRoot,
    '/node_modules/@lynx-js/web-elements/': webElementsRoot,
    '/remote-web/': remoteOutputRoot,
    '/test/real-web/': testRoot,
  },
});
const { origin: baseUrl, requests } = artifactServer;
const requestedPaths = () =>
  requests.map(({ path: requestPath }) => requestPath);

const playwrightEntry = requireFromApp.resolve('@playwright/test');
const playwrightModule = await import(pathToFileURL(playwrightEntry));
const browserType = (playwrightModule.default ?? playwrightModule)[browserName];
let browser;
let failurePage;

const close = async () => {
  await browser?.close();
  await artifactServer.close();
};

const onSignal = () => {
  close().finally(() => process.exit(130));
};
process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);

const poll = async (read, accept, label, timeout = readinessTimeout) => {
  const deadline = Date.now() + timeout;
  let value;
  let lastError;
  while (Date.now() < deadline) {
    try {
      value = await read();
      if (accept(value)) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(
    `${label} did not become ready; last value: ${JSON.stringify(value)}${
      lastError ? `; last error: ${lastError.message}` : ''
    }`,
  );
};

const text = (locator) => locator.textContent({ timeout: 1_000 });
const numberFrom = async (locator) => {
  const value = await text(locator);
  const match = value?.match(/-?\d+/);
  assert.ok(match, `Expected a numeric value in ${JSON.stringify(value)}`);
  return Number(match[0]);
};
const readCounts = (locators) => Promise.all(locators.map(numberFrom));
const allEqual = (values) => values.every((value) => value === values[0]);
const tap = async (locator) => {
  await locator.scrollIntoViewIfNeeded();
  // Lynx maps DOM click to tap; desktop engines use trusted pointer input.
  if (browserName === 'chromium') {
    await locator.tap();
  } else {
    await locator.click();
  }
};

const pageErrors = [];
const consoleErrors = [];
const consoleErrorDetails = [];
const describePageError = (error) => {
  const details = {
    name: error?.name,
    message: error?.message,
    stack: error?.stack,
    cause: error?.cause,
  };
  return JSON.stringify(details, (_key, value) =>
    value instanceof Error
      ? { name: value.name, message: value.message, stack: value.stack }
      : value,
  );
};
const observePage = (candidate, label) => {
  candidate.on('pageerror', (error) =>
    pageErrors.push(`${label}: ${describePageError(error)}`),
  );
  candidate.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(`${label}: ${message.text()}`);
      consoleErrorDetails.push(
        Promise.all(
          message
            .args()
            .map((argument) =>
              argument
                .evaluate((value) =>
                  typeof value === 'string'
                    ? { text: value }
                    : value instanceof Error
                      ? { error: value.message }
                      : null,
                )
                .catch(() => null),
            ),
        ).then((args) => ({
          label,
          text: message.text(),
          location: message.location(),
          args,
        })),
      );
    }
  });
};

try {
  browser = await browserType.launch({
    headless: true,
    executablePath: process.env.LYNX_WEB_E2E_EXECUTABLE_PATH,
    ...(browserName === 'chromium'
      ? { args: ['--disable-gpu', '--no-sandbox'] }
      : {}),
  });
  const context = await browser.newContext({
    deviceScaleFactor: 1,
    hasTouch: browserName === 'chromium',
    isMobile: browserName === 'chromium',
    viewport: { width: 430, height: 932 },
  });
  const hostPage = await context.newPage();
  failurePage = hostPage;
  observePage(hostPage, 'Orbit');

  await hostPage.goto(`${baseUrl}/`, {
    timeout: 60_000,
    waitUntil: 'domcontentloaded',
  });

  const activePage = hostPage.locator(
    '#orbit-lynx-view [part="page"]:not([l-disposed])',
  );
  await poll(
    () => activePage.count(),
    (count) => count === 1,
    'single active Lynx page',
  );
  const app = activePage.getByTestId('orbit-control-app');
  await app.waitFor({ state: 'visible', timeout: readinessTimeout });
  assert.equal(await app.count(), 1, 'the app must render exactly once');

  const initialRemoteLazyBundleRequests = requestedPaths().filter(
    (value) =>
      value.includes('/remote-web/lazy-bundle/') && value.endsWith('.bundle'),
  );
  assert.deepEqual(
    initialRemoteLazyBundleRequests,
    [],
    `remote UI loaded before Lynx initialized its DynamicComponent runtime: ${JSON.stringify(initialRemoteLazyBundleRequests)}`,
  );

  const loadRemotes = activePage.getByTestId('load-remotes');
  await poll(
    () => loadRemotes.getAttribute('accessibility-label'),
    (value) => value === 'Load remote catalog',
    'host background ready to load remote catalog',
  );
  await tap(loadRemotes);
  await activePage.getByTestId('load-error').waitFor({
    state: 'visible',
    timeout: readinessTimeout,
  });
  assert.deepEqual(
    requests
      .filter(({ path }) => path === activityEntryRoute)
      .map(({ status }) => status),
    [503],
  );
  await tap(loadRemotes);
  const ready = /ready|loaded|passed|success/i;
  await poll(
    async () => ({
      compiled: await text(activePage.getByTestId('import-status')),
      runtime: await text(activePage.getByTestId('runtime-status')),
      error: await activePage.getByTestId('load-error').allTextContents(),
    }),
    ({ compiled, runtime }) => ready.test(compiled) && ready.test(runtime),
    'federation retry',
  );

  const remoteCard = activePage.getByTestId('remote-card');
  await remoteCard.waitFor({ state: 'visible', timeout: readinessTimeout });
  assert.equal(await remoteCard.count(), 1, 'remote Card must render once');
  assert.equal(
    await remoteCard.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
    'rgb(239, 252, 246)',
    'remote CSS must be applied through the external Lynx bundle',
  );
  const remoteDetails = activePage.getByTestId('remote-details');
  await remoteDetails.waitFor({ state: 'visible', timeout: readinessTimeout });
  assert.equal(
    await remoteDetails.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
    'rgb(23, 33, 43)',
    'Details must retain its dark remote style',
  );
  await poll(
    () => text(activePage.getByTestId('activity-metadata')),
    (value) => value?.trim() === 'Nested federated module ready',
    'nested federated module render',
  );
  assert.equal(
    await app.evaluate((element) => getComputedStyle(element).backgroundColor),
    'rgb(244, 247, 248)',
    'remote CSS must not overwrite the host surface',
  );

  const singletonStatus = activePage.getByTestId('singleton-status');
  await poll(
    () => text(singletonStatus),
    (value) => /shared singleton verified/i.test(value ?? ''),
    'singleton identity proof',
  );

  const counts = [
    activePage.getByTestId('shared-host-count'),
    activePage.getByTestId('shared-card-count'),
    activePage.getByTestId('shared-details-count'),
    activePage.getByTestId('shared-activity-count'),
  ];
  const baseline = await poll(
    () => readCounts(counts),
    allEqual,
    'singleton counts',
  );
  assert.equal(
    baseline[0],
    3,
    'retry must apply the two startup mutations once',
  );

  await tap(activePage.getByTestId('increment-shared'));
  const incremented = await poll(
    () => readCounts(counts),
    (values) => allEqual(values) && values[0] > baseline[0],
    'shared singleton increment',
  );
  assert.ok(incremented[0] > baseline[0]);
  await poll(
    () => text(activePage.getByTestId('shared-last-source')),
    (value) => value?.trim() === 'catalog/Card',
    'remote singleton mutation source',
  );

  const filter = activePage.getByTestId('filter-runtime');
  assert.equal(await filter.getAttribute('data-active'), 'false');
  await tap(filter);
  await poll(
    () => filter.getAttribute('data-active'),
    (value) => value === 'true',
    'remote main-thread tap reached the background filter state',
  );
  await tap(activePage.getByTestId('nav-activity'));
  await tap(activePage.getByTestId('reset-feed'));
  await tap(activePage.getByTestId('nav-overview'));
  await poll(
    () => readCounts(counts),
    (values) => allEqual(values) && values[0] === 0,
    'shared singleton reset',
  );

  const modulesNav = activePage.getByTestId('nav-modules');
  await tap(modulesNav);
  await poll(
    async () => ({
      active: await modulesNav.getAttribute('data-active'),
      current: await modulesNav.getAttribute('aria-current'),
      selected: await modulesNav.getAttribute('aria-selected'),
    }),
    ({ active, current, selected }) =>
      active === 'true' || current === 'page' || selected === 'true',
    'modules navigation state',
  );

  await poll(
    () => Promise.resolve(requestedPaths()),
    (values) =>
      values.includes('/dist/remote-web/mf-manifest.json') ||
      values.includes('/remote-web/mf-manifest.json'),
    'manifest HTTP request',
  );
  assert.ok(
    requestedPaths().some((value) =>
      value.endsWith(`/${path.basename(remoteBundlePath)}`),
    ),
    `Remote bundle was not requested: ${JSON.stringify(requests)}`,
  );
  const lazyBundleRequests = requestedPaths().filter(
    (value) =>
      value.includes('/remote-web/') &&
      value.includes('/lazy-bundle/') &&
      value.endsWith('.bundle'),
  );
  assert.ok(requestedPaths().includes('/remote-web/activity/mf-manifest.json'));
  assert.deepEqual(
    requests
      .filter(({ path }) => path === activityEntryRoute)
      .map(({ status }) => status),
    [503, 200],
  );
  assert.equal(
    lazyBundleRequests.filter((value) =>
      value.includes('/remote-web/activity/'),
    ).length,
    2,
  );
  assert.equal(
    lazyBundleRequests.length,
    4,
    `each lazy exposure and its nested chunk should be fetched once: ${JSON.stringify(lazyBundleRequests)}`,
  );
  assert.equal(
    new Set(lazyBundleRequests).size,
    4,
    `split mode must fetch each exposure and nested chunk once: ${JSON.stringify(lazyBundleRequests)}`,
  );
  assert.ok(
    lazyBundleRequests.some((value) => value.includes('activity-metadata')),
    `nested activity bundle was not requested: ${JSON.stringify(lazyBundleRequests)}`,
  );
  const hostLazyBundleRequests = requestedPaths().filter(
    (value) =>
      value.includes('/dist/host-web/lazy-bundle/') &&
      value.endsWith('.bundle'),
  );
  for (const moduleName of ['federationState', 'staticCard']) {
    const moduleRequests = hostLazyBundleRequests.filter((value) =>
      value.includes(moduleName),
    );
    assert.equal(
      moduleRequests.length,
      1,
      `${moduleName} lazy bundle must be requested exactly once: ${JSON.stringify(hostLazyBundleRequests)}`,
    );
  }

  const hostLynxErrors = await hostPage.evaluate(
    () => globalThis.__LYNX_WEB_E2E__?.errors ?? [],
  );
  await hostPage.close();
  const standaloneRequestStart = requests.length;
  const catalogBrowserPage = await context.newPage();
  failurePage = catalogBrowserPage;
  observePage(catalogBrowserPage, 'Catalog');
  await catalogBrowserPage.goto(
    `${baseUrl}/?bundle=${encodeURIComponent('/dist/catalog-web/main.web.bundle')}`,
    { timeout: 60_000, waitUntil: 'domcontentloaded' },
  );

  const catalogPage = catalogBrowserPage.locator(
    '#orbit-lynx-view [part="page"]:not([l-disposed])',
  );
  await poll(
    () => catalogPage.count(),
    (count) => count === 1,
    'single active standalone Catalog page',
  );
  const catalog = catalogPage.getByTestId('catalog-standalone-app');
  await catalog.waitFor({ state: 'visible', timeout: readinessTimeout });
  await catalogPage
    .getByTestId('catalog-standalone-ready')
    .waitFor({ state: 'visible', timeout: readinessTimeout });
  for (const testId of [
    'remote-card',
    'remote-details',
    'remote-activity-feed',
  ]) {
    await catalogPage
      .getByTestId(testId)
      .waitFor({ state: 'visible', timeout: readinessTimeout });
  }
  await poll(
    () => text(catalogPage.getByTestId('activity-metadata')),
    (value) => value?.trim() === 'Nested federated module ready',
    'standalone nested module render',
  );

  const catalogCounts = [
    catalogPage.getByTestId('catalog-local-count'),
    catalogPage.getByTestId('shared-card-count'),
    catalogPage.getByTestId('shared-details-count'),
    catalogPage.getByTestId('shared-activity-count'),
  ];
  const catalogBaseline = await poll(
    () => readCounts(catalogCounts),
    allEqual,
    'standalone Catalog shared counts',
  );
  await tap(catalogPage.getByTestId('increment-shared'));
  await poll(
    () => readCounts(catalogCounts),
    (values) => allEqual(values) && values[0] > catalogBaseline[0],
    'standalone Catalog shared increment',
  );
  await poll(
    () => text(catalogPage.getByTestId('shared-last-source')),
    (value) => value?.trim() === 'catalog/Card',
    'standalone Catalog mutation source',
  );

  const standaloneRequests = requestedPaths().slice(standaloneRequestStart);
  assert.ok(
    standaloneRequests.includes('/dist/catalog-web/main.web.bundle'),
    `standalone Catalog entry was not requested: ${JSON.stringify(standaloneRequests)}`,
  );
  assert.ok(
    !standaloneRequests.some(
      (value) =>
        value.includes('mf-manifest.json') ||
        value.includes('/remote-web/lazy-bundle/') ||
        value.endsWith(`/${path.basename(remoteBundlePath)}`),
    ),
    `standalone direct imports unexpectedly used federation transport: ${JSON.stringify(standaloneRequests)}`,
  );

  const catalogLynxErrors = await catalogBrowserPage.evaluate(
    () => globalThis.__LYNX_WEB_E2E__?.errors ?? [],
  );
  const lynxErrors = [...hostLynxErrors, ...catalogLynxErrors];
  assert.deepEqual(
    lynxErrors,
    [],
    `lynx-view errors: ${lynxErrors.join('\n')}`,
  );
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('\n')}`);
  assert.deepEqual(
    (await Promise.all(consoleErrorDetails)).filter(
      ({ label, text, location, args }) => {
        const failedEntryUrl = `${baseUrl}${activityEntryRoute}`;
        const expectedDecodeError =
          label === 'Orbit' &&
          args.length === 2 &&
          args[0]?.text === `Error decoding bundle ${failedEntryUrl}:` &&
          args[1]?.error === 'Failed to fetch template: Service Unavailable';
        const expectedResourceError =
          label === 'Orbit' &&
          location.url === failedEntryUrl &&
          text ===
            'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';
        return !expectedDecodeError && !expectedResourceError;
      },
    ),
    [],
    `console errors: ${consoleErrors.join('\n')}`,
  );

  process.stdout.write(
    `Real Lynx Web E2E passed in ${browserName} for Orbit and standalone Catalog at ${baseUrl} (${requests.length} requests)\n`,
  );
} catch (error) {
  const frameDiagnostics = failurePage
    ? await Promise.all(
        failurePage.frames().map(async (frame) => {
          try {
            return await frame.evaluate(() => ({
              processEvalResultHosts: Object.keys(
                globalThis.processEvalResultByHost ?? {},
              ),
              url: location.href,
            }));
          } catch (frameError) {
            return {
              error:
                frameError instanceof Error
                  ? frameError.message
                  : String(frameError),
              url: frame.url(),
            };
          }
        }),
      )
    : [];
  if (failurePage) {
    await mkdir(path.dirname(screenshotPath), { recursive: true });
    await failurePage.screenshot({ path: screenshotPath, fullPage: true });
  }
  throw new Error(
    [
      error instanceof Error ? error.message : String(error),
      `Failure screenshot: ${screenshotPath}`,
      `Page errors: ${JSON.stringify(pageErrors)}`,
      `Console errors: ${JSON.stringify(consoleErrors)}`,
      `Frame diagnostics: ${JSON.stringify(frameDiagnostics)}`,
      `Requests: ${JSON.stringify(requests)}`,
    ].join('\n'),
    { cause: error },
  );
} finally {
  process.removeListener('SIGINT', onSignal);
  process.removeListener('SIGTERM', onSignal);
  await close();
}
