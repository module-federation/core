/*
 * @rstest-environment node
 */

import ConsumeSharedPlugin from '../../../../src/lib/sharing/ConsumeSharedPlugin';
import ConsumeSharedModule from '../../../../src/lib/sharing/ConsumeSharedModule';
import type { SemVerRange } from 'webpack/lib/sharing/semver';
import { createSharingTestEnvironment, shareScopes } from '../utils';
import { resetAllMocks } from '../plugin-test-utils';

const toSemVerRange = (range: string): SemVerRange =>
  range as unknown as SemVerRange;

// Use rs.hoisted() to create mock functions that are hoisted along with rs.mock()
const mocks = rs.hoisted(() => ({
  mockGetWebpackPath: rs.fn(() => 'webpack'),
  mockNormalizeWebpackPath: rs.fn(
    rs.requireActual<
      typeof import('@module-federation/sdk/normalize-webpack-path')
    >('@module-federation/sdk/normalize-webpack-path').normalizeWebpackPath,
  ),
  mockFederationRuntimePluginApply: rs.fn(),
  mockFederationRuntimePlugin: rs.fn(),
}));

// Configure mock implementations AFTER rs.hoisted() - now mocks exists
mocks.mockFederationRuntimePlugin.mockImplementation(() => ({
  apply: mocks.mockFederationRuntimePluginApply,
}));

// Mock webpack internals
rs.mock('@module-federation/sdk/normalize-webpack-path', () => ({
  getWebpackPath: mocks.mockGetWebpackPath,
  normalizeWebpackPath: mocks.mockNormalizeWebpackPath,
}));

rs.mock(
  '../../../../src/lib/container/runtime/FederationRuntimePlugin',
  () => ({
    __esModule: true,
    default: mocks.mockFederationRuntimePlugin,
  }),
);

describe('ConsumeSharedPlugin - reset copied buildMeta before export analysis (#5273)', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  function makeConsumeSharedModule(buildMeta: Record<string, unknown>) {
    const module = new ConsumeSharedModule('/test', {
      shareScope: 'default',
      shareKey: 'react',
      requiredVersion: toSemVerRange('^17.0.0'),
      eager: false,
      import: 'react',
      packageName: 'react',
      singleton: false,
      strictVersion: false,
      issuerLayer: undefined,
      layer: undefined,
      request: 'react',
      include: undefined,
      exclude: undefined,
      allowNodeModulesSuffixMatch: undefined,
    });
    module.buildMeta = buildMeta;
    return module;
  }

  it('clears buildMeta copied on the previous build before FlagDependencyExportsPlugin runs', () => {
    const testEnv = createSharingTestEnvironment();
    const plugin = new ConsumeSharedPlugin({
      shareScope: shareScopes.string,
      consumes: { react: '^17.0.0' },
    });
    plugin.apply(testEnv.compiler);
    testEnv.simulateCompilation();

    const hook = testEnv.mockCompilation.hooks.finishModules;
    const resetCall = hook.tap.mock.calls.find(
      (call: [{ stage?: number }, unknown]) => call[0]?.stage === -1,
    );
    expect(resetCall).toBeDefined();

    // A cached consume-shared module from the previous build still has the
    // fallback's exportsType, which makes webpack treat it as an ES module
    // with no exports of its own.
    const cached = makeConsumeSharedModule({ exportsType: 'namespace' });
    const other = {
      type: 'javascript/auto',
      buildMeta: { exportsType: 'namespace' },
    };
    resetCall[1]([cached, other]);

    expect(cached.buildMeta).toEqual({});
    expect(other.buildMeta).toEqual({ exportsType: 'namespace' });
  });
});
