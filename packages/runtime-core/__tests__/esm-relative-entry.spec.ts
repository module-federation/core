
import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';
import { getRemoteEntry, getRemoteInfo } from '../src/utils/load';
import { ModuleFederation } from '../src/core';
import { resetFederationGlobalInfo } from '../src/global';

describe('ESM remote entry relative URL (#5402)', () => {
  let base: HTMLBaseElement | undefined;

  beforeEach(() => {
    resetFederationGlobalInfo();
  });

  afterEach(() => {
    base?.remove();
    base = undefined;
  });

  it('resolves a relative ESM entry against the document, not the runtime module', async () => {
    base = document.createElement('base');
    base.href = 'file:///tmp/mf-5402-page/index.html';
    document.head.appendChild(base);
    expect(document.baseURI).toBe('file:///tmp/mf-5402-page/index.html');

    const origin = new ModuleFederation({ name: 'test-host', remotes: [] });
    const remoteInfo = getRemoteInfo({
      name: 'remote',
      entry: 'remote/remoteEntry.js',
      type: 'module',
    });

    const err = await getRemoteEntry({ origin, remoteInfo }).catch((e) => e);
    const message = err instanceof Error ? err.message : String(err);
    console.log('LOAD ERROR:', message);
    expect(message).toContain('/tmp/mf-5402-page/remote/remoteEntry.js');
  });

  it('leaves an absolute ESM entry URL unchanged', async () => {
    base = document.createElement('base');
    base.href = 'file:///tmp/mf-5402-page/index.html';
    document.head.appendChild(base);

    const origin = new ModuleFederation({ name: 'test-host', remotes: [] });
    const entry =
      'data:text/javascript;charset=utf-8,' +
      encodeURIComponent('export function get() {}\nexport function init() {}');
    const remoteInfo = getRemoteInfo({
      name: 'remote-abs',
      entry,
      type: 'module',
    });
    const result = await getRemoteEntry({ origin, remoteInfo });
    expect(result).toEqual(
      expect.objectContaining({
        get: expect.any(Function),
        init: expect.any(Function),
      }),
    );
  });
});
