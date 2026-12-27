import type { BridgeSSRRequest } from '../../types';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

export const tick = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

export function streamFromChunks(
  chunks: readonly (Uint8Array | string)[],
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          typeof chunk === 'string' ? encoder.encode(chunk) : chunk,
        );
      }
      controller.close();
    },
  });
}

export async function collectStream<T>(
  stream: ReadableStream<T>,
): Promise<T[]> {
  const reader = stream.getReader();
  const parts: T[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) return parts;
      parts.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function collectBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const chunks = await collectStream(stream);
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function createControllableStream<T>() {
  let controller!: ReadableStreamDefaultController<T>;
  let cancelled: unknown;
  const stream = new ReadableStream<T>({
    start(value) {
      controller = value;
    },
    cancel(reason) {
      cancelled = reason ?? true;
    },
  });
  return {
    stream,
    push: (value: T) => controller.enqueue(value),
    close: () => controller.close(),
    error: (reason: unknown) => controller.error(reason),
    get cancelled() {
      return cancelled;
    },
  };
}

export function createWorkTracker() {
  const pending = new Set<Promise<unknown>>();
  return {
    pending,
    work: {
      track<T>(promise: Promise<T>): Promise<T> {
        pending.add(promise);
        void promise.then(
          () => pending.delete(promise),
          () => pending.delete(promise),
        );
        return promise;
      },
    },
  };
}

export function makeSSRRequest(
  overrides: Partial<BridgeSSRRequest> = {},
): BridgeSSRRequest {
  return {
    instanceId: 'service',
    identifierPrefix: 'service-',
    url: 'https://host.test/page',
    props: {},
    signal: new AbortController().signal,
    ...overrides,
  };
}

export function createHandlerFetch(
  handler: (request: Request) => Promise<Response>,
): typeof fetch {
  return ((url: RequestInfo | URL, init?: RequestInit) =>
    handler(new Request(url, init))) as typeof fetch;
}
