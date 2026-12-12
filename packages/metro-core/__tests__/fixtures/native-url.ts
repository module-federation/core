/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 * Licensed under the MIT license.
 *
 * The getters used by HMR, copied from React Native 0.88.1's URL polyfill:
 * https://github.com/react/react-native/blob/c30b7f86850d47422637a64c70508e7411dbd8ea/packages/react-native/Libraries/Blob/URL.js
 *
 * This fixture deliberately retains its IPv6 and origin-normalization behavior.
 * HMR must also work before an application replaces this with a WHATWG polyfill.
 */
export class NativeURL {
  constructor(private readonly _url: string) {}

  get hostname(): string {
    const hostnameMatch = this._url.match(/^https?:\/\/(?:[^@]+@)?([^:/?#]+)/);
    return hostnameMatch ? hostnameMatch[1] : '';
  }

  get origin(): string {
    const matches = this._url.match(/^(https?:\/\/[^/]+)/);
    return matches ? matches[1] : '';
  }

  get pathname(): string {
    const pathMatch = this._url.match(/https?:\/\/[^/]+(\/[^?#]*)?/);
    return pathMatch ? pathMatch[1] || '/' : '/';
  }

  get port(): string {
    const portMatch = this._url.match(/:(\d+)(?=[/?#]|$)/);
    return portMatch ? portMatch[1] : '';
  }

  get protocol(): string {
    const protocolMatch = this._url.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):/);
    return protocolMatch ? protocolMatch[1] + ':' : '';
  }

  get search(): string {
    const searchMatch = this._url.match(/\?([^#]*)/);
    return searchMatch ? `?${searchMatch[1]}` : '';
  }
}

export class UnavailableURL {
  constructor() {
    throw new Error('HMR must not depend on the global URL implementation');
  }
}
