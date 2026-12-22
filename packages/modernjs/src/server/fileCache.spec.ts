import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';

// Keep the real filesystem and only count reads.
rs.mock('fs/promises', () => {
  const actual = rs.requireActual<typeof import('fs/promises')>('fs/promises');
  return { ...actual, readFile: rs.fn(actual.readFile) };
});

import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileCache } from './fileCache';
import { createStaticMiddleware } from './staticMiddleware';

const MODIFIED = new Date('2024-01-02T00:00:00.000Z');
const OLDER = new Date('2024-01-01T00:00:00.000Z');

describe('modern serve static file cache', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'mf-file-cache-'));
    rs.mocked(readFile).mockClear();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const write = async (name: string, content: string, mtime = MODIFIED) => {
    const filepath = path.join(dir, name);
    await writeFile(filepath, content);
    await utimes(filepath, mtime, mtime);
    return filepath;
  };

  // Filesystem timestamps can be coarser than two consecutive writes, so repeat
  // the write until the change time has moved.
  const overwrite = async (name: string, content: string, mtime = MODIFIED) => {
    const before = await stat(path.join(dir, name));
    let after = before;
    while (after.ctimeMs === before.ctimeMs) {
      after = await stat(await write(name, content, mtime));
    }
    expect(after.ino).toBe(before.ino);
  };

  it('should cache file', async () => {
    const cache = new FileCache();
    const filepath = await write('test.js', 'test');
    const expected = { content: 'test', lastModified: MODIFIED.getTime() };

    expect(await cache.getFile(filepath)).toEqual(expected);
    expect(await cache.getFile(filepath)).toEqual(expected);
    expect(readFile).toHaveBeenCalledTimes(1);
  });

  it('returns null for a missing file', async () => {
    const cache = new FileCache();
    expect(await cache.getFile(path.join(dir, 'missing.js'))).toBeNull();
  });

  it('evicts the least recently used file when full', async () => {
    const cache = new FileCache(4);
    const first = await write('first.js', 'aaaa');
    const second = await write('second.js', 'bbbb');

    await cache.getFile(first);
    await cache.getFile(second);
    expect((await cache.getFile(first))?.content).toBe('aaaa');

    expect(readFile).toHaveBeenCalledTimes(3);
  });

  it('caches empty files and counts them towards the limit', async () => {
    const cache = new FileCache(1);
    const first = await write('first.js', '');
    const second = await write('second.js', '');

    expect((await cache.getFile(first))?.content).toBe('');
    expect((await cache.getFile(first))?.content).toBe('');
    expect(readFile).toHaveBeenCalledTimes(1);

    await cache.getFile(second);
    await cache.getFile(first);
    expect(readFile).toHaveBeenCalledTimes(3);
  });

  it('serves an empty bundle through the static middleware', async () => {
    await mkdir(path.join(dir, 'bundles'));
    await write('bundles/empty.js', '');
    const next = rs.fn();
    const body = rs.fn();
    const header = rs.fn();

    await createStaticMiddleware({ assetPrefix: '', pwd: dir })(
      { req: { path: '/bundles/empty.js' }, header, body } as any,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(body).toHaveBeenCalledWith('', 200);
    expect(header).toHaveBeenCalledWith('Content-Length', '0');
  });

  it.each([
    ['equal', MODIFIED],
    ['older', OLDER],
  ])(
    'refreshes a same-size in-place overwrite with an %s mtime',
    async (_, mtime) => {
      const cache = new FileCache();
      const filepath = await write('test.js', 'old!');
      await cache.getFile(filepath);

      await overwrite('test.js', 'new!', mtime);

      const expected = { content: 'new!', lastModified: mtime.getTime() };
      expect(await cache.getFile(filepath)).toEqual(expected);
      expect(await cache.getFile(filepath)).toEqual(expected);
      expect(readFile).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['equal', MODIFIED],
    ['older', OLDER],
  ])(
    'refreshes a same-size renamed replacement with an %s mtime',
    async (_, mtime) => {
      const cache = new FileCache();
      const filepath = await write('test.js', 'old!');
      const replacement = await write('replacement.js', 'new!', mtime);
      await cache.getFile(filepath);

      await rename(replacement, filepath);

      expect((await cache.getFile(filepath))?.content).toBe('new!');
      await cache.getFile(filepath);
      expect(readFile).toHaveBeenCalledTimes(2);
    },
  );

  it('refreshes when the target of a symlink is overwritten', async () => {
    const cache = new FileCache();
    const link = path.join(dir, 'link.js');
    await symlink(await write('target.js', 'old!'), link);
    await cache.getFile(link);

    await overwrite('target.js', 'new!');

    expect((await cache.getFile(link))?.content).toBe('new!');
    await cache.getFile(link);
    expect(readFile).toHaveBeenCalledTimes(2);
  });
});
