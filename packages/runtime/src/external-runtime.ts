import {
  CurrentGlobal,
  Global,
  type ModuleFederation,
  type UserOptions,
} from '@module-federation/runtime-core';

declare const FEDERATION_OPTIMIZE_NO_REMOTE: boolean;
declare const FEDERATION_OPTIMIZE_NO_SHARED: boolean;
declare const FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN: boolean;
declare const ENV_TARGET: 'web' | 'node';

export function constructWithExternalRuntimeValidation(
  construct: () => ModuleFederation,
): ModuleFederation {
  const globalShareScopes = Global.__FEDERATION__.__SHARE__;
  const existingKeys = (Global as { _FEDERATION_RUNTIME_CORE?: unknown })
    ._FEDERATION_RUNTIME_CORE
    ? new Set(Object.keys(globalShareScopes))
    : undefined;
  const instance = construct();
  try {
    assertRuntimeCapabilities(instance);
  } catch (error) {
    // The built-in sharing init hook publishes this map in the constructor.
    // A later init hook can change the id after sharing has registered its
    // original key, so identify newly added registrations by map identity. Do not
    // roll back arbitrary provider hooks or overwrite an existing owner's map.
    if (existingKeys && Global.__FEDERATION__.__SHARE__ === globalShareScopes) {
      for (const [identifier, shareScopeMap] of Object.entries(
        globalShareScopes,
      )) {
        if (
          !existingKeys.has(identifier) &&
          shareScopeMap === instance.shareScopeMap &&
          !CurrentGlobal.__FEDERATION__.__INSTANCES__.some(
            (owner) =>
              owner.shareScopeMap === shareScopeMap &&
              (owner.options.id || owner.options.name) === identifier,
          )
        )
          delete globalShareScopes[identifier];
      }
    }
    throw error;
  }
  return instance;
}

/** On reuse, check the requested operations before initOptions installs plugins. */
export function assertRuntimeCapabilities(
  instance: ModuleFederation,
  options?: UserOptions,
): void {
  const provider = (
    Global as { _FEDERATION_RUNTIME_CORE?: { ModuleFederation?: unknown } }
  )._FEDERATION_RUNTIME_CORE;
  const external =
    provider && instance.constructor === provider.ModuleFederation;
  // Older full runtimes have no capability metadata.
  const capabilities = instance.capabilities;
  if (!capabilities || (!external && !options)) return;

  // These readers must be compiled with the CONSUMER, not the external core:
  // the provider's defines describe the code already present in its bundle.
  const remote =
    (external || options?.remotes?.length) &&
    !(
      typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_REMOTE
    );
  const shared =
    (external || (options?.shared && Object.keys(options.shared).length)) &&
    !(
      typeof FEDERATION_OPTIMIZE_NO_SHARED === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_SHARED
    );
  const snapshot =
    remote &&
    external &&
    !(
      typeof FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN
    );
  const fail = (reason: string): never => {
    if (!external) {
      throw new Error(
        `Cannot reuse federation instance "${instance.name}": it ${reason}. Use a compatible composition or createInstance for an independent instance.`,
      );
    }
    throw new Error(
      `Cannot initialize federation instance "${instance.name}": external runtime provider ${reason}. ` +
        'Provide a full runtime or rebuild the provider with the consumer capabilities and target; consumer defines cannot restore code removed from an external bundle.',
    );
  };
  for (const [name, required] of [
    ['remote', remote],
    ['shared', shared],
    ['snapshot', snapshot],
  ] as const) {
    if (required && !capabilities[name])
      fail(`does not provide the required ${name} capability`);
  }
  if (external && (remote || shared)) {
    const platform = capabilities.platform;
    if (!platform) fail('does not provide the required entry-loading platform');
    // Without an explicit target, the provider remains authoritative. A custom
    // evaluator need not share a built-in cache key, but must serve the chosen
    // environment. Entry-cache compatibility is checked by the coordinator.
    if (
      typeof ENV_TARGET !== 'undefined' &&
      (ENV_TARGET === 'web' || ENV_TARGET === 'node')
    ) {
      if (platform.isBrowser() !== (ENV_TARGET === 'web'))
        fail(
          `has a platform incompatible with consumer target "${ENV_TARGET}"`,
        );
    }
  }
}
