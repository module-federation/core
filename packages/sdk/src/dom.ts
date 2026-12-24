import type { CreateLinkHookDom, CreateScriptHookDom } from './types';
import { warn } from './utils';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function safeWrapper<T extends (...args: Array<any>) => any>(
  callback: T,
  disableWarn?: boolean,
): Promise<ReturnType<T> | undefined> {
  try {
    const res = await callback();
    return res;
  } catch (e) {
    !disableWarn && warn(e);
    return;
  }
}

export function isStaticResourcesEqual(url1: string, url2: string): boolean {
  const REG_EXP = /^(https?:)?\/\//i;
  // Transform url1 and url2 into relative paths
  const relativeUrl1 = url1.replace(REG_EXP, '').replace(/\/$/, '');
  const relativeUrl2 = url2.replace(REG_EXP, '').replace(/\/$/, '');
  // Check if the relative paths are identical
  return relativeUrl1 === relativeUrl2;
}

function observeAsset(
  element: HTMLScriptElement | HTMLLinkElement,
  info: {
    url: string;
    cb?: (value: void | PromiseLike<void>) => void;
    onErrorCallback?: (error: Error) => void;
  },
  timeout: number,
  remove = true,
  finishScript?: () => Error | null,
) {
  type Completion = (event: Event | string) => unknown;
  const complete = (
    previous: Completion | null,
    event: Event | string,
    timedOut = false,
  ) => {
    clearTimeout(timer);
    const executionError = finishScript?.();
    element.onload = element.onerror = null;
    if (remove) safeWrapper(() => element.parentNode?.removeChild(element));
    const notify = () => {
      if (timedOut || (typeof event !== 'string' && event?.type === 'error')) {
        const kind = finishScript ? 'Script' : 'Link';
        const name = kind + 'NetworkError';
        const reason = finishScript
          ? 'the script URL is unreachable or the server returned an error (network failure, 404, CORS, etc.)'
          : 'the URL is unreachable or the server returned an error.';
        const failure = new Error(
          !timedOut
            ? `${name}: Failed to load ${kind.toLowerCase()} "${info.url}" - ${reason}`
            : `${name}: ${kind} "${info.url}" timed out.`,
        );
        failure.name = name;
        info.onErrorCallback?.(failure);
      } else if (executionError) info.onErrorCallback?.(executionError);
      else info.cb?.();
    };
    const result = previous?.(event);
    // Existing script handlers may finish asynchronously. Links have
    // always notified synchronously, even when their handler returns a promise.
    if (finishScript && result instanceof Promise) {
      return result.then((value) => {
        notify();
        return value;
      });
    }
    notify();
    return result;
  };
  const handler = (previous: Completion | null) => {
    const run = (event: Event | string) => complete(previous, event);
    return finishScript ? async (event: Event | string) => run(event) : run;
  };
  element.onerror = handler(element.onerror as Completion | null);
  element.onload = handler(element.onload as Completion | null);
  const timer = setTimeout(() => complete(null, 'timeout', true), timeout);
}

export function createScript(info: {
  url: string;
  cb?: (value: void | PromiseLike<void>) => void;
  onErrorCallback?: (error: Error) => void;
  attrs?: Record<string, any>;
  needDeleteScript?: boolean;
  /** Set to false when a separate evaluator must run its own script hook. */
  reuse?: boolean;
  createScriptHook?: CreateScriptHookDom;
}): { script: HTMLScriptElement; needAttach: boolean } {
  // Retrieve the existing script element by its src attribute
  let script: HTMLScriptElement | null = null;
  let needAttach = true;
  let timeout = 20000;
  const scripts =
    info.reuse === false ? [] : document.getElementsByTagName('script');

  for (let i = 0; i < scripts.length; i++) {
    const s = scripts[i];
    const scriptSrc = s.getAttribute('src');
    if (scriptSrc && isStaticResourcesEqual(scriptSrc, info.url)) {
      script = s;
      needAttach = false;
      break;
    }
  }

  if (!script) {
    const attrs = info.attrs;
    script = document.createElement('script');
    script.type = attrs?.['type'] === 'module' ? 'module' : 'text/javascript';
    const createScriptRes = info.createScriptHook?.(info.url, attrs);
    if (createScriptRes && createScriptRes instanceof HTMLScriptElement) {
      script = createScriptRes;
    } else if (createScriptRes) {
      script = createScriptRes.script || script;
      timeout = createScriptRes.timeout || timeout;
    }
    if (!script.src) {
      script.src = info.url;
    }
    if (attrs && !createScriptRes) {
      Object.keys(attrs).forEach((name) => {
        if (script) {
          if (name === 'async' || name === 'defer') {
            script[name] = attrs[name];
            // Attributes that do not exist are considered overridden
          } else if (!script.getAttribute(name)) {
            script.setAttribute(name, attrs[name]);
          }
        }
      });
    }
  }

  // Capture JS runtime errors thrown by this script's IIFE during execution.
  // The browser still fires onload even when the script throws, so without this
  // listener the execution error would silently become an uncaught global exception.
  let executionError: Error | null = null;
  const executionErrorHandler =
    typeof window !== 'undefined'
      ? (evt: ErrorEvent) => {
          if (evt.filename && isStaticResourcesEqual(evt.filename, info.url)) {
            const err = new Error(
              `ScriptExecutionError: Script "${info.url}" loaded but threw a runtime error during execution: ${evt.message} (${evt.filename}:${evt.lineno}:${evt.colno})`,
            );
            err.name = 'ScriptExecutionError';
            executionError = err;
          }
        }
      : null;
  if (executionErrorHandler) {
    window.addEventListener('error', executionErrorHandler);
  }

  observeAsset(script, info, timeout, info.needDeleteScript, () => {
    if (executionErrorHandler)
      window.removeEventListener('error', executionErrorHandler);
    return executionError;
  });

  return { script, needAttach };
}

export function createLink(info: {
  url: string;
  cb?: (value: void | PromiseLike<void>) => void;
  onErrorCallback?: (error: Error) => void;
  attrs: Record<string, string>;
  needDeleteLink?: boolean;
  createLinkHook?: CreateLinkHookDom;
}) {
  // <link rel="preload" href="script.js" as="script">

  // Retrieve the existing script element by its src attribute
  let link: HTMLLinkElement | null = null;
  let needAttach = true;
  let timeout = 20000;
  const links = document.getElementsByTagName('link');
  for (let i = 0; i < links.length; i++) {
    const l = links[i];
    const linkHref = l.getAttribute('href');
    const linkRel = l.getAttribute('rel');
    if (
      linkHref &&
      isStaticResourcesEqual(linkHref, info.url) &&
      linkRel === info.attrs['rel']
    ) {
      link = l;
      needAttach = false;
      break;
    }
  }

  if (!link) {
    link = document.createElement('link');
    link.setAttribute('href', info.url);

    const attrs = info.attrs;
    const result = info.createLinkHook?.(info.url, attrs);
    const options =
      result && result instanceof HTMLLinkElement ? { link: result } : result;
    timeout = options?.timeout || timeout;
    if (options?.link) link = options.link;
    else if (attrs) {
      Object.keys(attrs).forEach((name) => {
        if (link && !link.getAttribute(name)) {
          link.setAttribute(name, attrs[name]);
        }
      });
    }
  }

  if (!needAttach) {
    Promise.resolve().then(() => {
      info?.cb && info?.cb();
    });
    return { link, needAttach };
  }

  observeAsset(link, info, timeout, info.needDeleteLink);
  return { link, needAttach };
}

export function loadScript(
  url: string,
  info: {
    attrs?: Record<string, any>;
    createScriptHook?: CreateScriptHookDom;
  },
) {
  const { attrs = {}, createScriptHook } = info;
  return new Promise<void>((resolve, reject) => {
    const { script, needAttach } = createScript({
      url,
      cb: resolve,
      onErrorCallback: reject,
      attrs: {
        fetchpriority: 'high',
        ...attrs,
      },
      createScriptHook,
      needDeleteScript: true,
    });
    needAttach && document.head.appendChild(script);
  });
}
