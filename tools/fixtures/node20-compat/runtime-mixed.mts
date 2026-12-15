import * as esm from '@module-federation/runtime-core';
import { setGlobalFederationInstance } from '@module-federation/runtime-core/kernel';
import type { GlobalModuleInfo } from '@module-federation/sdk';
import cjs = require('@module-federation/runtime-core');

const options = { name: 'mixed_runtime', remotes: [] };
setGlobalFederationInstance(new cjs.ModuleFederation(options));
cjs.setGlobalFederationInstance(new esm.ModuleFederation(options));

export const esmRegistry: esm.Federation = globalThis.__FEDERATION__;
export const cjsRegistry: cjs.Federation = globalThis.__VMOK__;

declare const moduleInfo: GlobalModuleInfo;
esmRegistry.moduleInfo = moduleInfo;
export const snapshot: GlobalModuleInfo = cjsRegistry.moduleInfo;
