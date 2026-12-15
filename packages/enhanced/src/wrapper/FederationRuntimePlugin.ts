import type { moduleFederationPlugin } from '@module-federation/sdk';
import type { Compiler } from 'webpack';
import BaseWrapperPlugin from './BaseWrapperPlugin';

const PLUGIN_NAME = 'FederationRuntimePlugin';

export default class FederationRuntimePlugin extends BaseWrapperPlugin {
  entryFilePath: string;

  constructor(options?: moduleFederationPlugin.ModuleFederationPluginOptions) {
    super(
      options,
      PLUGIN_NAME,
      '../lib/container/runtime/FederationRuntimePlugin',
    );
    this.entryFilePath = '';
  }

  protected override createCorePluginInstance(
    CorePlugin: any,
    compiler: Compiler,
  ): void {
    const pluginInstance = new CorePlugin(this._options);
    pluginInstance.apply(compiler);
    this.entryFilePath = pluginInstance.entryFilePath;
    if (!this.entryFilePath) {
      compiler.hooks.afterResolvers.tap(PLUGIN_NAME, () => {
        this.entryFilePath = pluginInstance.entryFilePath;
      });
    }
  }
}
