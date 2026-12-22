// Test-only fault injection on the actual remote's HTTP transport.
function withFailureControl(config) {
  const enhance = config.server.enhanceMiddleware;
  let armed = false;
  let rejected = 0;
  let requests = 0;

  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware;
    return (request, response, fallthrough) => {
      const url = new URL(request.url, 'http://127.0.0.1:8082');
      if (url.pathname === '/__mf_e2e__/retry') {
        if (request.method === 'POST') armed = true;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ armed, rejected, requests }));
        return;
      }
      if (/\/Retry\.bundle$/.test(url.pathname)) {
        requests += 1;
        if (armed) {
          armed = false;
          rejected += 1;
          response.statusCode = 503;
          response.setHeader('Content-Type', 'application/json');
          response.end(
            JSON.stringify({
              message: 'Expected Expo E2E transient remote failure',
            }),
          );
          return;
        }
      }
      return next(request, response, fallthrough);
    };
  };
  return config;
}

module.exports = { withFailureControl };
