import type { ModuleFederationRuntimePlugin } from '@module-federation/enhanced/runtime';
import type {
  BridgeServicePluginOptions,
  BridgeServices,
  BrowserBridgeServiceOptions,
} from './service/config';

declare function bridgeServicePlugin(
  options?:
    | BrowserBridgeServiceOptions
    | BridgeServices
    | (() => BridgeServices)
    | BridgeServicePluginOptions,
): ModuleFederationRuntimePlugin;

export default bridgeServicePlugin;
