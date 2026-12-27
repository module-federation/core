export interface DataLoaderExecuteContext {
  signal?: AbortSignal;
  isPrefetch?: boolean;
  url?: string;
}

export interface DefineDataLoaderOptions {
  /**
   * Time-to-live in milliseconds for an unconsumed prefetch slot before it is
   * automatically cleaned up and aborted.
   * @default 15000
   */
  ttlMs?: number;
}

export interface DefineDataLoaderObjectOptions<
  TParams = void,
  TData = unknown,
> extends DefineDataLoaderOptions {
  load: (params: TParams, context?: DataLoaderExecuteContext) => Promise<TData>;
}

export interface DataLoaderCallable<TParams = void, TData = unknown> {
  /**
   * Normal invocation: consumes a matching unexpired prefetch slot once
   * (Consume-Once), otherwise invokes `load` directly.
   *
   * When called with `context?.isPrefetch === true` (for example as a module's
   * `export const fetchData = defineDataLoader(...)` triggered by `prefetch()`),
   * populates the prefetch slot instead of consuming it.
   */
  (params?: TParams, context?: DataLoaderExecuteContext): Promise<TData>;
  load: (
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ) => Promise<TData>;
  /**
   * Populate the prefetch slot without consuming it (single-flight per canonical
   * params key).
   */
  prefetch: (
    params?: TParams,
    context?: Omit<DataLoaderExecuteContext, 'isPrefetch'>,
  ) => Promise<TData>;
  /**
   * Discard any pending prefetch slot for `params` (aborting its signal) and
   * invoke `load` directly.
   */
  reload: (
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ) => Promise<TData>;
  /** Clear and abort all pending prefetch slots held by this loader. */
  clear: () => void;
  readonly __mfDataLoader: true;
}

interface DataLoaderCacheSlot<TData> {
  promise: Promise<TData>;
  expiresAt: number;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TTL_MS = 15_000;
const INTERNAL_PARAM_KEYS = new Set(['_id', 'isDowngrade']);

function stripInternalParamKeys(value: unknown): unknown {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value instanceof Date ||
    (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams)
  ) {
    return value;
  }
  const obj = value as Record<string, unknown>;
  let hasInternal = false;
  for (const key of INTERNAL_PARAM_KEYS) {
    if (key in obj) {
      hasInternal = true;
      break;
    }
  }
  if (!hasInternal) {
    return value;
  }
  const cleaned: Record<string, unknown> = {};
  let remaining = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (INTERNAL_PARAM_KEYS.has(k) || v === undefined) continue;
    cleaned[k] = v;
    remaining++;
  }
  return remaining === 0 ? undefined : cleaned;
}

export function canonicalJson(value: unknown): string {
  if (value === undefined) return '';
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (
    typeof URLSearchParams !== 'undefined' &&
    value instanceof URLSearchParams
  ) {
    const entries: Array<[string, string]> = [];
    value.forEach((v, k) => entries.push([k, v]));
    entries.sort((a, b) =>
      a[0] === b[0]
        ? a[1] < b[1]
          ? -1
          : a[1] > b[1]
            ? 1
            : 0
        : a[0] < b[0]
          ? -1
          : 1,
    );
    return JSON.stringify(entries);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return '';
}

function isNonOkResponse(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.ok === 'boolean' &&
    typeof candidate.status === 'number' &&
    candidate.ok === false
  );
}

function buildKey(params: unknown): string {
  const normalized = stripInternalParamKeys(params);
  const serialized = canonicalJson(normalized);
  return serialized === '{}' ? '' : serialized;
}

export function defineDataLoader<TParams = void, TData = unknown>(
  load: (params: TParams, context?: DataLoaderExecuteContext) => Promise<TData>,
  options?: DefineDataLoaderOptions,
): DataLoaderCallable<TParams, TData>;
export function defineDataLoader<TParams = void, TData = unknown>(
  options: DefineDataLoaderObjectOptions<TParams, TData>,
): DataLoaderCallable<TParams, TData>;
export function defineDataLoader<TParams = void, TData = unknown>(
  loadOrOptions:
    | ((params: TParams, context?: DataLoaderExecuteContext) => Promise<TData>)
    | DefineDataLoaderObjectOptions<TParams, TData>,
  maybeOptions?: DefineDataLoaderOptions,
): DataLoaderCallable<TParams, TData> {
  const loadFn =
    typeof loadOrOptions === 'function' ? loadOrOptions : loadOrOptions.load;
  const rawTtl =
    typeof loadOrOptions === 'function'
      ? maybeOptions?.ttlMs
      : loadOrOptions.ttlMs;
  const ttlMs =
    typeof rawTtl === 'number' && rawTtl > 0 ? rawTtl : DEFAULT_TTL_MS;

  const cache = new Map<string, DataLoaderCacheSlot<TData>>();

  const abortSlot = (slot: DataLoaderCacheSlot<TData>) => {
    clearTimeout(slot.timer);
    try {
      slot.controller.abort();
    } catch {
      // ignore abort errors
    }
  };

  const runDirect = (
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ): Promise<TData> => {
    try {
      return Promise.resolve(loadFn(params as TParams, context));
    } catch (err) {
      return Promise.reject(err);
    }
  };

  const runPrefetch = (
    params?: TParams,
    context?: Omit<DataLoaderExecuteContext, 'isPrefetch'>,
  ): Promise<TData> => {
    const key = buildKey(params);
    const now = Date.now();
    const existing = cache.get(key);
    if (existing) {
      if (now <= existing.expiresAt) {
        return existing.promise;
      }
      cache.delete(key);
      abortSlot(existing);
    }

    const controller = new AbortController();
    const removeSlot = () => {
      const current = cache.get(key);
      if (current && current.controller === controller) {
        clearTimeout(current.timer);
        cache.delete(key);
      }
    };

    const timer = setTimeout(() => {
      removeSlot();
      try {
        controller.abort();
      } catch {
        // ignore abort errors
      }
    }, ttlMs);
    if (typeof (timer as { unref?: () => void })?.unref === 'function') {
      (timer as { unref: () => void }).unref();
    }

    const execContext: DataLoaderExecuteContext = {
      ...(context || {}),
      isPrefetch: true,
      signal: context?.signal ?? controller.signal,
    };

    let rawPromise: Promise<TData>;
    try {
      rawPromise = Promise.resolve(loadFn(params as TParams, execContext));
    } catch (err) {
      rawPromise = Promise.reject(err);
    }

    const guardedPromise = rawPromise.then(
      (result) => {
        if (isNonOkResponse(result)) {
          removeSlot();
        }
        return result;
      },
      (err) => {
        removeSlot();
        throw err;
      },
    );

    // Prevent UnhandledRejection noise during prefetch window before consumer mounts.
    guardedPromise.catch(() => {});

    cache.set(key, {
      promise: guardedPromise,
      expiresAt: now + ttlMs,
      controller,
      timer,
    });

    return guardedPromise;
  };

  const consumeOrLoad = (
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ): Promise<TData> => {
    if (context?.isPrefetch === true) {
      return runPrefetch(params, context);
    }

    const key = buildKey(params);
    const slot = cache.get(key);
    if (slot) {
      // Consume-Once: immediately clear timer and delete slot
      clearTimeout(slot.timer);
      cache.delete(key);
      if (Date.now() <= slot.expiresAt) {
        return slot.promise;
      }
      try {
        slot.controller.abort();
      } catch {
        // ignore abort errors
      }
    }

    return runDirect(params, context);
  };

  const callable = ((
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ): Promise<TData> => consumeOrLoad(params, context)) as DataLoaderCallable<
    TParams,
    TData
  >;

  callable.load = (
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ): Promise<TData> => consumeOrLoad(params, context);

  callable.prefetch = (
    params?: TParams,
    context?: Omit<DataLoaderExecuteContext, 'isPrefetch'>,
  ): Promise<TData> => runPrefetch(params, context);

  callable.reload = (
    params?: TParams,
    context?: DataLoaderExecuteContext,
  ): Promise<TData> => {
    const key = buildKey(params);
    const existing = cache.get(key);
    if (existing) {
      cache.delete(key);
      abortSlot(existing);
    }
    return runDirect(params, context);
  };

  callable.clear = () => {
    for (const slot of cache.values()) {
      abortSlot(slot);
    }
    cache.clear();
  };

  Object.defineProperty(callable, '__mfDataLoader', {
    value: true,
    enumerable: false,
  });

  return callable;
}
