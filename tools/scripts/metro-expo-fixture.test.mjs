import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  withFailureControl,
} = require('../../apps/metro-expo-remote/test-server.js');

test('Expo fixture fails exactly one armed Retry split request and preserves the existing middleware', async (t) => {
  let enhanced = false;
  const config = withFailureControl({
    server: {
      enhanceMiddleware(next) {
        enhanced = true;
        return (request, response) => {
          response.setHeader('X-Existing-Middleware', 'preserved');
          next(request, response);
        };
      },
    },
  });
  const middleware = config.server.enhanceMiddleware((_request, response) => {
    response.end('actual bundle handler');
  });
  const server = createServer(middleware);
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal(enhanced, true);

  const control = async (method = 'GET') => {
    const response = await fetch(`${origin}/__mf_e2e__/retry`, { method });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await control(), { armed: false, rejected: 0, requests: 0 });
  assert.equal((await control('POST')).armed, true);

  const unrelated = await fetch(`${origin}/src/Card.bundle?platform=android`);
  assert.equal(unrelated.status, 200);
  assert.equal(unrelated.headers.get('X-Existing-Middleware'), 'preserved');
  assert.equal(await unrelated.text(), 'actual bundle handler');
  assert.equal((await control()).armed, true);

  const failed = await fetch(
    `${origin}/src/Retry.bundle?platform=android&dev=true`,
  );
  assert.equal(failed.status, 503);
  assert.match((await failed.json()).message, /Expected Expo E2E/);
  const retried = await fetch(
    `${origin}/src/Retry.bundle?platform=android&dev=true`,
  );
  assert.equal(retried.status, 200);
  assert.equal(await retried.text(), 'actual bundle handler');
  assert.deepEqual(await control(), { armed: false, rejected: 1, requests: 2 });
});
