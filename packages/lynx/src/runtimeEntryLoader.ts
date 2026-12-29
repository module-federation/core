import type {
  RemoteEntryExports,
  RemoteEntryInitOptions,
} from '@module-federation/runtime-core/types';

import {
  findRemoteEntryExports,
  getRegistryKey,
  isRecord,
  LYNX_ENTRY_EVALUATION,
  MAIN_THREAD_EXPOSE_SUFFIX,
  registerBundleIdentity,
  snapshotRemoteEntryGlobals,
  toErrorMessage,
  unwrapRemoteEntryExport,
  type LynxBundleIdentity,
  type LynxGlobal,
  type LynxRealm,
  type LynxRuntime,
} from './runtimeCore';
import { loadWithTimeout } from './runtimeTimeout';

const DEFAULT_TIMEOUT = 30_000;
export const PREPARE_REMOTE_ENTRY_MTS =
  'rModuleFederationPrepareRemoteEntryMTS';
const ENTRY_PREPARATION_COUNTER = Symbol.for(
  'module-federation:lynx:entry-preparation-counter',
);

export const loadScriptForEntry = (
  lynx: LynxRuntime,
  sectionPath: string,
  identity: LynxBundleIdentity,
  globalObject: LynxGlobal,
): unknown => {
  const hadEntry = Object.prototype.hasOwnProperty.call(
    globalObject,
    'globDynamicComponentEntry',
  );
  const previousEntry = globalObject.globDynamicComponentEntry;
  const previousEvaluation = globalObject[LYNX_ENTRY_EVALUATION];
  globalObject.globDynamicComponentEntry = identity.entry;
  globalObject[LYNX_ENTRY_EVALUATION] = identity;
  try {
    return lynx.loadScript!(sectionPath, { bundleName: identity.bundleName });
  } finally {
    if (hadEntry) {
      globalObject.globDynamicComponentEntry = previousEntry;
    } else {
      delete globalObject.globDynamicComponentEntry;
    }
    if (previousEvaluation === undefined) {
      delete globalObject[LYNX_ENTRY_EVALUATION];
    } else {
      globalObject[LYNX_ENTRY_EVALUATION] = previousEvaluation;
    }
  }
};

export const createMainThreadEntryPreparer = (
  lynx: LynxRuntime,
  globalObject: LynxGlobal,
): ((payload: unknown) => boolean | { pending: string }) => {
  const preparations = new Map<
    string,
    { rollback(): void; result?: boolean; receiptRequired: boolean }
  >();

  return (payload) => {
    if (!isRecord(payload)) return false;
    const requestId =
      typeof payload.requestId === 'string' && payload.requestId
        ? payload.requestId
        : undefined;
    if (
      payload.action === 'status' ||
      payload.action === 'cancel' ||
      payload.action === 'commit'
    ) {
      if (!requestId) return false;
      const preparation = preparations.get(requestId);
      if (payload.action === 'cancel') {
        preparations.delete(requestId);
        preparation?.rollback();
        return true;
      }
      if (payload.action === 'commit') {
        if (!preparation?.receiptRequired || preparation.result !== true) {
          return false;
        }
        preparations.delete(requestId);
        return true;
      }
      if (!preparation) return false;
      if (preparation.result === undefined) return { pending: requestId };
      // A successful reply may still be queued when the background load times
      // out. Keep its rollback until receipt; older requesters consume status.
      if (!preparation.receiptRequired || preparation.result === false) {
        preparations.delete(requestId);
      }
      return preparation.result;
    }
    if (
      (payload.action !== undefined && payload.action !== 'prepare') ||
      (payload.requestId !== undefined && !requestId) ||
      (payload.receiptRequired !== undefined &&
        typeof payload.receiptRequired !== 'boolean') ||
      (payload.receiptRequired === true && !requestId) ||
      typeof payload.bundleName !== 'string' ||
      typeof payload.entry !== 'string' ||
      (payload.entryGlobalName !== undefined &&
        typeof payload.entryGlobalName !== 'string') ||
      typeof payload.sectionPath !== 'string'
    ) {
      return false;
    }
    if (requestId && preparations.has(requestId)) {
      return { pending: requestId };
    }

    const identity = { bundleName: payload.bundleName, entry: payload.entry };
    const entryGlobalName = payload.entryGlobalName;
    const rollback =
      typeof entryGlobalName === 'string'
        ? registerBundleIdentity(globalObject, entryGlobalName, identity)
        : () => {};
    const preparation: {
      rollback(): void;
      result?: boolean;
      receiptRequired: boolean;
    } = { rollback, receiptRequired: payload.receiptRequired === true };
    if (requestId) preparations.set(requestId, preparation);
    try {
      const unwrap = (value: unknown): unknown =>
        typeof entryGlobalName === 'string'
          ? unwrapRemoteEntryExport(value, entryGlobalName)
          : value;
      const value = unwrap(
        loadScriptForEntry(lynx, payload.sectionPath, identity, globalObject),
      );
      if (isRecord(value) && typeof value.then === 'function') {
        // Native CallLepusMethod forwards return values without awaiting a
        // Promise. Keep completion state here and transport only plain values.
        void Promise.resolve(value)
          .then(unwrap)
          .then(
            () => {
              if (requestId && preparations.get(requestId) === preparation) {
                preparation.result = true;
              }
            },
            () => {
              rollback();
              if (requestId && preparations.get(requestId) === preparation) {
                preparation.result = false;
              }
            },
          );
        if (requestId) return { pending: requestId };
        rollback();
        return false;
      }
      preparation.result = true;
      if (
        requestId &&
        !preparation.receiptRequired &&
        preparations.get(requestId) === preparation
      ) {
        preparations.delete(requestId);
      }
      return true;
    } catch {
      rollback();
      if (requestId && preparations.get(requestId) === preparation) {
        preparations.delete(requestId);
      }
      return false;
    }
  };
};

const preparePairedMainThreadEntry = (
  lynx: LynxRuntime,
  entry: string,
  entryGlobalName: string,
  bundleName: string,
  sectionPath: string,
  globalObject: LynxGlobal,
  isSettled: () => boolean,
): { promise: Promise<void>; cancel(): void } => {
  const nativeApp = lynx.getNativeApp?.();
  if (!isRecord(nativeApp)) {
    return { promise: Promise.resolve(), cancel() {} };
  }
  const callLepusMethod = nativeApp.callLepusMethod;
  if (typeof callLepusMethod !== 'function') {
    return { promise: Promise.resolve(), cancel() {} };
  }

  const requester = globalObject as LynxGlobal & {
    [ENTRY_PREPARATION_COUNTER]?: number;
  };
  const nextId = (requester[ENTRY_PREPARATION_COUNTER] ?? 0) + 1;
  requester[ENTRY_PREPARATION_COUNTER] = nextId;
  const requestId = String(nextId);
  let cancel = () => {};
  const promise = new Promise<void>((resolve, reject) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pollDelay = 0;
    const finish = (complete: () => void): void => {
      if (finished) return;
      finished = true;
      if (timer !== undefined) clearTimeout(timer);
      complete();
    };
    const notifyRemote = (action: 'cancel' | 'commit'): void => {
      try {
        callLepusMethod.call(
          nativeApp,
          PREPARE_REMOTE_ENTRY_MTS,
          { action, requestId },
          () => {},
        );
      } catch (error) {
        // A failed commit dispatch must still cancel the retained preparation.
        // Cancellation can fail when the view is already gone.
        if (action === 'commit') throw error;
      }
    };
    cancel = () => {
      if (finished) return;
      finish(resolve);
      notifyRemote('cancel');
    };
    const fail = (error: unknown): void => {
      if (finished) return;
      finish(() => reject(error));
      notifyRemote('cancel');
    };
    const receive = (result: unknown): void => {
      if (finished) return;
      if (isSettled()) {
        cancel();
      } else if (result === true) {
        try {
          notifyRemote('commit');
          finish(resolve);
        } catch (error) {
          fail(error);
        }
      } else if (isRecord(result) && result.pending === requestId) {
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = undefined;
          request({ action: 'status', requestId });
        }, pollDelay);
        pollDelay = 10;
      } else {
        fail(
          new Error(
            result === false
              ? `Lynx remote bundle "${entryGlobalName}" did not expose its paired main-thread entry.`
              : `Lynx remote bundle "${entryGlobalName}" did not confirm completed main-thread preparation.`,
          ),
        );
      }
    };
    const request = (payload: Record<string, string | boolean>): void => {
      if (finished) return;
      if (isSettled()) {
        cancel();
        return;
      }
      try {
        callLepusMethod.call(
          nativeApp,
          PREPARE_REMOTE_ENTRY_MTS,
          payload,
          receive,
        );
      } catch (error) {
        fail(error);
      }
    };
    request({
      requestId,
      receiptRequired: true,
      bundleName,
      entry,
      entryGlobalName,
      sectionPath,
    });
  });
  return { promise, cancel };
};

interface LynxBundleResponse {
  code: number;
  url: string;
  errorMsg?: string;
}

export const isBundleEntry = (entry: string): boolean =>
  entry.split(/[?#]/, 1)[0].endsWith('.lynx.bundle');

export const getTimeout = (timeout: number | undefined): number =>
  timeout !== undefined && Number.isFinite(timeout) && timeout >= 0
    ? timeout
    : DEFAULT_TIMEOUT;

const getBundleResponse = (value: unknown): LynxBundleResponse | undefined => {
  if (
    !isRecord(value) ||
    typeof value.code !== 'number' ||
    typeof value.url !== 'string'
  ) {
    return undefined;
  }

  return {
    code: value.code,
    url: value.url,
    errorMsg:
      typeof value.errorMsg === 'string'
        ? value.errorMsg
        : typeof value.error_msg === 'string'
          ? value.error_msg
          : undefined,
  };
};

export const loadJavaScriptEntry = (
  lynx: LynxRuntime,
  entry: string,
  entryGlobalName: string,
  globalObject: LynxGlobal,
  timeout: number,
): Promise<RemoteEntryExports> => {
  const requireModuleAsync = lynx.requireModuleAsync;
  if (!requireModuleAsync) {
    throw new Error(
      'Lynx federation requires globalThis.lynx.requireModuleAsync to load JavaScript remote entries in the background runtime.',
    );
  }

  const previousGlobalExports = snapshotRemoteEntryGlobals(
    entryGlobalName,
    globalObject,
  );

  return loadWithTimeout<RemoteEntryExports>(
    timeout,
    `Timed out loading Lynx remote entry "${entryGlobalName}" from "${entry}" after ${timeout}ms.`,
    (resolve, reject, isSettled) => {
      requireModuleAsync.call(lynx, entry, (error, value) => {
        if (isSettled()) {
          return;
        }
        try {
          if (error) {
            reject(
              new Error(
                `Failed to load Lynx remote entry "${entryGlobalName}" from "${entry}": ${toErrorMessage(error)}`,
              ),
            );
            return;
          }

          const exports = findRemoteEntryExports(
            value,
            entryGlobalName,
            globalObject,
            undefined,
            previousGlobalExports,
          );
          if (!exports) {
            reject(
              new Error(
                `Lynx remote entry "${entryGlobalName}" loaded from "${entry}" but did not export a Module Federation container.`,
              ),
            );
            return;
          }

          resolve(exports);
        } catch (error) {
          reject(error);
        }
      });
    },
  );
};

const adaptContainerToRealm = (
  container: RemoteEntryExports,
  realm: LynxRealm,
  realmLayer: string,
): RemoteEntryExports => ({
  get: (request) =>
    container.get(
      realm === 'background'
        ? request
        : `${request}${MAIN_THREAD_EXPOSE_SUFFIX}`,
    ),
  init: (shareScope, initScope, options) => {
    if (!isRecord(options) || !Array.isArray(options.shareScopeKeys)) {
      return container.init(shareScope, initScope, options);
    }

    const shareScopeKeys = options.shareScopeKeys.filter(
      (value): value is string => typeof value === 'string',
    );
    const realmSuffix = `:${realmLayer}`;
    const realmShareScopeKeys = shareScopeKeys.filter((key) =>
      key.endsWith(realmSuffix),
    );
    const primaryShareScopeKey = realmShareScopeKeys[0];
    if (!primaryShareScopeKey) {
      return container.init(shareScope, initScope, options);
    }

    const narrowedOptions = Object.create(
      Object.getPrototypeOf(options),
      Object.getOwnPropertyDescriptors(options),
    ) as RemoteEntryInitOptions;
    Object.defineProperty(narrowedOptions, 'shareScopeKeys', {
      configurable: true,
      enumerable: true,
      value:
        realmShareScopeKeys.length === 1
          ? primaryShareScopeKey
          : realmShareScopeKeys,
      writable: true,
    });
    const shareScopeMap = options.shareScopeMap;
    const realmShareScope = isRecord(shareScopeMap)
      ? shareScopeMap[primaryShareScopeKey]
      : undefined;
    return container.init(
      isRecord(realmShareScope) ? realmShareScope : shareScope,
      initScope,
      narrowedOptions,
    );
  },
});

export const loadBundleEntry = (
  lynx: LynxRuntime,
  entry: string,
  entryGlobalName: string,
  realm: LynxRealm,
  realmLayer: string,
  globalObject: LynxGlobal,
  timeout: number,
): Promise<RemoteEntryExports> => {
  const { fetchBundle, loadScript } = lynx;
  if (!fetchBundle || !loadScript) {
    throw new Error(
      'Lynx federation requires globalThis.lynx.fetchBundle and globalThis.lynx.loadScript to load .lynx.bundle remote entries.',
    );
  }

  let rollbackRegistry: (() => void) | undefined;
  let cancelPreparation: (() => void) | undefined;
  return loadWithTimeout<RemoteEntryExports>(
    timeout,
    `Timed out loading Lynx remote bundle "${entryGlobalName}" from "${entry}" after ${timeout}ms.`,
    (resolve, reject, isSettled) => {
      const loading = Promise.resolve(fetchBundle.call(lynx, entry)).then(
        (value) => {
          if (isSettled()) {
            return;
          }

          const response = getBundleResponse(value);
          if (!response || response.code !== 0 || !response.url) {
            const details = response
              ? `code ${response.code}${response.errorMsg ? `: ${response.errorMsg}` : ''}`
              : 'an invalid response';
            reject(
              new Error(
                `Failed to fetch Lynx remote bundle "${entryGlobalName}" from "${entry}": ${details}.`,
              ),
            );
            return;
          }

          const identity = { bundleName: response.url, entry };
          rollbackRegistry = registerBundleIdentity(
            globalObject,
            entryGlobalName,
            identity,
          );

          const sectionPath =
            realm === 'background'
              ? entryGlobalName
              : `${entryGlobalName}__main-thread`;
          const alternateGlobalName = getRegistryKey(entryGlobalName, realm);
          const previousGlobalExports = snapshotRemoteEntryGlobals(
            entryGlobalName,
            globalObject,
            alternateGlobalName,
          );

          try {
            const value = loadScriptForEntry(
              lynx,
              sectionPath,
              identity,
              globalObject,
            );
            const loadingEntry = Promise.resolve(value).then((loadedValue) =>
              unwrapRemoteEntryExport(loadedValue, entryGlobalName),
            );
            return loadingEntry.then(
              async (loadedValue) => {
                if (isSettled()) {
                  return;
                }
                const exports = findRemoteEntryExports(
                  loadedValue,
                  entryGlobalName,
                  globalObject,
                  alternateGlobalName,
                  previousGlobalExports,
                );
                if (!exports) {
                  reject(
                    new Error(
                      `Lynx remote bundle "${entryGlobalName}" loaded from "${entry}" but did not export a Module Federation container.`,
                    ),
                  );
                  return;
                }
                try {
                  if (realm === 'background') {
                    const declaredEntry = (
                      exports as RemoteEntryExports & {
                        __lynx_main_thread_entry__?: unknown;
                      }
                    ).__lynx_main_thread_entry__;
                    if (
                      declaredEntry !== undefined &&
                      declaredEntry !== null &&
                      (typeof declaredEntry !== 'string' ||
                        !declaredEntry.trim())
                    ) {
                      throw new Error(
                        'Invalid Lynx main-thread entry declaration.',
                      );
                    }
                    if (declaredEntry !== null) {
                      const preparation = preparePairedMainThreadEntry(
                        lynx,
                        entry,
                        entryGlobalName,
                        response.url,
                        declaredEntry ?? entryGlobalName + '__main-thread',
                        globalObject,
                        isSettled,
                      );
                      cancelPreparation = preparation.cancel;
                      await preparation.promise;
                      cancelPreparation = undefined;
                    }
                  }
                } catch (error) {
                  reject(
                    new Error(
                      `Failed to prepare Lynx remote bundle "${entryGlobalName}" from "${entry}" on the main thread: ${toErrorMessage(error)}`,
                    ),
                  );
                  return;
                }
                if (isSettled()) {
                  return;
                }
                rollbackRegistry = undefined;
                resolve(adaptContainerToRealm(exports, realm, realmLayer));
              },
              (error) =>
                reject(
                  new Error(
                    `Failed to evaluate Lynx remote bundle "${entryGlobalName}" from "${entry}": ${toErrorMessage(error)}`,
                  ),
                ),
            );
          } catch (error) {
            reject(
              new Error(
                `Failed to evaluate Lynx remote bundle "${entryGlobalName}" from "${entry}": ${toErrorMessage(error)}`,
              ),
            );
          }
        },
        (error) => {
          if (!isSettled()) {
            reject(
              new Error(
                `Failed to fetch Lynx remote bundle "${entryGlobalName}" from "${entry}": ${toErrorMessage(error)}`,
              ),
            );
          }
        },
      );
      loading.catch(reject);
    },
  ).catch((error) => {
    cancelPreparation?.();
    rollbackRegistry?.();
    throw error;
  });
};
