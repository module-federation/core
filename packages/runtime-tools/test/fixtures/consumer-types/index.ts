import federation from '@module-federation/runtime-tools/webpack-bundler-runtime';
import type * as Runtime from '@module-federation/runtime';

export const runtime: typeof Runtime = federation.runtime!;
export const loadScriptNode: typeof Runtime.loadScriptNode =
  federation.runtime!.loadScriptNode;
