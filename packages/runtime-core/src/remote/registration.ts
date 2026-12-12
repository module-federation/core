import type { ModuleFederation } from '../core';
import { globalLoading } from '../global';
import type { Module } from '../module';
import type { RemoteInfo } from '../type';

type EntryLoading = NonNullable<(typeof globalLoading)[string]>;

// A match has its own RemoteInfo, even when the user registers the same Remote
// object again. Keep its owner through resolution without changing hook payloads.
const owners = new WeakMap<RemoteInfo, RemoteRegistration>();

export class RemoteRegistration {
  private supersededAttempts?: WeakMap<Promise<unknown>, RemoteRegistration>;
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

  // Callers sharing one superseded manifest still initialize its fallback once.
  // The registration itself stays live for the retry.
  isolateAttempt(info: RemoteInfo, loading: Promise<unknown>) {
    if (this.retired) return;
    this.supersededAttempts ??= new WeakMap();
    let attempt = this.supersededAttempts.get(loading);
    if (!attempt) {
      attempt = new RemoteRegistration(this.host);
      attempt.detach();
      this.supersededAttempts.set(loading, attempt);
    }
    attempt.bind(info);
  }

  private detach() {
    this.retiredModules = new Map();
    this.entries = {};
    return this.retiredModules;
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
    const modules = this.detach();
    if (module) modules.set(name, module);
    const { entry } = this;
    if (entry && globalLoading[entry.key] === entry.loading) {
      this.entries[entry.key] = entry.loading;
      delete globalLoading[entry.key];
      return entry.info;
    }
    return undefined;
  }
}
