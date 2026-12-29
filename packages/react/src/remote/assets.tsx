import React, { useEffect, useRef, useState } from 'react';
import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import {
  inferAutoPublicPath,
  type BasicProviderModuleInfo,
  type GlobalModuleInfo,
} from '@module-federation/sdk';

export interface ResolvedRemoteAssetInfo {
  name?: string;
  alias?: string;
  expose?: string;
  snapshot?: GlobalModuleInfo[string];
}

export interface SSRAssetDescriptors {
  scriptSrcs: string[];
  stylesheetHrefs: string[];
}

function isAbsoluteAssetUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url.startsWith('//');
}

function resolveBrowserPublicPath(
  snapshot: NonNullable<GlobalModuleInfo[string]>,
): string {
  const inferFallbackPrefix = (): string => {
    if (
      'remoteEntry' in snapshot &&
      typeof snapshot.remoteEntry === 'string' &&
      isAbsoluteAssetUrl(snapshot.remoteEntry)
    ) {
      return inferAutoPublicPath(snapshot.remoteEntry);
    }
    if (
      'version' in snapshot &&
      typeof snapshot.version === 'string' &&
      isAbsoluteAssetUrl(snapshot.version)
    ) {
      return inferAutoPublicPath(snapshot.version);
    }
    return '';
  };

  if (
    'getPublicPath' in snapshot &&
    typeof snapshot.getPublicPath === 'string' &&
    snapshot.getPublicPath
  ) {
    const fn = snapshot.getPublicPath.trim();
    const evaluated = !fn.startsWith('function')
      ? new Function(fn)()
      : new Function('return ' + fn)()();
    if (typeof evaluated === 'string' && evaluated && evaluated !== 'auto') {
      return evaluated;
    }
    return inferFallbackPrefix();
  }

  if ('publicPath' in snapshot && typeof snapshot.publicPath === 'string') {
    if (snapshot.publicPath === 'auto' || snapshot.publicPath === '') {
      return inferFallbackPrefix();
    }
    return snapshot.publicPath;
  }

  return inferFallbackPrefix();
}

function resolveBrowserAssetUrl(publicPath: string, file: string): string {
  if (isAbsoluteAssetUrl(file)) {
    return file;
  }
  return `${publicPath}${file}`;
}

function getLoadedRemoteInfoForAssets(
  id: string,
  instance: ModuleFederation,
): ResolvedRemoteAssetInfo | undefined {
  const remoteMap = instance.remoteHandler?.idToRemoteMap;
  const entry = remoteMap?.[id];
  if (!entry) return undefined;
  const mod = instance.moduleCache?.get(entry.name);
  if (!mod) return undefined;
  const { remoteSnapshot } =
    instance.snapshotHandler?.getGlobalRemoteInfo(mod.remoteInfo) || {};
  return {
    name: mod.remoteInfo.name,
    alias: mod.remoteInfo.alias,
    expose: entry.expose,
    snapshot: remoteSnapshot,
  };
}

function getTargetModuleInfo(
  id: string,
  instance?: ModuleFederation | null,
  resolvedRemoteInfo?: ResolvedRemoteAssetInfo,
):
  | {
      module: BasicProviderModuleInfo['modules'][0];
      publicPath: string;
      remoteEntry: string;
    }
  | undefined {
  if (!instance) {
    return;
  }
  const loadedRemoteInfo =
    resolvedRemoteInfo || getLoadedRemoteInfoForAssets(id, instance);
  if (!loadedRemoteInfo) {
    return;
  }
  const { snapshot } = loadedRemoteInfo;
  if (!snapshot) {
    return;
  }
  const publicPath = resolveBrowserPublicPath(snapshot);
  if (!publicPath) {
    return;
  }
  const modules =
    'modules' in snapshot && Array.isArray(snapshot.modules)
      ? snapshot.modules
      : [];
  const targetModule = modules.find(
    (m) => m.modulePath === loadedRemoteInfo.expose,
  );
  if (!targetModule) {
    return;
  }

  const remoteEntry = 'remoteEntry' in snapshot ? snapshot.remoteEntry : '';
  if (!remoteEntry) {
    return;
  }
  return {
    module: targetModule,
    publicPath,
    remoteEntry,
  };
}

export function collectSSRAssetDescriptors(
  options: {
    id: string;
    instance?: ModuleFederation | null;
    injectScript?: boolean;
    injectLink?: boolean;
  },
  resolvedRemoteInfo?: ResolvedRemoteAssetInfo,
): SSRAssetDescriptors {
  const { id, injectLink = true, injectScript = false, instance } = options;
  const stylesheetHrefs: string[] = [];
  const scriptSrcs: string[] = [];
  if (!instance || (!injectLink && !injectScript)) {
    return { scriptSrcs, stylesheetHrefs };
  }

  const moduleAndPublicPath = getTargetModuleInfo(
    id,
    instance,
    resolvedRemoteInfo,
  );
  if (!moduleAndPublicPath) {
    return { scriptSrcs, stylesheetHrefs };
  }
  const { module: targetModule, publicPath, remoteEntry } = moduleAndPublicPath;
  if (injectLink) {
    const seenStylesheetHrefs = new Set<string>();
    [
      ...(targetModule.assets?.css?.sync || []),
      ...(targetModule.assets?.css?.async || []),
    ]
      .sort()
      .forEach((file) => {
        const href = resolveBrowserAssetUrl(publicPath, file);
        if (seenStylesheetHrefs.has(href)) {
          return;
        }
        seenStylesheetHrefs.add(href);
        stylesheetHrefs.push(href);
      });
  }

  if (injectScript) {
    scriptSrcs.push(resolveBrowserAssetUrl(publicPath, remoteEntry));
    [...(targetModule.assets?.js?.sync || [])].sort().forEach((file) => {
      scriptSrcs.push(resolveBrowserAssetUrl(publicPath, file));
    });
  }

  return { scriptSrcs, stylesheetHrefs };
}

export function renderScriptAssets(scriptSrcs: string[]) {
  return scriptSrcs.map((src) => (
    <script key={src} async={true} src={src} crossOrigin="anonymous" />
  ));
}

export const DelayedLoading = ({
  delayLoading,
  children,
}: {
  delayLoading?: number;
  children: React.ReactNode;
}) => {
  const [show, setShow] = useState(!delayLoading);

  useEffect(() => {
    if (!delayLoading) {
      setShow(true);
      return;
    }
    setShow(false);
    const timer = setTimeout(() => {
      setShow(true);
    }, delayLoading);
    return () => clearTimeout(timer);
  }, [delayLoading]);

  if (!delayLoading) {
    return <>{children}</>;
  }
  return show ? <>{children}</> : null;
};

type StylesheetSubscriber = (hrefs: ReadonlySet<string>) => void;

type HeadStylesheetStore = {
  document: Document;
  head: HTMLHeadElement | null;
  hrefs: ReadonlySet<string>;
  observer: MutationObserver;
  subscribers: Set<StylesheetSubscriber>;
};

let emptyHrefs: ReadonlySet<string> | undefined;
function getEmptyHrefs(): ReadonlySet<string> {
  return (emptyHrefs ??= new Set<string>());
}

let stylesheetStores: WeakMap<Document, HeadStylesheetStore> | undefined;
function getStylesheetStores(): WeakMap<Document, HeadStylesheetStore> {
  return (stylesheetStores ??= new WeakMap<Document, HeadStylesheetStore>());
}

function isActiveStylesheet(link: HTMLLinkElement) {
  const rel = link.rel.toLowerCase().split(/\s+/u);
  const media = link.media.trim().toLowerCase();
  const type = link.type.trim().toLowerCase().split(';', 1)[0].trim();

  return (
    rel.includes('stylesheet') &&
    !rel.includes('alternate') &&
    !link.disabled &&
    !link.hasAttribute('disabled') &&
    (!media || media === 'all') &&
    (!type || type === 'text/css')
  );
}

function collectHeadStylesheetHrefs(document: Document) {
  const hrefs = new Set<string>();
  document.head
    ?.querySelectorAll<HTMLLinkElement>('link[href]')
    .forEach((link) => {
      if (isActiveStylesheet(link)) {
        hrefs.add(link.href);
      }
    });
  return hrefs;
}

function haveSameHrefs(
  current: ReadonlySet<string>,
  next: ReadonlySet<string>,
) {
  if (current.size !== next.size) {
    return false;
  }
  for (const href of current) {
    if (!next.has(href)) {
      return false;
    }
  }
  return true;
}

function observeHead(store: HeadStylesheetStore) {
  store.observer.disconnect();
  const { document, head, observer } = store;

  if (head) {
    observer.observe(head, {
      attributes: true,
      attributeFilter: ['disabled', 'href', 'media', 'rel', 'type'],
      childList: true,
      subtree: true,
    });
  }

  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true });
  }
}

function refreshHeadStylesheets(store: HeadStylesheetStore) {
  if (!store.subscribers.size) {
    return;
  }

  const head = store.document.head;
  if (head !== store.head) {
    store.head = head;
    observeHead(store);
  }

  const hrefs = collectHeadStylesheetHrefs(store.document);
  if (haveSameHrefs(store.hrefs, hrefs)) {
    return;
  }

  store.hrefs = hrefs;
  store.subscribers.forEach((subscriber) => subscriber(hrefs));
}

function getStylesheetStore(document: Document) {
  const stores = getStylesheetStores();
  const current = stores.get(document);
  if (current) {
    return current;
  }

  const MutationObserverCtor =
    document.defaultView?.MutationObserver ?? globalThis.MutationObserver;
  let store: HeadStylesheetStore;
  const observer = new MutationObserverCtor(() =>
    refreshHeadStylesheets(store),
  );
  store = {
    document,
    head: document.head,
    hrefs: collectHeadStylesheetHrefs(document),
    observer,
    subscribers: new Set(),
  };
  observeHead(store);
  stores.set(document, store);
  return store;
}

function subscribeToHeadStylesheets(
  document: Document,
  subscriber: StylesheetSubscriber,
) {
  const store = getStylesheetStore(document);
  let subscribed = true;
  store.subscribers.add(subscriber);
  subscriber(store.hrefs);

  return () => {
    if (!subscribed) {
      return;
    }
    subscribed = false;
    store.subscribers.delete(subscriber);
    if (!store.subscribers.size) {
      store.observer.disconnect();
      const stores = getStylesheetStores();
      if (stores.get(document) === store) {
        stores.delete(document);
      }
    }
  };
}

function resolveHref(href: string, document: Document) {
  try {
    return new URL(href, document.baseURI).href;
  } catch {
    return href;
  }
}

export function HydratedStylesheetAssets({ hrefs }: { hrefs: string[] }) {
  const firstLinkRef = useRef<HTMLLinkElement | null>(null);
  const ownerDocumentRef = useRef<Document | null>(null);
  const [headHrefs, setHeadHrefs] =
    useState<ReadonlySet<string>>(getEmptyHrefs);

  useEffect(() => {
    const link = firstLinkRef.current;
    if (!link) {
      return;
    }

    const ownerDocument = link.ownerDocument;
    ownerDocumentRef.current = ownerDocument;
    if (
      link.getRootNode() !== ownerDocument ||
      ownerDocument.head?.contains(link)
    ) {
      return;
    }

    return subscribeToHeadStylesheets(ownerDocument, setHeadHrefs);
  }, []);

  return (
    <>
      {hrefs.map((href, index) =>
        ownerDocumentRef.current &&
        headHrefs.has(resolveHref(href, ownerDocumentRef.current)) ? null : (
          <link
            key={href}
            ref={index === 0 ? firstLinkRef : undefined}
            href={href}
            rel="stylesheet"
            type="text/css"
          />
        ),
      )}
    </>
  );
}
