import type { ModuleFederation } from '../core';
import { globalLoading } from '../global';
import type { Module } from '../module';
import type { RemoteInfo } from '../type';

type EntryLoading = NonNullable<(typeof globalLoading)[string]>;

// A match has its own RemoteInfo, even when the user registers the same Remote
// object again. Keep its owner through resolution without changing hook payloads.
const owners = new WeakMap<RemoteInfo, RemoteRegistration>();

export class RemoteRegistration {
  private retiredModules?: Map<string, Module>;
  entries = globalLoading;
  private entry?: { info: RemoteInfo; key: string; loading: EntryLoading };

  constructor(private readonly host: ModuleFederation) {}

  static of(info: RemoteInfo) {
    return owners.get(info);
  }

  bind(info: RemoteInfo) {
    owners.set(info, this);
  }

  get moduleCache() {
    return this.retiredModules ?? this.host.moduleCache;
  }

  get retired() {
    return this.retiredModules !== undefined;
  }

  trackEntry(info: RemoteInfo, key: string, loading: EntryLoading) {
    if (!this.retired && this.entry?.loading !== loading) {
      this.entry = { info, key, loading };
    }
  }

  // Move the in-flight work with its callers. A subsequent match starts with
  // the host's live module cache and the normal cross-host entry cache.
  retire(name: string): RemoteInfo | undefined {
    const module = this.host.moduleCache.get(name);
    this.retiredModules = new Map();
    if (module) this.retiredModules.set(name, module);
    this.entries = {};
    const { entry } = this;
    if (entry && globalLoading[entry.key] === entry.loading) {
      this.entries[entry.key] = entry.loading;
      delete globalLoading[entry.key];
      return entry.info;
    }
    return undefined;
  }
}
