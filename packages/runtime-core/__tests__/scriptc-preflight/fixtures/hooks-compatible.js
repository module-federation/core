/**
 * Compatible hook shape after HookBase extraction.
 * scriptc 0.5.2 must report zero SC1090 (TS2416) diagnostics on this file.
 */
class HookBase {
  constructor() {
    this.listeners = new Set();
    this.type = '';
  }
  on(fn) {
    this.listeners.add(fn);
  }
}

class SyncHook extends HookBase {
  emit(...data) {
    let result;
    this.listeners.forEach((fn) => {
      const next = fn(...data);
      if (next !== undefined) result = next;
    });
    return result;
  }
}

class AsyncHook extends HookBase {
  emit(...data) {
    void data;
    return Promise.resolve(undefined);
  }
}

class AsyncWaterfallHook extends HookBase {
  emit(data) {
    return Promise.resolve(data);
  }
}

export { HookBase, SyncHook, AsyncHook, AsyncWaterfallHook };
