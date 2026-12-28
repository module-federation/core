import React from 'react';
import type { BridgeProviderInstance, BridgeSSRRenderParams } from './types';

export interface BridgeSSRReservation {
  readonly signal: AbortSignal;
  /** Bound preparation and its Suspense promise by the request deadline. */
  wait<T>(promise: Promise<T>): Promise<T>;
  activate(
    factory: () => BridgeProviderInstance | Promise<BridgeProviderInstance>,
    params: BridgeSSRRenderParams,
  ): void;
  /** Ordinary components and CSR-only providers do not own a Bridge session. */
  skip(): void;
  fail(error: unknown): void;
}

/** A fresh value belongs to exactly one Host SSR request. */
export interface BridgeSSRContextValue {
  reserve(instanceId: string): BridgeSSRReservation;
  registerStyles(instanceId: string, hrefs: string[]): void;
  register(
    instanceId: string,
    factory: () => BridgeProviderInstance | Promise<BridgeProviderInstance>,
    params: BridgeSSRRenderParams,
  ): void;
}

function getOrCreateBridgeSSRContext(): React.Context<BridgeSSRContextValue | null> {
  const key = Symbol.for('module-federation/bridge-ssr-context');
  const carrier = React as unknown as Record<
    symbol,
    React.Context<BridgeSSRContextValue | null> | undefined
  >;
  const existing = carrier[key];
  if (existing) {
    return existing;
  }
  const created = React.createContext<BridgeSSRContextValue | null>(null);
  try {
    Object.defineProperty(carrier, key, {
      value: created,
      configurable: true,
    });
  } catch {
    // Fallback gracefully if React exports are frozen or non-extensible.
  }
  return created;
}

export const BridgeSSRContext: React.Context<BridgeSSRContextValue | null> =
  /*#__PURE__*/ getOrCreateBridgeSSRContext();

export type {
  BridgeBrowserSnapshot as BridgeSSRBrowserSnapshot,
  BridgeBrowserSession as BridgeSSRBrowserSession,
} from './ssr-stream/protocol';

export interface BridgeSSRBrowserRuntime {
  expect(instanceId: string, local?: boolean): void;
  get(
    instanceId: string,
  ): import('./ssr-stream/protocol').BridgeBrowserSession | undefined;
  claim(
    instanceId: string,
    container: HTMLElement,
  ): import('./ssr-stream/protocol').BridgeBrowserSession | undefined;
  release(instanceId: string, container?: HTMLElement): void;
  fallback?(error?: unknown): void;
}

declare global {
  interface Window {
    __MF_BRIDGE_SSR__?: BridgeSSRBrowserRuntime;
  }
}

export type {
  BridgeProviderInstance,
  BridgeSSRRenderParams,
  BridgeSSRRequest,
  BridgeSSRResult,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
  HydrateParams,
} from './types';

export {
  createBridgeSSRController,
  type BridgeSSRControllerOptions,
} from './ssr-stream/compositor.server';
export { normalizeBridgeSSR } from './ssr-stream/producer.server';
