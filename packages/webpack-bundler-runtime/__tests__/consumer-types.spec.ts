import { join } from 'path';
import ts from 'typescript';

test.each(['index.ts', 'index.cts'])(
  'published declarations assign across runtime types (%s)',
  (fixture) => {
    const program = ts.createProgram(
      [join(__dirname, 'fixtures/consumer-types', fixture)],
      {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        target: ts.ScriptTarget.ES2020,
        types: [],
      },
    );
    const errors = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(errors).toEqual([]);
  },
);
