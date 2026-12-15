import type { RuntimeFamily } from './family';
import { importRequest, plannedImports, type CompositionPlan } from './plan';
import { resolveRuntimeImport } from './resolveRuntimeImport';

/** Bootstrap imports and the public runtime ESM entry, selected from one family. */
export type CompositionImports = Record<string, string>;
export const RUNTIME_INTEROP_REQUEST =
  '@module-federation/runtime/bundler-interop';

export function resolveImports(
  plan: CompositionPlan,
  family: RuntimeFamily,
): CompositionImports {
  const imports: CompositionImports = {};
  for (const planned of plannedImports(plan)) {
    const request = importRequest(planned);
    const resolved = resolveRuntimeImport(family, planned.pkg, planned.subpath);
    if (resolved.type === 'unavailable') throw new Error(resolved.reason);
    imports[request] = resolved.path;
  }
  // Resolve the root redirect with the same conditions and snapshot as the
  // bootstrap. Rspack must not independently choose a different runtime copy.
  const runtime = resolveRuntimeImport(
    family,
    '@module-federation/runtime',
    './bundler-interop',
  );
  if (runtime.type === 'unavailable') throw new Error(runtime.reason);
  imports[RUNTIME_INTEROP_REQUEST] = runtime.path;
  return imports;
}
