import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import { RUNTIME_003, RUNTIME_013 } from '@module-federation/error-codes';
import type { Manifest } from '@module-federation/sdk/core';
import { ModuleFederation } from '../src';
import { resetFederationGlobalInfo } from '../src/global';
import manifestFixture from './resources/main/federation-manifest.json';

const manifestUrl = 'https://example.test/mf-manifest.json';
const moduleInfo = { name: '@demo/main', entry: manifestUrl };
const manifest = manifestFixture as unknown as Manifest;
const commonKeys = ['manifestUrl', 'moduleInfo', 'resourceOptions'];

function readManifest(
  host: ModuleFederation,
  resourceOptions?: { initiator: 'loadRemote'; id: string },
) {
  return host.snapshotHandler['getManifestJson'](
    manifestUrl,
    moduleInfo,
    {},
    resourceOptions,
  );
}

describe('manifest observation payloads', () => {
  beforeEach(resetFederationGlobalInfo);

  it('creates fresh success and cached payloads with the current host', async () => {
    const before: Array<Record<string, unknown>> = [];
    const after: Array<Record<string, unknown>> = [];
    const response = new Response(JSON.stringify(manifest));
    const fetchManifest = rs.fn(async () => response);
    const replacement = new ModuleFederation({ name: 'manifest-current-host' });
    const host = new ModuleFederation({
      name: 'manifest-original-host',
      plugins: [
        {
          name: 'manifest-context-observer',
          fetch: fetchManifest,
          beforeLoadManifest(args) {
            expect(Object.keys(args)).toEqual([...commonKeys, 'origin']);
            before.push(args);
            args.manifestUrl = 'observer-only';
            Object.assign(args, { cached: true, recovered: true });
            host.snapshotHandler.HostInstance = replacement;
          },
          afterLoadManifest(args) {
            after.push(args);
          },
        },
      ],
    });
    const resourceOptions = { initiator: 'loadRemote' as const, id: 'main' };
    const first = await readManifest(host, resourceOptions);
    const cached = await readManifest(host);

    expect(first).toEqual(manifest);
    expect(cached).toBe(first);
    expect(fetchManifest).toHaveBeenCalledTimes(1);
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(2);
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(after[0]);
    expect(Object.keys(after[0])).toEqual([
      ...commonKeys,
      'manifestJson',
      'response',
      'error',
      'recovered',
      'origin',
    ]);
    expect(after[0]).toMatchObject({
      manifestUrl,
      moduleInfo,
      response,
      error: undefined,
      recovered: undefined,
    });
    expect(after[0].resourceOptions).toBe(resourceOptions);
    expect(after[0].manifestJson).toBe(first);
    expect(after[0].origin).toBe(replacement);
    expect(after[0]).not.toHaveProperty('cached');
    expect(Object.keys(after[1])).toEqual([
      ...commonKeys,
      'manifestJson',
      'cached',
      'origin',
    ]);
    expect(after[1].manifestUrl).toBe(manifestUrl);
    expect(after[1].resourceOptions).toBeUndefined();
    expect(after[1].manifestJson).toBe(first);
    expect(after[1].cached).toBe(true);
    expect(after[1].origin).toBe(replacement);
  });

  it('reports a failed fetch after clearing its pending cache and allows retry', async () => {
    const failure = new Error('manifest transport failed');
    const response = new Response(JSON.stringify(manifest));
    const fetchManifest = rs
      .fn(async () => response)
      .mockRejectedValueOnce(failure);
    const after: Array<Record<string, unknown>> = [];
    const failures: Array<Record<string, unknown>> = [];
    const events: string[] = [];
    const host = new ModuleFederation({
      name: 'manifest-retry-host',
      plugins: [
        {
          name: 'manifest-retry-observer',
          fetch: fetchManifest,
          beforeLoadManifest() {
            events.push('before');
          },
          errorLoadRemote(args) {
            failures.push(args);
            events.push('error');
          },
          afterLoadManifest(args) {
            after.push(args);
            events.push('after');
            if (args.error === failure) {
              expect(
                host.snapshotHandler.manifestLoading[manifestUrl],
              ).toBeUndefined();
            }
          },
        },
      ],
    });
    const loadSnapshot = () =>
      host.snapshotHandler['loadManifestSnapshot'](manifestUrl, moduleInfo, {});

    await expect(loadSnapshot()).rejects.toThrow(RUNTIME_003);
    expect(host.snapshotHandler.manifestCache.has(manifestUrl)).toBe(false);
    expect(failures).toHaveLength(1);
    expect(Object.keys(failures[0])).toEqual([
      'id',
      'error',
      'from',
      'lifecycle',
      'remote',
      'origin',
    ]);
    expect(failures[0]).toMatchObject({
      id: manifestUrl,
      error: failure,
      from: 'runtime',
      lifecycle: 'afterResolve',
    });
    expect(failures[0].origin).toBe(host);
    expect(Object.keys(after[0])).toEqual([
      ...commonKeys,
      'response',
      'error',
      'origin',
    ]);
    expect(after[0].response).toBeUndefined();
    expect(after[0].error).toBe(failure);

    const snapshot = await loadSnapshot();
    expect(await loadSnapshot()).toBe(snapshot);
    expect(fetchManifest).toHaveBeenCalledTimes(2);
    expect(events).toEqual(['before', 'error', 'after', 'before', 'after']);
    expect(after[1]).not.toBe(after[0]);
    expect(after[1].response).toBe(response);
    expect(after[1].error).toBeUndefined();
  });

  it('uses the current error hook and reports recovered errors without leaking into cache hits', async () => {
    const failure = new Error('recoverable manifest failure');
    const failures: Array<Record<string, unknown>> = [];
    const after: Array<Record<string, unknown>> = [];
    const originalErrorHook = rs.fn();
    const replacement = new ModuleFederation({
      name: 'manifest-recovery-owner',
      plugins: [
        {
          name: 'manifest-recovery',
          errorLoadRemote(args) {
            failures.push(args);
            return manifest;
          },
        },
      ],
    });
    const host = new ModuleFederation({
      name: 'manifest-recovered-host',
      plugins: [
        {
          name: 'manifest-recovered-observer',
          fetch: async () => {
            throw failure;
          },
          beforeLoadManifest() {
            host.snapshotHandler.HostInstance = replacement;
          },
          errorLoadRemote: originalErrorHook,
          afterLoadManifest(args) {
            after.push(args);
          },
        },
      ],
    });

    expect(await readManifest(host)).toBe(manifest);
    expect(await readManifest(host)).toBe(manifest);
    expect(originalErrorHook).not.toHaveBeenCalled();
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toBe(failure);
    expect(failures[0].origin).toBe(replacement);
    expect(after).toHaveLength(2);
    expect(after[0].error).toBe(failure);
    expect(after[0].recovered).toBe(true);
    expect(after[0].response).toBeUndefined();
    expect(after[0].origin).toBe(replacement);
    expect(Object.keys(after[1])).toEqual([
      ...commonKeys,
      'manifestJson',
      'cached',
      'origin',
    ]);
    expect(after[1]).not.toBe(after[0]);
  });

  it('still rejects an invalid manifest after error and completion observations', async () => {
    const failures: Array<Record<string, unknown>> = [];
    const after: Array<Record<string, unknown>> = [];
    const events: string[] = [];
    const response = new Response('{}');
    const host = new ModuleFederation({
      name: 'manifest-invalid-host',
      plugins: [
        {
          name: 'manifest-invalid-observer',
          fetch: async () => response,
          errorLoadRemote(args) {
            failures.push(args);
            events.push('error');
            return manifest;
          },
          afterLoadManifest(args) {
            after.push(args);
            events.push('after');
          },
        },
      ],
    });

    await expect(readManifest(host)).rejects.toThrow(RUNTIME_013);
    expect(events).toEqual(['error', 'after']);
    expect(failures).toHaveLength(1);
    expect(failures[0].error).toBeInstanceOf(Error);
    expect(failures[0].origin).toBe(host);
    expect(after).toHaveLength(1);
    expect(after[0].manifestJson).toEqual({});
    expect(after[0].response).toBe(response);
    expect(after[0].error).toBe(failures[0].error);
    expect(after[0]).toHaveProperty('recovered', undefined);
    expect(after[0]).not.toHaveProperty('cached');
    expect(host.snapshotHandler.manifestCache.has(manifestUrl)).toBe(false);
  });
});
