import type { Chunk, ChunkGraph, CodeGenerationResults } from 'webpack';
import { getDeclaredShareScopes } from '../../../src/lib/sharing/getDeclaredShareScopes';

type GeneratedModule = {
  id?: string | number;
  provider?: {
    shareScope: string | string[];
    shareConfig?: { layer?: string };
  };
  consume?: { shareConfig?: { layer?: string; issuerLayer?: string } };
};

function collect(...referenced: GeneratedModule[][]) {
  const chunks = referenced.map((modules, runtime) => ({ modules, runtime }));
  return getDeclaredShareScopes(
    { getAllReferencedChunks: () => chunks } as unknown as Chunk,
    {
      getChunkModulesIterableBySourceType(
        chunk: { modules: GeneratedModule[] },
        type: string,
      ) {
        return chunk.modules.filter((module: GeneratedModule) =>
          type === 'share-init' ? module.provider : module.consume,
        );
      },
      getModuleId: (module: GeneratedModule) => module.id,
    } as unknown as ChunkGraph,
    {
      getData(module: GeneratedModule, _runtime: unknown, key: string) {
        return key === 'share-init-option' ? module.provider : module.consume;
      },
    } as unknown as CodeGenerationResults,
  );
}

describe('compiler-declared share scopes', () => {
  it('keeps unlayered providers and issuerLayer-only consumers on the legacy path', () => {
    expect(
      collect([
        { provider: { shareScope: ['second', 'first'] } },
        { id: 0, consume: { shareConfig: { issuerLayer: 'server' } } },
      ]),
    ).toBeUndefined();
  });

  it('does not opt in for a consumer that has no emitted module id', () => {
    expect(
      collect([{ consume: { shareConfig: { layer: 'unused' } } }]),
    ).toBeUndefined();
  });

  it('emits an empty list for a layered consumer with no providers', () => {
    expect(
      collect([{ id: 0, consume: { shareConfig: { layer: 'server' } } }]),
    ).toEqual([]);
  });

  it('includes every emitted provider scope when only a consumer is layered', () => {
    expect(
      collect(
        [{ provider: { shareScope: 'plain' } }],
        [{ id: 'async', consume: { shareConfig: { layer: 'server' } } }],
      ),
    ).toEqual(['plain']);
  });

  it('collects stable unique provider keys across referenced chunks without changing the declared order', () => {
    const scopes = ['second', 'first', 'second'];
    expect(
      collect(
        [
          {
            provider: { shareScope: scopes, shareConfig: { layer: 'server' } },
          },
        ],
        [{ provider: { shareScope: 'plain' } }],
      ),
    ).toEqual(['first', 'plain', 'second']);
    expect(scopes).toEqual(['second', 'first', 'second']);
  });
});
