import { afterEach, describe, expect, it } from '@rstest/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addDataFetchExposes } from './addDataFetchExposes';

const tempDirs: string[] = [];
const originalCwd = process.cwd();

function createTempProject(files: Record<string, string>): string {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-add-data-fetch-')),
  );
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  process.chdir(originalCwd);
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('addDataFetchExposes', () => {
  it('keeps auto-discovered .data.client.ts and .data.ts lazy by default on client builds', () => {
    const dir = createTempProject({
      'src/App.tsx': 'export default function App() { return null; }',
      'src/App.data.client.ts': `import { defineDataLoader } from '@module-federation/bridge-react/data-loader';
export const loader = defineDataLoader(async () => ({ ok: true }));
export const fetchData = () => loader.prefetch();
`,
      'src/Button.tsx': 'export default function Button() { return null; }',
      'src/Button.data.client.ts': [
        `import { fetchUser } from '${['@app', 'api'].join('/')}';`,
        'export const fetchData = async () => fetchUser();',
        '',
      ].join('\n'),
      'src/Card.tsx': 'export default function Card() { return null; }',
      'src/Card.data.ts':
        'export const fetchData = async () => ({ plain: true });',
    });
    process.chdir(dir);

    const exposes: Record<string, any> = {
      './App': './src/App.tsx',
      './Button': './src/Button.tsx',
      './Card': './src/Card.tsx',
    };
    addDataFetchExposes(exposes, false);

    expect(exposes['./App.data.client']).toBe(
      path.join(dir, 'src/App.data.client.ts'),
    );
    expect(exposes['./Button.data.client']).toBe(
      path.join(dir, 'src/Button.data.client.ts'),
    );
    expect(exposes['./Card.data']).toBe(path.join(dir, 'src/Card.data.ts'));
  });

  it('keeps legacy @module-federation/bridge-react data files lazy', () => {
    const dir = createTempProject({
      'src/Legacy.tsx': 'export default function Legacy() { return null; }',
      'src/Legacy.data.ts': `import { cache } from '@module-federation/bridge-react';
export const fetchData = cache(async () => ({ legacy: true }));
`,
      'src/LegacySub.tsx':
        'export default function LegacySub() { return null; }',
      'src/LegacySub.data.ts': `import { cache } from '@module-federation/bridge-react/data-fetch';
export const fetchData = cache(async () => ({ legacy: true }));
`,
    });
    process.chdir(dir);

    const exposes: Record<string, any> = {
      './Legacy': './src/Legacy.tsx',
      './LegacySub': './src/LegacySub.tsx',
    };
    addDataFetchExposes(exposes, false);

    expect(exposes['./Legacy.data']).toBe(path.join(dir, 'src/Legacy.data.ts'));
    expect(exposes['./LegacySub.data']).toBe(
      path.join(dir, 'src/LegacySub.data.ts'),
    );
  });

  it('skips client-only .data.client.ts files on server builds', () => {
    const dir = createTempProject({
      'src/App.tsx': 'export default function App() { return null; }',
      'src/App.data.client.ts': 'export const fetchData = () => ({});',
      'src/Page.tsx': 'export default function Page() { return null; }',
      'src/Page.data.ts': 'export const fetchData = () => ({});',
    });
    process.chdir(dir);

    const exposes: Record<string, any> = {
      './App': './src/App.tsx',
      './Page': './src/Page.tsx',
    };
    addDataFetchExposes(exposes, true);

    expect(exposes['./App.data.client']).toBeUndefined();
    expect(exposes['./Page.data']).toBe(path.join(dir, 'src/Page.data.ts'));
  });

  it('preserves an already-configured eager data expose aggregator without throwing', () => {
    const dir = createTempProject({
      'src/App.tsx': 'export default function App() { return null; }',
      'src/App.data.client.ts': 'export const fetchData = () => ({});',
      '.generated/App.data.client.js': 'export const fetchData = () => ({});',
    });
    process.chdir(dir);

    const aggregator = path.join(dir, '.generated/App.data.client.js');
    const exposes: Record<string, any> = {
      './App': './src/App.tsx?modern-mf-root',
      './App.data.client': { import: aggregator, eager: true },
    };
    addDataFetchExposes(exposes, false);

    expect(exposes['./App.data.client']).toEqual({
      import: aggregator,
      eager: true,
    });
  });

  it('throws when a non-eager conflicting data expose key already exists', () => {
    const dir = createTempProject({
      'src/App.tsx': 'export default function App() { return null; }',
      'src/App.data.client.ts': 'export const fetchData = () => ({});',
      'src/Other.ts': 'export const x = 1;',
    });
    process.chdir(dir);

    const exposes: Record<string, any> = {
      './App': './src/App.tsx',
      './App.data.client': './src/Other.ts',
    };
    expect(() => addDataFetchExposes(exposes, false)).toThrow(
      /data fetch key \.\/App\.data\.client already exists/,
    );
  });
});
