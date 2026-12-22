import { join } from 'path';
import { defineConfig } from 'tsup';

const shared = {
  entry: [join(__dirname, 'src', 'index.ts')],
  dts: false,
  splitting: true,
  outDir: join('packages', 'third-party-dts-extractor', 'dist'),
  external: [join(__dirname, 'package.json')],
};

export default defineConfig([
  { ...shared, format: 'cjs' as const, clean: true },
  {
    ...shared,
    format: 'esm' as const,
    // ES modules have no `require`, but the extractor needs `require.resolve`.
    banner: {
      js: "import { createRequire as __mfCreateRequire } from 'node:module';\nconst require = __mfCreateRequire(import.meta.url);",
    },
  },
]);
