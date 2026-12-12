# scriptc preflight fixtures

Minimal JS fixtures for Vercel Labs **scriptc 0.5.2** AOT preflight (SC1090).

They encode the two Federation runtime patterns fixed for remoteEntry compatibility:

1. Hook `emit` inheritance (TS2416) — compatible vs incompatible class graphs
2. `setShared` optional fields (TS2739): destructuring with or without defaults

## Run

```bash
pnpm --filter @module-federation/runtime-core run test:scriptc-preflight
# or
node packages/runtime-core/scripts/scriptc-preflight.mjs
```

Build runtime-core first. The harness runs `scriptc@0.5.2` through `npx` and asserts:

- each compatible fixture passes preflight with 0 SC1090
- each incompatible fixture is rejected with at least 2 SC1090
- the built `dist/index.cjs` has 0 SC1090; other, older diagnostics can still reject it
- any other scriptc exit status, a signal, or missing diagnostics fails the run

Ordinary TypeScript/runtime tests do not exercise scriptc; keep this harness when changing hook inheritance or `setShared` destructuring.
