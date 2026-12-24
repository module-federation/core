/** @jest-environment node */
import path from 'node:path';
import { decodeSharedIdentity, readSharedModule } from '../src/sharedModule';
import { getSharedIdentity, getSharedIdentityKey } from '../src/utils';

const { createRequire } = process.getBuiltinModule('module');
const manifestRequire = createRequire(__filename);
const enhancedRequire = createRequire(
  path.resolve(__dirname, '../../enhanced/package.json'),
);

const provider = (fields: object) => ({
  type: 'provide-module',
  layer: null,
  _name: 'pkg',
  _version: '1.2.3',
  _shareScope: 'default',
  ...fields,
});
const consumer = (options: object, layer: string | null = null) => ({
  type: 'consume-shared-module',
  layer,
  options: { shareKey: 'pkg', shareScope: 'default', ...options },
});

describe('readSharedModule', () => {
  it('prefers code generation data over module fields', () => {
    expect(
      readSharedModule(provider({ _name: 'stale' }), {
        name: '@scope/pkg',
        version: '"2.0.0"',
        shareScope: ['a', 'b'],
        shareConfig: { layer: 'server' },
      }),
    ).toEqual({
      name: '@scope/pkg',
      version: '2.0.0',
      shareScope: ['a', 'b'],
      layer: 'server',
    });
  });

  it.each(['', 'false', 'my (layer)'])('keeps the layer %j', (layer) => {
    expect(readSharedModule(provider({ layer }))?.layer).toBe(layer);
    expect(readSharedModule(consumer({}, layer))?.layer).toBe(layer);
  });

  it('reads native fields without interpreting their contents', () => {
    expect(
      readSharedModule(
        provider({ _name: 'a) b@c', _shareScope: 'team | = (x)' }),
      ),
    ).toEqual({
      name: 'a) b@c',
      version: '1.2.3',
      shareScope: 'team | = (x)',
      layer: undefined,
    });
    expect(readSharedModule(consumer({ shareScope: 'my scope' }))).toEqual({
      name: 'pkg',
      shareScope: 'my scope',
      layer: undefined,
    });
  });

  it('uses the version webpack registers when a provider has none', () => {
    expect(readSharedModule(provider({ _version: false }))?.version).toBe('0');
  });

  it.each(['5.104.1', '5.112.2'])(
    'reads exact consumer ranges like webpack %s formats them',
    (version) => {
      const request = version === '5.104.1' ? manifestRequire : enhancedRequire;
      expect(request('webpack/package.json').version).toBe(version);
      const { parseRange, rangeToString } = request('webpack/lib/util/semver');
      for (const range of [
        '1.2.3',
        '=1.2.3',
        '=0.0.0',
        '=1.2.3-beta.1',
        '1.2.3-rc.1.x-y',
        '^1.2.3',
        '~1.2.3',
        '>=1.2.3',
        '<1.2.3',
        '1.2',
        '1',
        '*',
        '1.2.3 || 2.0.0',
        '>=1.2.3 <2.0.0',
      ]) {
        const requiredVersion = parseRange(range);
        const formatted: string = rangeToString(requiredVersion);
        const exact = /^=([^ ]+)$/.exec(formatted)?.[1];
        expect([
          range,
          readSharedModule(consumer({ requiredVersion }))?.version,
        ]).toEqual([range, exact]);
      }
    },
  );

  it.each([
    provider({ _name: undefined }),
    provider({ _shareScope: undefined }),
    provider({ _shareScope: [1] }),
    provider({ _version: undefined }),
    consumer({ shareKey: undefined }),
    { type: 'consume-shared-module', layer: null },
    { type: 'javascript/auto', layer: null },
  ])('reports an unknown module shape %#', (module) => {
    expect(readSharedModule(module)).toBeUndefined();
  });
});

describe('decodeSharedIdentity', () => {
  const scope = ['team = beta', '服务端'];
  const key = getSharedIdentityKey('b) c', scope, 'my (layer)');
  const decoded = { key, name: 'b) c', layer: 'my (layer)', shareScope: scope };
  const text = 'provide shared module (x) wrong@1.0.0 = /shared.js';

  it.each(['', ' [behavior:0nnnn]', ' [behavior:1n7:[a] [b]nn]'])(
    'reads the identity before %j',
    (suffix) => {
      const identifier = `${text} [identity:${key}]${suffix}`;
      expect(decodeSharedIdentity(identifier)).toEqual(decoded);
      expect(getSharedIdentity(identifier)).toEqual(decoded);
    },
  );

  it('ignores an identity that is part of the module path', () => {
    const other = getSharedIdentityKey('other', 'default');
    const fake = `${text} [identity:${other}]`;
    expect(decodeSharedIdentity(`${fake}/index.js`)).toBeUndefined();
    expect(decodeSharedIdentity(`${fake} [identity:${key}]`)).toEqual(decoded);
    expect(
      decodeSharedIdentity(`${fake} [behavior:z] [identity:${key}]`),
    ).toEqual(decoded);
  });

  it('ignores a malformed identity', () => {
    for (const value of ['', '99:s1:a', `${key}x`, '4:s1:an3:pk'])
      expect(
        decodeSharedIdentity(`${text} [identity:${value}]`),
      ).toBeUndefined();
  });
});
