import {
  bridgeMemoryEntryToPath,
  normalizeBridgeMemoryRoute,
} from '../src/memoryRoute';
import * as indexEntry from '../src/index';
import * as indexNodeEntry from '../src/index.node';
import * as indexEdgeEntry from '../src/index.edge';
import * as serverEntry from '../src/server';
import * as serverEdgeEntry from '../src/server.edge';
import { validateServiceRequest } from '../src/service/protocol';

describe('@module-federation/react memoryRoute contract', () => {
  it('exports memoryRoute helpers consistently across main, server, and edge entrypoints', () => {
    for (const entry of [
      indexEntry,
      indexNodeEntry,
      indexEdgeEntry,
      serverEntry,
      serverEdgeEntry,
    ]) {
      expect(entry.normalizeBridgeMemoryRoute).toBe(normalizeBridgeMemoryRoute);
      expect(
        (entry as Record<string, unknown>).bridgeMemoryEntryToPath,
      ).toBeUndefined();
    }
  });

  it('normalizes entryPath, initialState, initialEntries, initialIndex, and basename', () => {
    expect(normalizeBridgeMemoryRoute(undefined)).toBeUndefined();

    expect(normalizeBridgeMemoryRoute({ entryPath: '/detail/42' })).toEqual({
      initialEntries: ['/detail/42'],
      initialIndex: 0,
      activePath: '/detail/42',
      basename: '/',
    });

    expect(
      normalizeBridgeMemoryRoute({
        entryPath: '/detail/42?tab=specs#top',
        initialState: { from: 'card' },
        basename: '/shop',
      }),
    ).toEqual({
      initialEntries: [
        {
          pathname: '/shop/detail/42',
          search: '?tab=specs',
          hash: '#top',
          state: { from: 'card' },
        },
      ],
      initialIndex: 0,
      activePath: '/shop/detail/42?tab=specs#top',
      basename: '/shop',
    });

    expect(
      normalizeBridgeMemoryRoute({
        initialEntries: ['/home', '/detail/1', '/detail/2'],
        initialIndex: 1,
        basename: '/shop',
      }),
    ).toEqual({
      initialEntries: ['/shop/home', '/shop/detail/1', '/shop/detail/2'],
      initialIndex: 1,
      activePath: '/shop/detail/1',
      basename: '/shop',
    });
  });

  it('validates extended memoryRoute payloads in Service App requests', () => {
    const base = {
      instanceId: 'inst-1',
      identifierPrefix: 'mf-1-',
      url: 'https://host.example/page',
      props: {},
    };

    for (const memoryRoute of [
      { entryPath: '/detail/42' },
      {
        initialEntries: [
          '/home',
          { pathname: '/detail/42', search: '?tab=1', state: { from: 'svc' } },
        ],
        initialIndex: 1,
        basename: '/shop',
      },
      { entryPath: '/detail/42', initialState: { tab: 'specs' } },
    ]) {
      expect(() =>
        validateServiceRequest({ ...base, memoryRoute }),
      ).not.toThrow();
    }

    for (const memoryRoute of [
      {},
      { initialEntries: [] },
      { initialEntries: ['/home'], initialIndex: 2 },
      { initialEntries: ['relative/path'] },
      { entryPath: '/ok', basename: 'no-leading-slash' },
    ]) {
      expect(() => validateServiceRequest({ ...base, memoryRoute })).toThrow(
        'Invalid Bridge service request parameters.',
      );
    }
  });
});
