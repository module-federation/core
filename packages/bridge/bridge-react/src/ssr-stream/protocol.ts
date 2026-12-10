export type BridgeStreamErrorFrame = {
  type: 'error';
  message: string;
  status?: number;
};

export function getHttpErrorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
    ? status
    : undefined;
}

export function bridgeErrorFrame(
  error: unknown,
  message: string,
): BridgeStreamErrorFrame {
  const status = getHttpErrorStatus(error);
  return { type: 'error', message, ...(status && { status }) };
}

/** Private transport shared by the Host SSR adapter and its early bootstrap. */
export type BridgeStreamFrame =
  | {
      type: 'meta';
      mode?: import('../types').BridgeStreamMode;
      client?: import('../service/protocol').BridgeServiceClient;
      identifierPrefix: string;
      stylesheets?: string[];
      hydration?: 'progressive' | 'flight';
    }
  | import('../types').BridgeSSRMessage
  | BridgeStreamErrorFrame;

export interface BridgeBrowserSnapshot {
  mode?: import('../types').BridgeStreamMode;
  client?: import('../service/protocol').BridgeServiceClient;
  updates?: ReadableStream<unknown>;
  flight?: ReadableStream<Uint8Array>;
  snapshot: unknown;
  identifierPrefix: string;
}

export interface BridgeBrowserSession {
  /** Resolves when initial `meta` arrives so hydration client loading can run in parallel with HTML/CSS streaming. */
  clientReady?: Promise<
    import('../service/protocol').BridgeServiceClient | undefined
  >;
  /** Resolves when the first styled HTML chunk is painted into the claimed container. */
  painted?: Promise<void>;
  ready?: Promise<BridgeBrowserSnapshot>;
  done: Promise<BridgeBrowserSnapshot>;
}

export interface BridgeStreamBrowserRuntime {
  get(id: string): BridgeBrowserSession | undefined;
  claim(id: string, container: HTMLElement): BridgeBrowserSession | undefined;
  release(id: string, container?: HTMLElement): void;
  expect(id: string, local?: boolean): void;
  accept(id: string, frame: BridgeStreamFrame): void;
  fallback(error?: unknown): void;
}

export function serializeBridgeFrame(
  id: string,
  frame: BridgeStreamFrame,
): string {
  // This JSON is embedded in an HTML script, not just parsed as JavaScript.
  return JSON.stringify([id, frame]).replace(/</g, '\\u003c');
}

export function escapeHTMLAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}
