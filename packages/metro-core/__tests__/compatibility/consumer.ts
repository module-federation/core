import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const localRequire = createRequire(path.join(packageRoot, 'package.json'));

type Manifest = {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
};

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
}

export const metroVersions = [
  { alias: 'metro-082', version: '0.82.5' },
  { alias: 'metro-087', version: '0.87.1' },
  { alias: 'metro-088', version: '0.88.0' },
] as const;

export function createMetroConsumer(
  alias: (typeof metroVersions)[number]['alias'],
) {
  const selectedMetro = localRequire.resolve(`${alias}/package.json`);
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'mf-metro-compat-')),
  );
  const packageDir = path.join(root, 'node_modules/@module-federation/metro');

  const link = (destination: string, directory: string) => {
    mkdirSync(path.dirname(destination), { recursive: true });
    symlinkSync(realpathSync(directory), destination, 'junction');
  };
  const copiedMetro = new Map<string, string>();
  const copyMetro = (directory: string) => {
    const manifest = readManifest(directory);
    const copiedVersion = copiedMetro.get(manifest.name);
    if (copiedVersion !== undefined) {
      if (copiedVersion !== manifest.version) {
        throw new Error(`Conflicting fixture versions of ${manifest.name}`);
      }
      return;
    }
    copiedMetro.set(manifest.name, manifest.version);
    const destination = path.join(root, 'node_modules', manifest.name);
    cpSync(directory, destination, {
      recursive: true,
      filter: (source) => path.basename(source) !== 'node_modules',
    });
    const dependencyRequire = createRequire(
      path.join(directory, 'package.json'),
    );
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      const dependencyDir = path.dirname(
        dependencyRequire.resolve(`${name}/package.json`),
      );
      if (/^metro(?:-|$)/.test(name)) {
        copyMetro(dependencyDir);
      } else {
        link(path.join(destination, 'node_modules', name), dependencyDir);
      }
    }
  };
  const cleanup = () => {
    for (const filename of Object.keys(localRequire.cache)) {
      if (filename.startsWith(root + path.sep))
        delete localRequire.cache[filename];
    }
    rmSync(root, { recursive: true, force: true });
  };

  try {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ private: true, type: 'module' }),
    );
    writeFileSync(
      path.join(root, 'public-entry.mjs'),
      "export * from '@module-federation/metro';\n",
    );
    mkdirSync(packageDir, { recursive: true });
    // Copy the emitted package so its imports resolve against the selected
    // consumer peers, rather than the workspace's default Metro installation.
    for (const entry of ['package.json', 'dist', 'babel-plugin']) {
      cpSync(path.join(packageRoot, entry), path.join(packageDir, entry), {
        recursive: true,
      });
    }
    // Physical copies keep undeclared cross-package Metro type imports inside
    // this version's graph instead of following workspace hoisted packages.
    copyMetro(path.dirname(selectedMetro));
    const manifest = readManifest(packageRoot);
    for (const name of [
      ...Object.keys(manifest.dependencies ?? {}),
      '@types/node',
      '@types/babel__core',
      '@types/babel__traverse',
      '@types/connect',
      '@types/yargs',
      '@babel/types',
    ]) {
      link(
        path.join(root, 'node_modules', name),
        path.join(packageRoot, 'node_modules', name),
      );
    }

    return {
      root,
      packageDir,
      require: createRequire(path.join(root, 'package.json')),
      metroRequire: createRequire(
        path.join(root, 'node_modules/metro/package.json'),
      ),
      version: readManifest(path.dirname(selectedMetro)).version,
      cleanup,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export type MetroConsumer = ReturnType<typeof createMetroConsumer>;
