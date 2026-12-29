import path from 'path';
import ts from 'typescript';
import { describe, expect, it } from '@rstest/core';

describe('public types', () => {
  it.each(['root-handlers.ts', 'capability-contracts.ts'])(
    'preserves the public handler contract in %s',
    (filename) => {
      const fixture = path.resolve(__dirname, 'types', filename);
      const program = ts.createProgram([fixture], {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        types: [],
      });
      const errors = ts
        .getPreEmitDiagnostics(program, program.getSourceFile(fixture))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));

      expect(errors).toEqual([]);
    },
  );
});
