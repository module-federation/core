# scriptc preflight fixtures

Minimal JS fixtures for Vercel Labs **scriptc 0.5.2** AOT preflight (SC1090).

They encode the two Federation runtime patterns fixed for remoteEntry compatibility:

1. Hook `emit` inheritance (TS2416) — compatible vs incompatible class graphs
2. `setShared` optional `loading` / `get` (TS2739) — destructuring with vs without defaults

## Run

```bash
pnpm --filter @module-federation/runtime-core run test:scriptc-preflight
# or
node packages/runtime-core/scripts/scriptc-preflight.mjs
```

The harness installs/runs `scriptc@0.5.2` via `npx` and asserts:

- compatible fixtures → **0** SC1090
- incompatible fixtures → **≥ 2** SC1090 each (regression detectors)

Ordinary TypeScript/runtime tests do not exercise scriptc; keep this harness when changing hook inheritance or `setShared` destructuring.
