import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { buildManifestValidationScript } from './run-modern-e2e.mjs';

async function serve(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function validate(t, urls, options) {
  const child = spawn(
    process.execPath,
    ['-e', buildManifestValidationScript(urls, options)],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const finished = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
    await finished;
  });
  const [code, signal] = await finished;
  return { code, signal, stderr };
}

test(
  'waits through HTTP 200 fallback pages until the manifest is JSON',
  { timeout: 5000 },
  async (t) => {
    let requests = 0;
    const base = await serve(t, (_request, response) => {
      requests += 1;
      response.setHeader(
        'content-type',
        requests < 3 ? 'text/html' : 'application/json',
      );
      response.end(
        requests < 3
          ? '<html>Starting application</html>'
          : '{"name":"dynamic_remote"}',
      );
    });
    const result = await validate(t, [`${base}/mf-manifest.json`], {
      timeoutMs: 2000,
      pollIntervalMs: 10,
    });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(requests, 3);
  },
);

test(
  'requires an OK response even when the error body is JSON',
  { timeout: 5000 },
  async (t) => {
    let requests = 0;
    const base = await serve(t, (_request, response) => {
      requests += 1;
      response.statusCode = requests === 1 ? 503 : 200;
      response.end('{"name":"remote"}');
    });
    const result = await validate(t, [`${base}/mf-manifest.json`], {
      timeoutMs: 2000,
      pollIntervalMs: 10,
    });

    assert.equal(result.code, 0, result.stderr);
    assert.equal(requests, 2);
  },
);

test(
  'checks every manifest and preserves the existing JSON parse contract',
  { timeout: 5000 },
  async (t) => {
    const requests = new Map();
    const bodies = {
      '/object': '{}',
      '/array': '[]',
      '/scalar': '1',
      '/null': 'null',
    };
    const base = await serve(t, (request, response) => {
      requests.set(request.url, (requests.get(request.url) ?? 0) + 1);
      response.end(bodies[request.url]);
    });
    const result = await validate(
      t,
      Object.keys(bodies).map((path) => base + path),
      {
        timeoutMs: 2000,
        pollIntervalMs: 10,
      },
    );

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual([...requests.values()], [1, 1, 1, 1]);
  },
);

test(
  'fails at the deadline with bounded URL/status/body diagnostics for HTML',
  { timeout: 5000 },
  async (t) => {
    const base = await serve(t, (_request, response) => {
      response.setHeader('content-type', 'text/html');
      response.end(
        '<html>\n  Permanent fallback ' + 'x'.repeat(5000) + '</html>',
      );
    });
    const url = `${base}/mf-manifest.json`;
    const result = await validate(t, [url], {
      timeoutMs: 1000,
      pollIntervalMs: 10,
    });

    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(url));
    assert.ok(result.stderr.includes('1000ms'));
    assert.match(result.stderr, /\b200\b/);
    assert.match(result.stderr, /invalid JSON/i);
    assert.ok(result.stderr.includes('text/html'));
    assert.ok(result.stderr.includes('Permanent fallback'));
    assert.ok(result.stderr.length < 1500, result.stderr.length);
  },
);

test(
  'keeps malformed JSON and non-OK JSON responses failing',
  { timeout: 5000 },
  async (t) => {
    const base = await serve(t, (request, response) => {
      response.setHeader('content-type', 'application/json');
      response.statusCode = request.url === '/unavailable' ? 503 : 200;
      response.end(request.url === '/unavailable' ? '{}' : '{"name":');
    });
    const invalid = await validate(t, [`${base}/invalid`], {
      timeoutMs: 1000,
      pollIntervalMs: 10,
    });
    const unavailable = await validate(t, [`${base}/unavailable`], {
      timeoutMs: 1000,
      pollIntervalMs: 10,
    });

    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /\b200\b/);
    assert.match(invalid.stderr, /invalid JSON/i);
    assert.equal(unavailable.code, 1);
    assert.match(unavailable.stderr, /\b503\b/);
  },
);

test(
  'bounds a response body that never finishes',
  { timeout: 5000 },
  async (t) => {
    const base = await serve(t, (_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.write('{"name":');
    });
    const result = await validate(t, [`${base}/mf-manifest.json`], {
      timeoutMs: 1000,
      pollIntervalMs: 10,
    });

    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('1000ms'));
    assert.match(result.stderr, /\b200\b/);
    assert.ok(result.stderr.includes('application/json'));
  },
);

test('rejects an unbounded or invalid readiness configuration', () => {
  for (const timeoutMs of [0, -1, Infinity, NaN, 1.5]) {
    assert.throws(
      () => buildManifestValidationScript([], { timeoutMs }),
      /timeout/,
    );
  }
  for (const pollIntervalMs of [-1, Infinity, NaN, 1.5]) {
    assert.throws(
      () => buildManifestValidationScript([], { pollIntervalMs }),
      /interval/,
    );
  }
});

test(
  'retains the last response diagnostic if the following request stalls',
  { timeout: 5000 },
  async (t) => {
    let requests = 0;
    const base = await serve(t, (_request, response) => {
      requests += 1;
      if (requests === 1) {
        response.setHeader('content-type', 'text/html');
        response.end('<html>Starting application</html>');
      }
    });
    const result = await validate(t, [`${base}/mf-manifest.json`], {
      timeoutMs: 1000,
      pollIntervalMs: 10,
    });

    assert.equal(result.code, 1);
    assert.equal(requests, 2);
    assert.ok(result.stderr.includes('1000ms'));
    assert.match(result.stderr, /\b200\b/);
    assert.match(result.stderr, /invalid JSON/i);
    assert.ok(result.stderr.includes('text/html'));
    assert.ok(result.stderr.includes('<html>Starting application</html>'));
  },
);
