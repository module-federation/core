import { afterAll, beforeAll, describe, expect, it } from '@rstest/core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const packageRoot = path.resolve(__dirname, '..');
const installedIndex = '<title>installed assets</title>';
const customIndex = '<title>custom assets</title>';

// Prints what an application receives for the UI root and for a static asset.
const consumerBody = `
const handlers = new Map();
const [distDir] = process.argv.slice(2);
createTreeshakeFrontendAdapter(distDir ? { distDir } : undefined).register({
  get: (route, handler) => handlers.set(route, handler),
});
const request = async (requestPath) => {
  const response = await handlers.get('/tree-shaking/*')({
    req: { path: requestPath },
    text: (body, status) => new Response(body, { status }),
  });
  return { status: response.status, body: await response.text() };
};
(async () => {
  const index = await request('/tree-shaking/');
  const asset = await request('/tree-shaking/asset.js');
  console.log(JSON.stringify({ index, asset }));
})();
`;

const consumers = {
  'consumer.mjs': `import { createTreeshakeFrontendAdapter } from '@module-federation/treeshake-frontend/adapter';${consumerBody}`,
  'consumer.cjs': `const { createTreeshakeFrontendAdapter } = require('@module-federation/treeshake-frontend/adapter');${consumerBody}`,
};

let consumerRoot: string;
let customDist: string;

const writeAssets = (dir: string, index: string, asset: string) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), index);
  fs.writeFileSync(path.join(dir, 'asset.js'), asset);
};

const runConsumer = (file: string, ...args: string[]) =>
  JSON.parse(
    execFileSync(process.execPath, [path.join(consumerRoot, file), ...args], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
    }),
  );

beforeAll(() => {
  // The space checks that module URLs are decoded into file paths.
  consumerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'treeshake adapter-'));
  customDist = path.join(consumerRoot, 'custom');
  const installedRoot = path.join(
    consumerRoot,
    'node_modules/@module-federation/treeshake-frontend',
  );
  fs.mkdirSync(installedRoot, { recursive: true });
  fs.copyFileSync(
    path.join(packageRoot, 'package.json'),
    path.join(installedRoot, 'package.json'),
  );
  fs.cpSync(
    path.join(packageRoot, 'dist/adapter'),
    path.join(installedRoot, 'dist/adapter'),
    { recursive: true },
  );
  writeAssets(path.join(installedRoot, 'dist'), installedIndex, 'installed');
  writeAssets(customDist, customIndex, 'custom');
  for (const [file, source] of Object.entries(consumers)) {
    fs.writeFileSync(path.join(consumerRoot, file), source);
  }
});

afterAll(() => {
  if (consumerRoot) fs.rmSync(consumerRoot, { recursive: true, force: true });
});

describe.each(Object.keys(consumers))('built adapter in %s', (file) => {
  it('serves the bundled assets by default', () => {
    expect(runConsumer(file)).toEqual({
      index: { status: 200, body: installedIndex },
      asset: { status: 200, body: 'installed' },
    });
  });

  it('serves an explicit distDir', () => {
    expect(runConsumer(file, customDist)).toEqual({
      index: { status: 200, body: customIndex },
      asset: { status: 200, body: 'custom' },
    });
  });
});
