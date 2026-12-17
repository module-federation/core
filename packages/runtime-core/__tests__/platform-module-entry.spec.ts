import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it, rs } from '@rstest/core';
import { RUNTIME_008, runtimeDescMap } from '@module-federation/error-codes';
import * as constants from '../src/constant';
import { isEsmRemoteType } from '../src/utils/load';
import { error } from '../src/utils/logger';
import type { loadEntryDom } from '../src/platform/web';
import type { RemoteEntryExports, RemoteInfo } from '../src/type';

type EntryOptions = Parameters<typeof loadEntryDom>[0];
type Defines = {
  allowNewFunction?: boolean;
  systemContext?: unknown;
};

const entry = 'https://example.test/remoteEntry.js';
const rewrittenEntry = entry + '?host=1';
const source = readFileSync(
  path.resolve(__dirname, '../src/platform/web.ts'),
  'utf8',
);

// Evaluate the real source with isolated loader primitives. CommonJS lowering
// gives the native import branch a controllable completion without network I/O
// or an experimental VM-module flag. Test the Function fallback separately.
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: false,
  },
}).outputText;

function createLoader(defines: Defines = {}) {
  const container: RemoteEntryExports = {
    init: rs.fn(),
    get: async () => () => ({ value: 'remote' }),
  };
  const importEntry = rs.fn(async (_url: string) => container);
  const system = { import: rs.fn(async (_url: string) => container) };
  const createFunction = rs.fn((parameter: string, body: string) => {
    expect(parameter).toBe('callbacks');
    const match = body.match(
      /^(import|System\.import)\("([^"]*)"\)\.then\(callbacks\[0\]\)\.catch\(callbacks\[1\]\)$/,
    );
    if (!match) {
      throw new Error('Unexpected module import function: ' + body);
    }
    return (
      callbacks: [
        (value: RemoteEntryExports) => void,
        (reason: unknown) => void,
      ],
    ) => {
      const pending =
        match[1] === 'import' ? importEntry(match[2]) : system.import(match[2]);
      pending.then(callbacks[0]).catch(callbacks[1]);
    };
  });
  function FunctionDouble(parameter: string, body: string) {
    return createFunction(parameter, body);
  }
  const unexpectedScript = () => {
    throw new Error('A module entry must not use the script loader');
  };
  const dependencies: Record<string, unknown> = {
    '@module-federation/sdk/core': { loadScript: unexpectedScript },
    '@module-federation/error-codes': { RUNTIME_008, runtimeDescMap },
    '../constant': constants,
    '../global': { getRemoteEntryExports: unexpectedScript },
    '../utils/logger': { error },
    '../utils/load': {
      isEsmRemoteType,
      handleRemoteEntryLoaded: unexpectedScript,
    },
  };
  const exported = {} as { loadEntryDom: typeof loadEntryDom };
  new Function(
    'require',
    'exports',
    'Function',
    'System',
    'FEDERATION_ALLOW_NEW_FUNCTION',
    '__system_context__',
    'Error',
    'TypeError',
    compiled,
  )(
    (id: string) =>
      Object.hasOwn(dependencies, id) ? dependencies[id] : importEntry(id),
    exported,
    FunctionDouble,
    system,
    defines.allowNewFunction,
    defines.systemContext,
    Error,
    TypeError,
  );

  return {
    container,
    importEntry,
    systemImport: system.import,
    createFunction,
    load(type: RemoteInfo['type'], options: Partial<EntryOptions> = {}) {
      return exported.loadEntryDom({
        remoteInfo: {
          name: 'catalog',
          entry,
          entryGlobalName: 'catalog',
          shareScope: 'default',
          type,
        },
        loaderHook: {} as EntryOptions['loaderHook'],
        ...options,
      });
    },
  };
}

const modes = [
  { label: 'native ESM', type: 'esm', defines: {}, fallback: false },
  { label: 'native module', type: 'module', defines: {}, fallback: false },
  {
    label: 'ESM Function fallback',
    type: 'esm',
    defines: { allowNewFunction: true },
    fallback: true,
  },
  {
    label: 'module Function fallback with a defined false flag',
    type: 'module',
    defines: { allowNewFunction: false },
    fallback: true,
  },
  { label: 'SystemJS', type: 'system', defines: {}, fallback: false },
  {
    label: 'SystemJS Function fallback with a defined false context',
    type: 'system',
    defines: { systemContext: false },
    fallback: true,
  },
] satisfies Array<{
  label: string;
  type: RemoteInfo['type'];
  defines: Defines;
  fallback: boolean;
}>;

for (const mode of modes) {
  describe('web platform: ' + mode.label, () => {
    const system = mode.type === 'system';
    const url = system ? entry : rewrittenEntry;

    it('returns imported exports with the per-loader rewrite', async () => {
      const loader = createLoader(mode.defines);
      const rewrite = rs.fn(() => {
        if (system) {
          throw new Error('SystemJS must not rewrite the entry URL');
        }
        return rewrittenEntry;
      });

      await expect(
        loader.load(mode.type, { getEntryUrl: rewrite }),
      ).resolves.toBe(loader.container);
      expect(rewrite).toHaveBeenCalledTimes(system ? 0 : 1);
      const imported = system ? loader.systemImport : loader.importEntry;
      const unused = system ? loader.importEntry : loader.systemImport;
      expect(imported).toHaveBeenCalledTimes(1);
      expect(imported).toHaveBeenCalledWith(url);
      expect(unused).not.toHaveBeenCalled();
      if (mode.fallback) {
        expect(loader.createFunction).toHaveBeenCalledTimes(1);
        expect(loader.createFunction).toHaveBeenCalledWith(
          'callbacks',
          (system ? 'System.import' : 'import') +
            '("' +
            url +
            '").then(callbacks[0]).catch(callbacks[1])',
        );
      } else {
        expect(loader.createFunction).not.toHaveBeenCalled();
      }
    });

    it('preserves cached identity and URL rewriting', async () => {
      const loader = createLoader(mode.defines);
      const rewrite = rs.fn(() => rewrittenEntry);

      await expect(
        loader.load(mode.type, {
          remoteEntryExports: loader.container,
          getEntryUrl: rewrite,
        }),
      ).resolves.toBe(loader.container);
      expect(rewrite).toHaveBeenCalledTimes(system ? 0 : 1);
      expect(loader.importEntry).not.toHaveBeenCalled();
      expect(loader.systemImport).not.toHaveBeenCalled();
      expect(loader.createFunction).not.toHaveBeenCalled();
    });

    it.each([
      new Error('Remote module evaluation failed'),
      new TypeError('Cannot read properties of undefined'),
      'remote module rejected with a string',
    ])('preserves an ordinary rejection: %s', async (failure) => {
      const loader = createLoader(mode.defines);
      loader.importEntry.mockRejectedValue(failure);
      loader.systemImport.mockRejectedValue(failure);

      await expect(loader.load(mode.type)).rejects.toBe(failure);
    });

    it.each([
      'Failed to fetch dynamically imported module',
      'Importing a module script failed',
      'error loading dynamically imported module',
    ])('preserves the network diagnostic: %s', async (message) => {
      const loader = createLoader(mode.defines);
      const failure = new TypeError(message);
      loader.importEntry.mockRejectedValue(failure);
      loader.systemImport.mockRejectedValue(failure);
      const pending = loader.load(mode.type, {
        getEntryUrl: () => rewrittenEntry,
      });

      if (system) {
        await expect(pending).rejects.toBe(failure);
      } else {
        await expect(pending).rejects.toThrow(RUNTIME_008);
        await expect(pending).rejects.toThrow(message);
        await expect(pending).rejects.toThrow(rewrittenEntry);
        await expect(pending).rejects.toThrow('catalog');
      }
    });

    if (!system) {
      it('retains URL rewrite errors even with cached exports', async () => {
        const loader = createLoader(mode.defines);
        const failure = new Error('URL rewrite failed');
        for (const cached of [undefined, loader.container]) {
          await expect(
            loader.load(mode.type, {
              remoteEntryExports: cached,
              getEntryUrl: () => {
                throw failure;
              },
            }),
          ).rejects.toBe(failure);
        }
        expect(loader.importEntry).not.toHaveBeenCalled();
        expect(loader.createFunction).not.toHaveBeenCalled();
      });
    }

    if (mode.fallback) {
      it('retains synchronous Function-construction errors', async () => {
        const loader = createLoader(mode.defines);
        loader.createFunction.mockImplementation(() => {
          throw new Error('Function construction blocked');
        });

        await expect(
          loader.load(mode.type, { getEntryUrl: () => rewrittenEntry }),
        ).rejects.toThrow(
          'Failed to load ' +
            (system ? 'SystemJS' : 'ESM') +
            ' entry from "' +
            url +
            '". Function construction blocked',
        );
      });
    }

    if (system) {
      it('preserves the synchronous SystemJS import diagnostic', async () => {
        const loader = createLoader(mode.defines);
        loader.systemImport.mockImplementation(() => {
          throw new Error('System.import failed synchronously');
        });

        await expect(loader.load(mode.type)).rejects.toThrow(
          'Failed to load SystemJS entry from "' +
            entry +
            '". System.import failed synchronously',
        );
      });
    }
  });
}
