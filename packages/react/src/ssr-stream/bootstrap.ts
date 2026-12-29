import type { BridgeStreamBrowserRuntime, BridgeStreamFrame } from './protocol';

export interface BridgeBootstrapOptions {
  timeoutMs?: number;
  claimTimeoutMs?: number;
  nonce?: string;
  maxQueuedBytes?: number;
}

/** Serialized into the head: keep every runtime dependency inside this function. */
export function bridgeStreamBootstrap(
  options: BridgeBootstrapOptions = {},
): void {
  const global = window as unknown as {
    __MF_BRIDGE_SSR__?: BridgeStreamBrowserRuntime;
  };
  if (global.__MF_BRIDGE_SSR__) return;
  const entries: Record<string, any> = Object.create(null);
  const activeIds = new Set<string>();
  const stylesheets = new Map<
    string,
    {
      link: HTMLLinkElement;
      ready: Promise<void>;
      users: number;
      /** 0 = pending, 1 = loaded, 2 = failed */
      status: number;
      owned: boolean;
      detach(): void;
    }
  >();
  let encoder: TextEncoder | undefined;
  const encodeUtf8 = (text: string) =>
    (encoder ||= new TextEncoder()).encode(text);
  const releaseStyles = (state: any) => {
    (state.releaseStyles || []).forEach((release: () => void) => release());
    state.releaseStyles = [];
  };
  const acquireStylesheet = (href: string) => {
    const url = new URL(href, document.baseURI).href;
    let resource = stylesheets.get(url);
    if (!resource) {
      const existing = Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[href]'),
      ).find((link) => {
        const rel = link.rel.toLowerCase().split(/\s+/);
        const media = link.media.trim().toLowerCase();
        const type = link.type.trim().toLowerCase().split(';', 1)[0].trim();
        return (
          rel.indexOf('stylesheet') !== -1 &&
          rel.indexOf('alternate') === -1 &&
          !link.disabled &&
          !link.hasAttribute('disabled') &&
          (!media || media === 'all') &&
          (!type || type === 'text/css') &&
          link.href === url
        );
      });
      const link = existing || document.createElement('link');
      let resolve!: () => void;
      let reject!: (reason: unknown) => void;
      const ready = new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      // A metadata validation failure can release a partly acquired resource set.
      void ready.catch(() => {});
      const value = {
        link,
        ready,
        users: 0,
        status: 0,
        owned: !existing,
        detach() {
          link.removeEventListener('load', loaded);
          link.removeEventListener('error', failed);
        },
      };
      const loaded = () => {
        if (value.status) return;
        value.status = 1;
        value.detach();
        resolve();
      };
      const failed = () => {
        if (value.status) return;
        value.status = 2;
        value.detach();
        reject(Error(`Bridge stylesheet failed to load: ${url}`));
      };
      resource = value;
      stylesheets.set(url, value);
      link.addEventListener('load', loaded);
      link.addEventListener('error', failed);
      if (!existing) {
        link.rel = 'stylesheet';
        link.href = url;
        if (options.nonce) link.nonce = options.nonce;
        document.head.appendChild(link);
      }
      // Existing links may have finished loading before bootstrap was installed.
      // Reading sheet is cross-origin safe; inspecting cssRules would not be.
      if (link.sheet) loaded();
    }
    const value = resource;
    value.users++;
    let released = false;
    return {
      ready: value.ready,
      release() {
        if (released) return;
        released = true;
        value.users--;
        // Remove pending or failed owned entries once no instance holds them so
        // component-level retries can create a fresh stylesheet load.
        if (!value.users && value.status !== 1) {
          value.detach();
          stylesheets.delete(url);
          // Existing page styles belong to the document, not to this instance.
          if (value.owned) value.link.remove();
        }
      },
    };
  };
  const timeout = options.timeoutMs || 30000;
  const claimTimeout = options.claimTimeoutMs || Math.min(timeout, 5000);
  const limit = options.maxQueuedBytes || 8 * 1024 * 1024;
  // This bootstrap is serialized into HTML and must remain self-contained.
  const frameError = (frame: Extract<BridgeStreamFrame, { type: 'error' }>) =>
    Object.assign(
      Error(frame.message),
      Number.isInteger(frame.status) &&
        frame.status! >= 400 &&
        frame.status! <= 599
        ? { status: frame.status }
        : {},
    );
  const isLocalRecovery = (id: string, state?: any) =>
    Boolean(
      state?.local ||
      document.getElementById(id)?.hasAttribute('data-mf-bridge-fallback'),
    );
  const hasCsrFallback = (id: string, state?: any) =>
    Boolean(
      state?.csrFallback ||
      document.getElementById(id)?.hasAttribute('data-mf-bridge-csr-fallback'),
    );
  let redirecting = false;
  let leaving = false;
  let observing = false;
  const observer = new MutationObserver(() => {
    activeIds.forEach((id) => {
      const state = entries[id];
      if (!state) {
        activeIds.delete(id);
        return;
      }
      if (state.pending.length) drain(id);
      finish(id, state);
    });
    stopObservingIfIdle();
  });
  const ensureObserving = () => {
    if (!observing && activeIds.size && !leaving) {
      observing = true;
      observer.observe(document.documentElement, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
  };
  const stopObservingIfIdle = () => {
    if (observing && !activeIds.size) {
      observing = false;
      observer.disconnect();
    }
  };
  const showError = () => {
    if (document.getElementById('mf-bridge-fatal-error')) return;
    const element = document.createElement('div');
    element.id = 'mf-bridge-fatal-error';
    element.setAttribute('role', 'alert');
    element.textContent =
      'The application could not be loaded. Please try again.';
    (document.body || document.documentElement).appendChild(element);
  };
  const fallback = (error?: unknown) => {
    if (leaving || redirecting) return;
    // Switching to CSR would replay the same conflicting Service request.
    if ((error as { status?: number } | undefined)?.status === 409) return;
    const url = new URL(window.location.href);
    let csr = '';
    url.searchParams.forEach((value, name) => {
      if (name === 'csr') csr = value;
    });
    if (csr) {
      showError();
      return;
    }
    redirecting = true;
    url.searchParams.set('csr', '1');
    window.location.replace(url.toString());
  };
  type PullQueue<T> = {
    stream: ReadableStream<T>;
    push(value: T, bytes: number, limitMessage: string): void;
    close(): void;
    fail(reason: unknown): void;
  };
  const createPullQueue = <T>(
    onCancel: (reason: unknown) => void,
  ): PullQueue<T> => {
    const queue: { value: T; bytes: number }[] = [];
    let bytes = 0;
    let wants = false;
    let ended = false;
    let controller: ReadableStreamDefaultController<T> | undefined;
    const pump = () => {
      if (!controller || !wants) return;
      if (queue.length) {
        const next = queue.shift()!;
        bytes -= next.bytes;
        wants = false;
        controller.enqueue(next.value);
      } else if (ended) {
        wants = false;
        controller.close();
        controller = undefined;
      }
    };
    const stream = new ReadableStream<T>(
      {
        start(c) {
          controller = c;
        },
        pull() {
          wants = true;
          pump();
        },
        cancel(reason) {
          controller = undefined;
          queue.length = 0;
          bytes = 0;
          onCancel(reason);
        },
      },
      { highWaterMark: 0 },
    );
    return {
      stream,
      push(value, itemBytes, limitMessage) {
        bytes += itemBytes;
        if (bytes > limit) throw Error(limitMessage);
        queue.push({ value, bytes: itemBytes });
        pump();
      },
      close() {
        ended = true;
        pump();
      },
      fail(reason) {
        queue.length = 0;
        bytes = 0;
        controller?.error(reason);
        controller = undefined;
      },
    };
  };
  const teardown = (
    id: string,
    state: any,
    error: unknown,
    tombstone: boolean,
  ) => {
    activeIds.delete(id);
    stopObservingIfIdle();
    clearTimeout(state.timer);
    clearTimeout(state.fallbackTimer);
    state.fallbackTimer = undefined;
    releaseStyles(state);
    state.pending = [];
    state.queuedBytes = 0;
    if (tombstone) {
      entries[id] = null;
      state.container = undefined;
      state.snapshot = undefined;
      state.cancelled = true;
    }
    state.updateChannel?.fail(error);
    state.flightChannel?.fail(error);
    if (!state.meta) state.rejectClient(error);
    if (!state.complete) {
      if (!tombstone) state.complete = true;
      state.reject(error);
      state.rejectReady(error);
    }
  };
  const fail = (id: string, state: any, error: unknown) => {
    if (state.cancelled || state.complete) return;
    const local = isLocalRecovery(id, state);
    const csrFallback = hasCsrFallback(id, state);
    teardown(id, state, error, false);
    if (local) return;
    if (csrFallback) {
      if (!state.claimed) {
        state.fallbackTimer = setTimeout(() => {
          state.fallbackTimer = undefined;
          if (!state.claimed && !state.cancelled) fallback(error);
        }, claimTimeout);
      }
      return;
    }
    fallback(error);
  };
  const decodeFlight = (
    data: string,
    encoding?: 'utf8' | 'base64',
  ): Uint8Array => {
    if (encoding === 'base64') {
      const binary = atob(data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    }
    return encodeUtf8(data);
  };
  const expect = (id: string, local = false) => {
    // A null tombstone rejects late frames without retaining a released session.
    if (id in entries) {
      if (local && entries[id]) entries[id].local = true;
      return;
    }
    let resolve: (value: any) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const done = new Promise<any>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    done.catch(() => {});
    let resolveReady: (value: any) => void = () => {};
    let rejectReady: (reason: unknown) => void = () => {};
    const ready = new Promise<any>((yes, no) => {
      resolveReady = yes;
      rejectReady = no;
    });
    ready.catch(() => {});
    let resolveClient: (value: any) => void = () => {};
    let rejectClient: (reason: unknown) => void = () => {};
    const clientReady = new Promise<any>((yes, no) => {
      resolveClient = yes;
      rejectClient = no;
    });
    clientReady.catch(() => {});
    let resolvePainted: () => void = () => {};
    const painted = new Promise<void>((yes) => {
      resolvePainted = yes;
    });
    const state: any = {
      done,
      ready,
      clientReady,
      painted,
      resolveReady,
      rejectReady,
      resolveClient,
      rejectClient,
      resolvePainted,
      resolve,
      reject,
      pending: [],
      queuedBytes: 0,
      complete: false,
      cancelled: false,
      local,
      hasHTML: false,
      hasData: false,
      stylesReady: true,
    };
    entries[id] = state;
    activeIds.add(id);
    ensureObserving();
    state.timer = setTimeout(
      () => fail(id, state, Error('Bridge stream timed out')),
      timeout,
    );
  };
  const insert = (container: HTMLElement, html: string, state: any) => {
    const template = document.createElement('template');
    template.innerHTML = html;
    // appendChild moves the fragment's children. Capture references before it is emptied.
    const scripts = Array.from(template.content.querySelectorAll('script'));
    scripts.forEach((script) => {
      if (script.src || script.type === 'module') {
        throw Error('Bridge SSR supports inline classic scripts only');
      }
    });
    const firstHTML = !state.hasHTML;
    if (firstHTML) {
      container.replaceChildren();
      state.hasHTML = true;
    }
    container.appendChild(template.content);
    if (firstHTML) state.resolvePainted();
    scripts.forEach((old) => {
      const type = old.getAttribute('type');
      if (
        type &&
        type !== 'text/javascript' &&
        type !== 'application/javascript'
      )
        return;
      const script = document.createElement('script');
      Array.from(old.attributes).forEach((attribute) => {
        script.setAttribute(attribute.name, attribute.value);
      });
      // Nonces can be hidden by getAttribute/attribute enumeration after DOM insertion.
      if (options.nonce || old.nonce) script.nonce = options.nonce || old.nonce;
      script.textContent = old.textContent;
      let executionError: unknown;
      const onError = (event: ErrorEvent) => {
        executionError = event.error || Error(event.message);
      };
      window.addEventListener('error', onError);
      try {
        old.replaceWith(script);
      } finally {
        window.removeEventListener('error', onError);
        // Application scripts are part of the producer's React tree. Preserve
        // their position for hydration; only Fizz transport instructions vanish.
        if (script.hasAttribute('data-mf-react-transport')) script.remove();
      }
      if (executionError) throw executionError;
    });
  };
  const finish = (id: string, state: any) => {
    if (
      !state.streamDone ||
      !state.stylesReady ||
      state.complete ||
      state.cancelled
    )
      return;
    if (!state.flightOnly) {
      const container = document.getElementById(id);
      if (!container) return;
      // React 19 may schedule its boundary insertion after the last script returns.
      // Wait for the DOM state, keeping the watchdog active until it really completes.
      const comments = document.createTreeWalker(container, 128);
      let pending = false;
      let comment: Node | null;
      while ((comment = comments.nextNode())) {
        if (comment.nodeValue === '$!') {
          fail(id, state, Error('Bridge boundary requires client rendering'));
          return;
        }
        if (comment.nodeValue === '$?' || comment.nodeValue === '$~')
          pending = true;
      }
      if (pending) return;
      if (!state.hasHTML) container.replaceChildren();
    }
    state.complete = true;
    activeIds.delete(id);
    stopObservingIfIdle();
    clearTimeout(state.timer);
    clearTimeout(state.fallbackTimer);
    state.fallbackTimer = undefined;
    releaseStyles(state);
    const value = {
      snapshot: state.snapshot,
      client: state.client,
      identifierPrefix: state.identifierPrefix,
      ...(state.mode ? { mode: state.mode } : {}),
      ...(state.flightChannel ? { flight: state.flightChannel.stream } : {}),
    };
    state.resolve(value);
    if (!state.progressive && !state.flightOnly) state.resolveReady(value);
  };
  const blockedByDomOrStyles = (
    frame: BridgeStreamFrame,
    state: any,
    container: HTMLElement | null,
  ) =>
    ((frame.type === 'html' ||
      frame.type === 'ready' ||
      (frame.type === 'done' && !state.flightOnly)) &&
      (!container || !state.stylesReady)) ||
    (frame.type === 'done' && state.flightOnly && !state.stylesReady);
  const drain = (id: string) => {
    const state = entries[id];
    if (!state || state.cancelled || state.complete) return;
    while (state.pending.length) {
      const next = state.pending[0];
      const frame = next.frame as BridgeStreamFrame;
      const container = document.getElementById(id);
      if (blockedByDomOrStyles(frame, state, container)) return;
      state.pending.shift();
      state.queuedBytes -= next.bytes;
      try {
        if (state.streamDone) throw Error('Bridge frame after completion');
        if (frame.type === 'error') throw frameError(frame);
        if (frame.type === 'meta') {
          if (state.meta || !frame.identifierPrefix) {
            throw Error('Invalid Bridge stream metadata');
          }
          if (
            frame.mode !== undefined &&
            frame.mode !== 'ssr' &&
            frame.mode !== 'rsc'
          )
            throw Error('Unsupported Bridge stream mode');
          if (
            frame.hydration !== undefined &&
            frame.hydration !== 'progressive' &&
            frame.hydration !== 'flight'
          )
            throw Error('Unsupported Bridge hydration mode');
          if (frame.hydration === 'flight' && frame.mode !== 'rsc')
            throw Error('Unsupported Bridge hydration mode');
          state.mode = frame.mode;
          state.progressive = frame.hydration === 'progressive';
          state.flightOnly = frame.hydration === 'flight';
          state.client = frame.client;
          state.meta = true;
          state.identifierPrefix = frame.identifierPrefix;
          if (state.mode === 'rsc') {
            state.flightChannel = createPullQueue<Uint8Array>((reason) => {
              if (!state.cancelled && !state.complete)
                fail(
                  id,
                  state,
                  reason || Error('Bridge flight stream cancelled'),
                );
            });
          }
          if (
            frame.stylesheets !== undefined &&
            (!Array.isArray(frame.stylesheets) ||
              frame.stylesheets.some(
                (href) => typeof href !== 'string' || !href.trim(),
              ))
          )
            throw Error('Invalid Bridge stylesheet metadata');
          state.resolveClient(state.client);
          if (frame.stylesheets?.length) {
            state.stylesReady = false;
            const resources = Array.from(new Set(frame.stylesheets)).map(
              (href) => {
                const resource = acquireStylesheet(href);
                (state.releaseStyles ||= []).push(resource.release);
                return resource.ready;
              },
            );
            Promise.all(resources).then(
              () => {
                if (state.cancelled || state.complete || leaving) return;
                state.stylesReady = true;
                drain(id);
              },
              (error) => fail(id, state, error),
            );
          }
          if (state.flightOnly) {
            state.resolveReady({
              snapshot: undefined,
              client: state.client,
              identifierPrefix: state.identifierPrefix,
              mode: state.mode,
              flight: state.flightChannel?.stream,
            });
          }
        } else if (!state.meta) throw Error('Missing Bridge stream metadata');
        else if (frame.type === 'client') {
          if (
            !state.client ||
            frame.client.name !== state.client.name ||
            frame.client.snapshot.buildVersion !==
              state.client.snapshot.buildVersion
          )
            throw Error('Invalid Bridge client update');
          // Keep the reference already returned with readiness. Late nested
          // dependencies become visible to the same mounted client scope.
          state.client.dependencies = frame.client.dependencies;
        } else if (frame.type === 'html') {
          if (
            state.flightOnly ||
            state.hasData ||
            typeof frame.html !== 'string'
          )
            throw Error('Invalid Bridge HTML frame');
          insert(container!, frame.html, state);
        } else if (frame.type === 'ready') {
          if (!state.progressive || state.hasInitialData || !state.hasHTML)
            throw Error('Invalid Bridge hydration readiness');
          state.hasInitialData = true;
          state.snapshot = frame.snapshot;
          state.updateChannel = createPullQueue<unknown>((reason) => {
            if (!state.cancelled && !state.complete)
              fail(id, state, reason || Error('Bridge data stream cancelled'));
          });
          state.resolveReady({
            snapshot: frame.snapshot,
            client: state.client,
            identifierPrefix: state.identifierPrefix,
            ...(state.mode ? { mode: state.mode } : {}),
            updates: state.updateChannel.stream,
            ...(state.flightChannel
              ? { flight: state.flightChannel.stream }
              : {}),
          });
        } else if (frame.type === 'update') {
          if (!state.hasInitialData || state.hasData)
            throw Error('Unexpected Bridge data update');
          const updateBytes =
            next.bytes || encodeUtf8(JSON.stringify(frame)).byteLength;
          state.updateChannel.push(
            frame.value,
            updateBytes,
            'Bridge pending data exceeds limit',
          );
        } else if (frame.type === 'data') {
          if (state.flightOnly || state.hasData)
            throw Error('Duplicate Bridge snapshot');
          state.snapshot = frame.snapshot;
          state.hasData = true;
        } else if (frame.type === 'flight') {
          if (
            state.mode !== 'rsc' ||
            typeof frame.data !== 'string' ||
            (frame.encoding !== undefined &&
              frame.encoding !== 'utf8' &&
              frame.encoding !== 'base64')
          )
            throw Error('Unexpected Bridge flight frame');
          const chunk = decodeFlight(frame.data, frame.encoding);
          state.flightChannel.push(
            chunk,
            chunk.byteLength,
            'Bridge pending flight data exceeds limit',
          );
        } else if (frame.type === 'done') {
          if (!state.flightOnly) {
            if (!state.hasData && !state.hasInitialData)
              throw Error('Missing Bridge snapshot');
            if (state.progressive && !state.hasInitialData)
              throw Error('Missing Bridge hydration readiness');
          }
          state.streamDone = true;
          state.updateChannel?.close();
          state.flightChannel?.close();
          finish(id, state);
        } else throw Error('Unknown Bridge stream frame');
      } catch (error) {
        fail(id, state, error);
        return;
      }
    }
  };
  const runtime: BridgeStreamBrowserRuntime = {
    expect,
    get(id) {
      return entries[id] || undefined;
    },
    claim(id, container) {
      const state = entries[id];
      if (!state || state.cancelled) return undefined;
      if (state.container && state.container !== container) {
        fail(
          id,
          state,
          Error('Bridge instance claimed by multiple containers'),
        );
        return undefined;
      }
      state.container = container;
      state.claimed = true;
      clearTimeout(state.fallbackTimer);
      state.fallbackTimer = undefined;
      if (container.hasAttribute('data-mf-bridge-fallback')) state.local = true;
      if (container.hasAttribute('data-mf-bridge-csr-fallback'))
        state.csrFallback = true;
      drain(id);
      return state;
    },
    release(id, container) {
      const state = entries[id];
      if (!state || (state.container && state.container !== container)) return;
      teardown(id, state, Error('Bridge instance unmounted'), true);
    },
    accept(id, frame) {
      expect(id);
      const state = entries[id];
      if (!state || state.cancelled) return;
      if (state.complete) {
        if (!isLocalRecovery(id, state) && !hasCsrFallback(id, state)) {
          fallback(Error('Bridge frame after completion'));
        }
        return;
      }
      try {
        // A server failure must not wait behind HTML held for pending CSS.
        if (frame.type === 'error') {
          fail(id, state, frameError(frame));
          return;
        }
        const willQueue =
          state.pending.length > 0 ||
          blockedByDomOrStyles(frame, state, document.getElementById(id));
        const bytes = willQueue
          ? encodeUtf8(JSON.stringify(frame)).byteLength
          : 0;
        if (bytes && state.queuedBytes + bytes > limit)
          throw Error('Bridge pending frames exceed limit');
        state.pending.push({ frame, bytes });
        state.queuedBytes += bytes;
        drain(id);
      } catch (error) {
        fail(id, state, error);
      }
    },
    fallback,
  };
  global.__MF_BRIDGE_SSR__ = runtime;
  window.addEventListener(
    'pagehide',
    () => {
      leaving = true;
      observing = false;
      observer.disconnect();
      Object.keys(entries).forEach((id) => {
        const state = entries[id];
        if (state) teardown(id, state, Error('Bridge document unloaded'), true);
      });
    },
    { once: true },
  );
}
