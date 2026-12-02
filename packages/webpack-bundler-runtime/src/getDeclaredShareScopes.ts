import type { Federation } from './types';

// Published Enhanced builds used two fields. New compiler output carries one
// record; its presence (including []) takes precedence over the legacy fields.
export function getDeclaredShareScopes(federation: Federation) {
  if (federation.declaredShareScopes !== undefined) {
    return federation.declaredShareScopes;
  }
  return federation.shareScopeDispatch === 'declared'
    ? federation.additionalShareScopeKeys || []
    : undefined;
}
