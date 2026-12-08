import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';
import validateFederation from '../../../src/schemas/container/ModuleFederationPlugin.check';

describe('manifest.collectBridgeMetadata schema validation', () => {
  it('accepts boolean collectBridgeMetadata and rejects non-boolean values', () => {
    expect(
      validateFederation({
        name: 'host',
        manifest: {},
      }),
    ).toBe(true);
    expect(
      validateFederation({
        name: 'host',
        manifest: { collectBridgeMetadata: true },
      }),
    ).toBe(true);
    expect(
      validateFederation({
        name: 'host',
        manifest: { collectBridgeMetadata: false },
      }),
    ).toBe(true);
    expect(
      validateFederation({
        name: 'host',
        manifest: { collectBridgeMetadata: 'true' },
      }),
    ).toBe(false);
  });

  it('constructs webpack ModuleFederationPlugin with manifest.collectBridgeMetadata', () => {
    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          manifest: { collectBridgeMetadata: true },
        }),
    ).not.toThrow();
    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          manifest: { collectBridgeMetadata: false },
        }),
    ).not.toThrow();
    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          manifest: { collectBridgeMetadata: 'invalid' as any },
        }),
    ).toThrow();
  });
});
