import type { Stats } from 'fs';
import { access, readFile, stat } from 'fs/promises';
import { SizeLimitedCache } from '@module-federation/bridge-react/size-limited-cache';

const pathExists = async (filepath: string): Promise<boolean> => {
  try {
    await access(filepath);
    return true;
  } catch {
    return false;
  }
};

export interface FileResult {
  content: string;
  lastModified: number;
}

interface CachedFile extends FileResult {
  stats: Stats;
}

// A replacement can keep or lower the mtime, so any difference invalidates.
// ctime and the inode still change when the mtime and size are preserved.
const isUnchanged = (cached: Stats, current: Stats): boolean =>
  cached.mtimeMs === current.mtimeMs &&
  cached.ctimeMs === current.ctimeMs &&
  cached.size === current.size &&
  cached.ino === current.ino &&
  cached.dev === current.dev;

export class FileCache {
  private cache: SizeLimitedCache<string, CachedFile>;

  constructor(maxSize = 200 * 1024 * 1024) {
    this.cache = new SizeLimitedCache({ maxSize });
  }

  /**
   * Check if file exists and return file info
   * @param filepath Path to the file
   * @returns FileResult or null if file doesn't exist
   */
  async getFile(filepath: string): Promise<FileResult | null> {
    // Check if file exists
    if (!(await pathExists(filepath))) {
      return null;
    }

    try {
      // Follow symlinks, as readFile does. Taken before the read so that a
      // write during the read invalidates the entry on the next request.
      const stats = await stat(filepath);

      // Check if file is in cache and if the cached version is still valid
      const cachedEntry = this.cache.get(filepath);
      if (cachedEntry && isUnchanged(cachedEntry.stats, stats)) {
        return {
          content: cachedEntry.content,
          lastModified: cachedEntry.lastModified,
        };
      }

      // Read file and update cache
      const content = await readFile(filepath, 'utf-8');
      const lastModified = stats.mtimeMs;

      this.cache.set(
        filepath,
        { content, lastModified, stats },
        // The cache requires a positive size, so an empty file counts as 1.
        { size: stats.size || content.length || 1 },
      );

      return { content, lastModified };
    } catch (err) {
      return null;
    }
  }
}

// Export singleton instance
export const fileCache = new FileCache();
