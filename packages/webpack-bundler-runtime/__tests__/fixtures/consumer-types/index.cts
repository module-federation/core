import legacyRoot = require('@module-federation/webpack-bundler-runtime');
import type * as Runtime from '@module-federation/runtime';

export const namedRuntime: typeof Runtime = legacyRoot.runtime;
export const defaultRuntime: typeof Runtime = legacyRoot.default.runtime!;
export const loadScriptNode: typeof Runtime.loadScriptNode =
  legacyRoot.runtime.loadScriptNode;
