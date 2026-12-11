/**
 * Regression fixture: async emit overrides on SyncHook.
 * scriptc 0.5.2 must report SC1090 (TS2416) on AsyncHook / AsyncWaterfallHook.emit.
 * Kept to prove the preflight harness still detects the original failure mode.
 */
class SyncHook {
  constructor() {
    this.listeners = new Set();
    this.type = '';
  }
  on(fn) {
    this.listeners.add(fn);
  }
  emit(...data) {
    let result;
    this.listeners.forEach((fn) => {
      const next = fn(...data);
      if (next !== undefined) result = next;
    });
    return result;
  }
}

class AsyncHook extends SyncHook {
  emit(...data) {
    void data;
    return Promise.resolve(undefined);
  }
}

class AsyncWaterfallHook extends SyncHook {
  emit(data) {
    return Promise.resolve(data);
  }
}

export { SyncHook, AsyncHook, AsyncWaterfallHook };
