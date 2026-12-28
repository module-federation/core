import type { CSSProperties } from 'react';
import { createLogger } from '@module-federation/sdk';
import type { RenderParams } from '../types';

export const LoggerInstance = /* @__PURE__ */ createLogger(
  '[ Module Federation Bridge React ]',
);

export const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export function defineNonEnumerableRenderMeta<T extends object>(
  target: T,
  signal?: AbortSignal,
  service?: RenderParams['service'],
): T {
  if (signal !== undefined) {
    Object.defineProperty(target, 'signal', {
      value: signal,
      configurable: true,
      writable: true,
    });
  }
  if (service !== undefined) {
    Object.defineProperty(target, 'service', {
      value: service,
      configurable: true,
      writable: true,
    });
  }
  return target;
}

export function pathJoin(...args: string[]) {
  const res = args.reduce((res, path: string) => {
    let nPath = path;
    if (!nPath || typeof nPath !== 'string') {
      return res;
    }
    if (nPath[0] !== '/') {
      nPath = `/${nPath}`;
    }
    const lastIndex = nPath.length - 1;
    if (nPath[lastIndex] === '/') {
      nPath = nPath.substring(0, lastIndex);
    }
    return res + nPath;
  }, '');
  return res || '/';
}

export const getModuleName = (id: string) => {
  if (!id) {
    return id;
  }
  // separate module name without detailed module path
  // @vmok-e2e/edenx-demo-app2/button -> @vmok-e2e/edenx-demo-app2
  const idArray = id.split('/');
  if (idArray.length < 2) {
    return id;
  }
  return idArray[0] + '/' + idArray[1];
};

export const getRootDomDefaultClassName = (moduleName: string) => {
  if (!moduleName) {
    return '';
  }
  const name = getModuleName(moduleName).replace(/\@/, '').replace(/\//, '-');
  return `bridge-root-component-${name}`;
};

export const getBridgeContainerAttrs = ({
  moduleName,
  instanceId,
  ssr,
  hasFallback,
  csrFallback,
  className,
  style,
}: {
  moduleName: string;
  instanceId?: string;
  ssr?: boolean;
  hasFallback?: boolean;
  csrFallback?: boolean;
  className?: string;
  style?: CSSProperties;
}) => ({
  'data-mf-bridge': moduleName,
  id: instanceId,
  'data-mf-bridge-root': instanceId,
  'data-mf-bridge-ssr': ssr ? '' : undefined,
  'data-mf-bridge-fallback': hasFallback ? '' : undefined,
  'data-mf-bridge-csr-fallback': csrFallback ? '' : undefined,
  className: `${getRootDomDefaultClassName(moduleName)} ${className || ''}`,
  style,
});
