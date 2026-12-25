import type { ModuleInfo } from '@module-federation/sdk';
import type { BridgeHydrationMode, BridgeSSRMessage } from '../types';
export const BRIDGE_PRODUCER_PROTOCOL =
  'module-federation/bridge-ssr/producer/v1';
export const CONTENT_TYPE = 'application/x-ndjson';
export const DEFAULT_FRAME_BYTES = 3 * 1024 * 1024;
export const DEFAULT_BUFFER_BYTES = 4 * 1024 * 1024;
export const BUFFER_HEADER = 'x-mf-bridge-buffer-bytes';
export type HydrationMode = BridgeHydrationMode;
/** Selected by the producer for this render, never inferred from a Host cache. */
export interface BridgeServiceClient {
  name: string;
  expose: string;
  snapshot: ModuleInfo;
  dependencies?: { name: string; snapshot: ModuleInfo }[];
}
export type Meta = {
  type: 'meta';
  protocol: typeof BRIDGE_PRODUCER_PROTOCOL;
  mode?: 'ssr' | 'rsc';
  buildVersion: string;
  identifierPrefix: string;
  hydration: HydrationMode;
  stylesheets?: string[];
  client?: BridgeServiceClient;
};
export type Frame =
  | Meta
  | BridgeSSRMessage
  | { type: 'error'; message: string; status?: number };
export function error(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
export function getAbortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  const abortError = new Error('The operation was aborted.');
  abortError.name = 'AbortError';
  return abortError;
}
export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  if (typeof signal.throwIfAborted === 'function') {
    signal.throwIfAborted();
  }
  throw getAbortReason(signal);
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // The HTML consumer and data consumer can start at different times.
  void promise.catch(() => {});
  return { promise, resolve, reject };
}
export function limits(options: {
  maxFrameBytes?: number;
  maxBufferedBytes?: number;
}) {
  const frame = options.maxFrameBytes ?? DEFAULT_FRAME_BYTES;
  const buffer = options.maxBufferedBytes ?? DEFAULT_BUFFER_BYTES;
  if (
    ![frame, buffer].every((value) => Number.isSafeInteger(value) && value > 0)
  )
    throw new Error('Bridge service byte limits must be positive integers.');
  return { frame, buffer };
}

export interface NdjsonReadOptions {
  allowEmptyLines?: boolean;
  requireObject?: boolean;
}

/** Lines are bounded before decoding, including partial UTF-8 sequences. */
export async function* readNdjsonLines<T = unknown>(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
  options: NdjsonReadOptions = {},
): AsyncGenerator<T> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    let offset = 0;
    while (offset < next.value.byteLength) {
      const newline = next.value.indexOf(10, offset);
      const end = newline < 0 ? next.value.byteLength : newline;
      const part = next.value.subarray(offset, end);
      if (size + part.byteLength > maxBytes)
        throw new Error('Bridge service frame exceeds limit.');
      parts.push(part);
      size += part.byteLength;
      if (newline < 0) break;
      if (!size) {
        if (options.allowEmptyLines) {
          parts = [];
          offset = newline + 1;
          continue;
        }
        throw new Error('Empty Bridge service frame.');
      }
      const pending = new Uint8Array(size);
      let position = 0;
      for (const bytes of parts) {
        pending.set(bytes, position);
        position += bytes.byteLength;
      }
      let frame: unknown;
      try {
        frame = JSON.parse(decoder.decode(pending));
      } catch {
        throw new Error('Invalid Bridge service JSON frame.');
      }
      if (
        options.requireObject !== false &&
        (!frame || typeof frame !== 'object' || Array.isArray(frame))
      )
        throw new Error('Invalid Bridge service frame.');
      parts = [];
      size = 0;
      yield frame as T;
      offset = newline + 1;
    }
  }
  if (size) throw new Error('Truncated Bridge service frame.');
}

export async function* frames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): AsyncGenerator<Frame> {
  yield* readNdjsonLines<Frame>(reader, maxBytes, {
    allowEmptyLines: false,
    requireObject: true,
  });
}

export function requiredSerializedMessageField(
  type: Frame['type'],
): 'snapshot' | 'value' | undefined {
  if (type === 'ready' || type === 'data') return 'snapshot';
  if (type === 'update') return 'value';
  return undefined;
}

export function assertSerializedMessageField(
  type: Frame['type'],
  parsed: unknown,
  label: 'producer' | 'service',
): void {
  const required = requiredSerializedMessageField(type);
  if (
    required &&
    (!parsed || typeof parsed !== 'object' || !Object.hasOwn(parsed, required))
  ) {
    throw new Error(
      label === 'service'
        ? `Bridge service ${type} frame lost its ${required} during serialization.`
        : `Bridge producer ${type} lost its ${required}`,
    );
  }
}

export function validateServiceMeta(
  frame: Frame,
  expectedIdentifierPrefix: string,
): asserts frame is Meta {
  if (
    frame.type !== 'meta' ||
    frame.protocol !== BRIDGE_PRODUCER_PROTOCOL ||
    (frame.mode !== undefined &&
      frame.mode !== 'ssr' &&
      frame.mode !== 'rsc') ||
    typeof frame.buildVersion !== 'string' ||
    !frame.buildVersion ||
    frame.identifierPrefix !== expectedIdentifierPrefix ||
    !['progressive', 'complete', 'flight'].includes(frame.hydration) ||
    (frame.hydration === 'flight' && frame.mode !== 'rsc')
  ) {
    throw new Error('Bridge service metadata/buildVersion mismatch.');
  }
  validateStylesheets(frame.stylesheets);
  validateServiceClient(frame.client);
}

export interface BridgeMessageSequenceContext {
  mode?: 'ssr' | 'rsc';
  hydration: HydrationMode;
  buildVersion: string;
  clientName?: string;
  label?: 'producer' | 'service';
}

/** Shared state machine validating post-meta Bridge SSR / RSC frame sequences. */
export function createBridgeMessageSequenceValidator(
  ctx: BridgeMessageSequenceContext,
) {
  const isProducer = ctx.label === 'producer';
  const tag = isProducer ? 'Bridge producer' : 'Bridge service';
  const flightOnly = ctx.hydration === 'flight';
  const isRsc = ctx.mode === 'rsc';
  if (flightOnly && !isRsc) {
    throw new Error('Flight-only hydration requires RSC mode');
  }
  let ready = false;
  let data = false;
  let htmlReceived = false;
  let done = false;

  return {
    accept(frame: Frame): BridgeSSRMessage {
      if (done) {
        throw new Error(
          isProducer
            ? 'Bridge producer message after done'
            : 'Bridge service frame after done.',
        );
      }
      if (frame.type === 'error') {
        if (isProducer) {
          throw new Error('Unexpected Bridge producer message');
        }
        throw new Error(
          `Bridge service render failed: ${String(frame.message)}`,
        );
      }
      if (frame.type === 'client') {
        validateServiceClient(frame.client);
        if (
          !frame.client ||
          frame.client.name !== ctx.clientName ||
          frame.client.snapshot.buildVersion !== ctx.buildVersion
        ) {
          throw new Error(`Invalid ${tag} client update.`);
        }
        return frame;
      }
      if (frame.type === 'html') {
        if (
          flightOnly ||
          data ||
          typeof frame.html !== 'string' ||
          !frame.html
        ) {
          throw new Error(
            isProducer
              ? 'Invalid Bridge producer HTML message'
              : 'Invalid Bridge service HTML frame.',
          );
        }
        htmlReceived = true;
        return frame;
      }
      if (frame.type === 'ready') {
        if (
          ctx.hydration !== 'progressive' ||
          !htmlReceived ||
          ready ||
          (!isProducer && !Object.hasOwn(frame, 'snapshot'))
        ) {
          throw new Error(`Unexpected ${tag} readiness.`);
        }
        ready = true;
        return frame;
      }
      if (frame.type === 'update') {
        if (
          ctx.hydration !== 'progressive' ||
          !ready ||
          (!isProducer && !Object.hasOwn(frame, 'value'))
        ) {
          throw new Error(`Unexpected ${tag} update.`);
        }
        return frame;
      }
      if (frame.type === 'data') {
        if (
          ctx.hydration !== 'complete' ||
          data ||
          (!isProducer && !Object.hasOwn(frame, 'snapshot'))
        ) {
          throw new Error(`Unexpected ${tag} snapshot.`);
        }
        data = true;
        return frame;
      }
      if (frame.type === 'flight') {
        if (
          !isRsc ||
          typeof frame.data !== 'string' ||
          (frame.encoding !== undefined &&
            frame.encoding !== 'utf8' &&
            frame.encoding !== 'base64')
        ) {
          throw new Error(
            isProducer
              ? 'Invalid Bridge producer flight message'
              : 'Invalid Bridge service flight frame.',
          );
        }
        return frame;
      }
      if (frame.type === 'done') {
        if (!flightOnly && (ctx.hydration === 'complete' ? !data : !ready)) {
          throw new Error(`${tag} ended without hydration data.`);
        }
        done = true;
        return frame;
      }
      throw new Error(
        isProducer
          ? 'Unexpected Bridge producer message'
          : 'Unexpected Bridge service frame.',
      );
    },
    finish() {
      if (!done) {
        throw new Error(
          isProducer
            ? 'Truncated Bridge producer messages'
            : 'Truncated Bridge service response.',
        );
      }
    },
  };
}

export function validateStylesheets(
  value: unknown,
): asserts value is string[] | undefined {
  if (
    value !== undefined &&
    (!Array.isArray(value) ||
      !value.every((url) => {
        if (typeof url !== 'string') return false;
        try {
          return ['http:', 'https:'].includes(new URL(url).protocol);
        } catch {
          return false;
        }
      }))
  )
    throw new Error('Invalid Bridge service stylesheets.');
}

const MAX_MEMORY_ENTRIES = 256;

function isValidMemoryEntry(
  value: unknown,
  record: (v: unknown) => v is Record<string, unknown>,
): boolean {
  if (typeof value === 'string') {
    return value.startsWith('/');
  }
  if (!record(value)) return false;
  if (
    value.pathname !== undefined &&
    (typeof value.pathname !== 'string' || !value.pathname.startsWith('/'))
  )
    return false;
  if (value.search !== undefined && typeof value.search !== 'string')
    return false;
  if (value.hash !== undefined && typeof value.hash !== 'string') return false;
  if (value.key !== undefined && typeof value.key !== 'string') return false;
  if (value.state !== undefined && !record(value.state)) return false;
  return true;
}

function isValidMemoryRoute(
  value: unknown,
  record: (v: unknown) => v is Record<string, unknown>,
): boolean {
  if (!record(value)) return false;
  const hasEntryPath = value.entryPath !== undefined;
  const hasEntries = value.initialEntries !== undefined;
  if (!hasEntryPath && !hasEntries) return false;
  if (
    hasEntryPath &&
    (typeof value.entryPath !== 'string' || !value.entryPath.startsWith('/'))
  )
    return false;
  if (hasEntries) {
    if (
      !Array.isArray(value.initialEntries) ||
      value.initialEntries.length === 0 ||
      value.initialEntries.length > MAX_MEMORY_ENTRIES ||
      !value.initialEntries.every((entry) => isValidMemoryEntry(entry, record))
    )
      return false;
  }
  if (value.initialIndex !== undefined) {
    const count = hasEntries ? (value.initialEntries as unknown[]).length : 1;
    if (
      typeof value.initialIndex !== 'number' ||
      !Number.isSafeInteger(value.initialIndex) ||
      value.initialIndex < 0 ||
      value.initialIndex >= count
    )
      return false;
  }
  if (value.initialState !== undefined && !record(value.initialState))
    return false;
  if (
    value.basename !== undefined &&
    (typeof value.basename !== 'string' || !value.basename.startsWith('/'))
  )
    return false;
  return true;
}

/** The HTTP boundary accepts JSON application input, never DOM or closures. */
export function validateServiceRequest(
  value: unknown,
): asserts value is import('../types').BridgeSSRRequest {
  const input = value as import('../types').BridgeSSRRequest;
  const record = (value: unknown): value is Record<string, unknown> =>
    Boolean(value && typeof value === 'object' && !Array.isArray(value));
  if (
    !record(input) ||
    !record(input.props) ||
    typeof input.instanceId !== 'string' ||
    !input.instanceId ||
    input.instanceId.length > 1024 ||
    typeof input.identifierPrefix !== 'string' ||
    !input.identifierPrefix ||
    input.identifierPrefix.length > 8192 ||
    typeof input.url !== 'string' ||
    !['http:', 'https:'].includes(new URL(input.url).protocol) ||
    (input.moduleName !== undefined && typeof input.moduleName !== 'string') ||
    (input.basename !== undefined &&
      (typeof input.basename !== 'string' ||
        !input.basename.startsWith('/'))) ||
    (input.nonce !== undefined && typeof input.nonce !== 'string') ||
    (input.acceptMode !== undefined &&
      input.acceptMode !== 'html+flight' &&
      input.acceptMode !== 'flight') ||
    (input.headers !== undefined &&
      (!record(input.headers) ||
        Object.values(input.headers).some(
          (value) => typeof value !== 'string',
        ))) ||
    (input.memoryRoute !== undefined &&
      !isValidMemoryRoute(input.memoryRoute, record))
  )
    throw Error('Invalid Bridge service request parameters.');
}

export function validateServiceClient(
  value: unknown,
): asserts value is BridgeServiceClient | undefined {
  if (value === undefined) return;
  const client = value as BridgeServiceClient;
  const validSnapshot = (
    snapshot: ModuleInfo | undefined,
    requireModules = true,
  ) =>
    snapshot &&
    typeof snapshot.buildVersion === 'string' &&
    !!snapshot.buildVersion &&
    'remoteEntry' in snapshot &&
    typeof snapshot.remoteEntry === 'string' &&
    !!snapshot.remoteEntry &&
    (requireModules
      ? 'modules' in snapshot && Array.isArray(snapshot.modules)
      : !('modules' in snapshot) ||
        snapshot.modules === undefined ||
        Array.isArray(snapshot.modules));
  const validExpose =
    typeof client?.expose === 'string' &&
    (client.expose === '.' ||
      (client.expose.startsWith('./') && client.expose.length > 2));
  if (
    !client ||
    typeof client.name !== 'string' ||
    !client.name ||
    !validExpose ||
    !validSnapshot(client.snapshot, true) ||
    (client.dependencies !== undefined &&
      (!Array.isArray(client.dependencies) ||
        client.dependencies.some(
          (item) =>
            !item ||
            typeof item.name !== 'string' ||
            !validSnapshot(item.snapshot, false),
        )))
  )
    throw Error('Invalid Bridge Service client description');
}
