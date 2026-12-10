/**
 * Entry point for modern React (18 / 19+) bridge components using react-dom/client
 */
import React from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { createBaseBridgeComponent } from './bridge-base';
import type { CreateRootOptions, ProviderFnParams, Root } from '../../types';

export type { CreateRootOptions, Root };

export function createModernReactRoot(
  container: Element | DocumentFragment,
  options?: CreateRootOptions,
): Root {
  return createRoot(container as Element, options);
}

export function hydrateModernReactRoot(
  container: Element | DocumentFragment,
  initialChildren: React.ReactNode,
  options?: CreateRootOptions,
): Root {
  return hydrateRoot(
    container as Element,
    initialChildren as React.ReactElement,
    options,
  );
}

export function createBridgeComponent<T = any>(
  bridgeInfo: Omit<ProviderFnParams<T>, 'createRoot'>,
) {
  const fullBridgeInfo = {
    createRoot: createModernReactRoot,
    hydrateRoot: hydrateModernReactRoot,
    ...bridgeInfo,
  } as unknown as ProviderFnParams<T>;

  return createBaseBridgeComponent(fullBridgeInfo);
}
