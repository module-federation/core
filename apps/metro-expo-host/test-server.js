// Expo Go's manifest resolves main to index.js. Native launches can also
// reach that entry through Expo's virtual Metro route.
const HOST_ENTRY_PATHS = [
  '/index.bundle',
  '/.expo/.virtual-metro-entry.bundle',
];

function requestKey(method, pathname, searchParams) {
  if (!HOST_ENTRY_PATHS.includes(pathname)) return pathname;

  // Metro defaults to running the entry and accepts true/1 for boolean flags.
  // Keep probes and split requests visible to the pre-launch warmup check.
  const enabled = (name) => ['true', '1'].includes(searchParams.get(name));
  if (
    method !== 'GET' ||
    enabled('modulesOnly') ||
    (searchParams.has('runModule') && !enabled('runModule')) ||
    searchParams.get('bundleEntry')
  ) {
    return `non-entry ${pathname}`;
  }
  return pathname;
}

// Fixture-only transport evidence. A fresh Metro process owns a fresh map;
// there is intentionally no endpoint that resets or fabricates request counts.
function withRequestCounts(config) {
  const enhance = config.server.enhanceMiddleware;
  const counts = new Map();
  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware;
    return (request, response, fallthrough) => {
      const { pathname, searchParams } = new URL(
        request.url,
        'http://127.0.0.1',
      );
      if (pathname === '/__mf_e2e__/requests') {
        if (request.method !== 'GET') {
          response.statusCode = 405;
          response.end('Request counts are read-only.');
          return;
        }
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(Object.fromEntries(counts)));
        return;
      }
      if (pathname.endsWith('.bundle') || pathname === '/mf-manifest.json') {
        const key = requestKey(request.method, pathname, searchParams);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return next(request, response, fallthrough);
    };
  };
  return config;
}

module.exports = { HOST_ENTRY_PATHS, withRequestCounts };
