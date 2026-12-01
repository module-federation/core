import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  if (!args[index + 1] || args[index + 1].startsWith('--'))
    throw new Error(`${name} requires a value`);
  return args[index + 1];
};
const ref = option('--ref', 'origin/main');
const output = path.resolve(option('--output', 'main.json'));
const reuse = path.resolve(option('--reuse', 'base.json'));
const revision = execFileSync(
  'git',
  ['rev-parse', '--verify', `${ref}^{commit}`],
  {
    cwd: root,
    encoding: 'utf8',
  },
).trim();

if (
  fs.existsSync(reuse) &&
  JSON.parse(fs.readFileSync(reuse, 'utf8')).runtimeProfiles?.revision ===
    revision
) {
  fs.copyFileSync(reuse, output);
  console.log(`[runtime-size] Reused measured main baseline ${revision}`);
} else {
  const directory = fs.mkdtempSync(path.join(root, '.ci-local-main-'));
  const run = (command, argv, cwd = directory) =>
    execFileSync(command, argv, {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, HUSKY: '0' },
    });
  let added = false;
  try {
    run('git', ['worktree', 'add', '--detach', directory, revision], root);
    added = true;
    run('pnpm', ['install', '--frozen-lockfile']);
    run('pnpm', [
      'exec',
      'turbo',
      'run',
      'build',
      '--filter=./packages/**',
      '--concurrency=20',
      '--cache-dir',
      path.join(root, '.turbo/cache'),
    ]);
    run(
      process.execPath,
      [
        path.join(root, 'scripts/bundle-size-report.mjs'),
        '--runtime-only',
        '--full-only',
        '--packages-dir',
        path.join(directory, 'packages'),
        '--output',
        output,
      ],
      root,
    );
  } finally {
    if (added) run('git', ['worktree', 'remove', '--force', directory], root);
    else fs.rmdirSync(directory);
  }
}
