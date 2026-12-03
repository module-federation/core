// Fixture-only transport evidence. A fresh Metro process owns a fresh map;
// there is intentionally no endpoint that resets or fabricates request counts.
function withRequestCounts(config) {
  const enhance = config.server.enhanceMiddleware;
  const counts = new Map();
  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware;
    return (request, response, fallthrough) => {
      const { pathname } = new URL(request.url, 'http://127.0.0.1');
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
        counts.set(pathname, (counts.get(pathname) ?? 0) + 1);
      }
      return next(request, response, fallthrough);
    };
  };
  return config;
}

module.exports = { withRequestCounts };
