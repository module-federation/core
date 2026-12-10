import type { ModuleFederation } from '@module-federation/runtime-core';
import { CurrentGlobal } from '@module-federation/runtime-core';

// injected by bundler, so it can not use runtime-core stuff
export function getBuilderId(): string {
  //@ts-ignore
  return typeof FEDERATION_BUILD_IDENTIFIER !== 'undefined'
    ? //@ts-ignore
      FEDERATION_BUILD_IDENTIFIER
    : '';
}

function matchesNameAndVersion(
  instance: ModuleFederation,
  name: string,
  version: string | undefined,
): boolean {
  if (instance.options.name !== name) return false;
  if (!instance.options.version && !version) return true;
  if (version && instance.options.version === version) return true;
  return false;
}

export function isCompilerBuildIdForName(
  buildId: string,
  name: string,
): boolean {
  if (!buildId) return false;
  if (buildId.includes(':') && !buildId.startsWith(`${name}:`)) return false;
  return !CurrentGlobal.__FEDERATION__.__INSTANCES__.some(
    (ins) => ins.options.id === buildId && ins.options.name !== name,
  );
}

export function getGlobalFederationInstance(
  name: string,
  version: string | undefined,
  id?: string,
): ModuleFederation | undefined {
  const instances = CurrentGlobal.__FEDERATION__.__INSTANCES__;
  if (id) {
    return instances.find((ins) => ins.options.id === id);
  }

  const compilerBuildId = id === undefined ? getBuilderId() : '';
  if (compilerBuildId && isCompilerBuildIdForName(compilerBuildId, name)) {
    const exactMatch = instances.find(
      (ins) => ins.options.id === compilerBuildId && ins.options.name === name,
    );
    if (exactMatch) return exactMatch;

    return instances.find(
      (ins) =>
        (!ins.options.id || ins.options.id.startsWith(`${name}@`)) &&
        matchesNameAndVersion(ins, name, version),
    );
  }

  return instances.find((ins) => matchesNameAndVersion(ins, name, version));
}
