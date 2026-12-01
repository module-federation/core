import { afterEach, describe, expect, it, rs } from '@rstest/core';
import { ModuleFederation } from '../src';

declare global {
  // eslint-disable-next-line no-var
  var FEDERATION_OPTIMIZE_NO_REMOTE: boolean | undefined;
  // eslint-disable-next-line no-var
  var FEDERATION_OPTIMIZE_NO_SHARED: boolean | undefined;
}

describe('disabled sharing compatibility', () => {
  afterEach(() => {
    delete globalThis.FEDERATION_OPTIMIZE_NO_REMOTE;
    delete globalThis.FEDERATION_OPTIMIZE_NO_SHARED;
  });

  it('accepts published Vite resolveShare listeners while shared loading stays disabled', async () => {
    globalThis.FEDERATION_OPTIMIZE_NO_REMOTE = true;
    globalThis.FEDERATION_OPTIMIZE_NO_SHARED = true;
    const provide = rs.fn(() => ({ value: 41 }));
    const instance = new ModuleFederation({
      name: 'vite-disabled-shared',
      shared: { answer: { version: '1.0.0', lib: provide } },
    });
    const resolveShare = rs.fn((args) => args);

    // Both published Vite integrations register directly during container init.
    instance.sharedHandler.hooks.lifecycle.resolveShare.on(resolveShare);

    expect(instance.capabilities.shared).toBeUndefined();
    expect(instance.options.shared).toEqual({});
    expect(instance.initializeSharing('default')).toEqual([]);
    await expect(instance.loadShare('answer')).rejects.toThrow(
      'Shared dependency loading is disabled',
    );
    expect(() => instance.loadShareSync('answer')).toThrow(
      'Shared dependency loading is disabled',
    );
    expect(resolveShare).not.toHaveBeenCalled();
    expect(provide).not.toHaveBeenCalled();
  });
});
