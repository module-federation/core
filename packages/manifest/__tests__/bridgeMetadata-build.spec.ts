/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const RUNNER = path.join(__dirname, 'fixtures/bridgeMetadataRunner.mjs');

const EXPOSES = {
  './App': './app.js',
  './Service': './service.js',
  './Card': './card.js',
  './Bundled': './bundled.js',
  './Named': './named.js',
  './ReExport': './re-export.js',
  './Wrapped': './wrapped.js',
  './RenamedWrapper': './renamed-wrapper.js',
  './RemoteImport': './remote-import.js',
  './RemoteReExport': './remote-re-export.js',
  './AliasExpose': '@entry-alias',
  './AliasChain': './alias-chain.js',
  './NamespaceReExport': './namespace-re-export.js',
  './RuleAlias': './rule-entry.js',
  './Replaced': './replaced-entry.js',
  './ReplacedOrdinary': './replaced-ordinary.js',
  './LoaderBridge': './loader-bridge.js',
  './LoaderOrdinary': './loader-ordinary.js',
  './Query': './query-entry.js?bridge',
  './External': './external-entry.js',
  './MixedDependency': './mixed-entry.js',
  './DefaultImportRelative': './default-import-relative.js',
  './DefaultImportAlias': './default-import-alias.js',
  './DefaultImportOrdinaryRelative': './default-import-ordinary-relative.js',
  './DefaultImportOrdinaryAlias': './default-import-ordinary-alias.js',
};

const REMOTES = {
  checkout: 'checkout@https://example.test/remoteEntry.js',
};

const FIXTURE_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'metadata_remote', version: '1.0.0' }),
  'entry.js': 'export {};',
  'alias-chain.js':
    "import {component as Provider} from '@barrel'; const alias = Provider; export {alias as default};",
  'namespace-re-export.js':
    "import * as providers from '@provider'; export default providers['provider'];",
  'barrel.js': "export {provider as component} from '@provider';",
  'provider.js': "export {default as provider} from './app.js';",
  'rule-entry.js': "export {default} from '@choice';",
  'replaced-entry.js': "export {default} from './replacement-target.js';",
  'replacement-target.js': 'export default () => null;',
  'replaced-ordinary.js': "export {default} from './bridge-target.js';",
  'bridge-target.js':
    'const createBridgeComponent = x => x; export default createBridgeComponent({rootComponent: () => null});',
  'loader-bridge.js': 'export default () => null;',
  'loader-ordinary.js':
    'const createBridgeComponent = x => x; export default createBridgeComponent({rootComponent: () => null});',
  'provider-loader.cjs': `module.exports = function () {return "export {default} from '@loader-provider';";};`,
  'ordinary-loader.cjs': `module.exports = function () {return 'export default () => null;';};`,
  'query-entry.js': "export {component as default} from '@barrel';",
  'external-entry.js': "export {default} from '@external-provider';",
  'mixed-entry.js':
    "const ordinary = require('@dual'); export {ordinary}; export {default} from '@dual';",
  'default-import-relative.js':
    "import MyExport from './app.js'; export default MyExport;",
  'default-import-alias.js':
    "import MyExport from '@default-provider'; export default MyExport;",
  'default-import-ordinary-relative.js':
    "import MyExport from './card.js'; export default MyExport;",
  'default-import-ordinary-alias.js':
    "import MyExport from '@default-card'; export default MyExport;",
  'remote-import.js':
    "import Page from 'checkout/pages/checkout/[...slug]'; export default Page;",
  'remote-re-export.js': "export {default} from 'checkout/Page';",
  'factory.js':
    'export const createBridgeComponent = (options) => () => ({render() {}, destroy() {}});',
  'app.js':
    "import {createBridgeComponent as bridge} from '@framework/bundled-provider'; export default bridge({'rootComponent': () => null, 'isService': false});",
  'card.js': 'export default () => null;',
  'service.js':
    "import * as provider from '@framework/bundled-provider'; export default provider.createBridgeComponent({rootComponent: () => null, isService: true});",
  'bundled.js':
    'const createBridgeComponent = (options) => () => ({render() {}, destroy() {}}); export default createBridgeComponent({rootComponent: () => null});',
  'named.js':
    "import {createBridgeComponent} from '@framework/bundled-provider'; export const provider = createBridgeComponent({rootComponent: () => null}); export default () => null;",
  're-export.js': "export {default} from './app.js';",
  'framework-wrapper.js':
    "import {createBridgeComponent as coreBridge} from './factory.js'; export function createBridgeComponent(options) {return coreBridge(options);}",
  'wrapped.js':
    "import {createBridgeComponent as bridge} from '@framework/wrapper'; export default bridge({'rootComponent': () => null, 'isService': false});",
  'renamed-wrapper.js':
    "import {createBridgeComponent} from '@framework/wrapper'; function createWeatherApp(options) {return createBridgeComponent(options);} export default createWeatherApp({rootComponent: () => null});",
};

describe.each(['webpack', 'rspack', 'rspack-native'] as const)(
  '%s Bridge manifest production',
  (bundler) => {
    it('publishes source metadata alongside ordinary exposes in a real compilation', () => {
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), `mf-${bundler}-metadata-`),
      );
      for (const [filename, code] of Object.entries(FIXTURE_FILES)) {
        fs.writeFileSync(path.join(directory, filename), code);
      }
      try {
        execFileSync(
          process.execPath,
          [
            RUNNER,
            'build',
            bundler,
            directory,
            JSON.stringify({ exposes: EXPOSES, remotes: REMOTES }),
          ],
          { stdio: 'pipe' },
        );
        const manifest = JSON.parse(
          fs.readFileSync(
            path.join(directory, 'dist/mf-manifest.json'),
            'utf8',
          ),
        );
        const stats = JSON.parse(
          fs.readFileSync(path.join(directory, 'dist/mf-stats.json'), 'utf8'),
        );
        const { parseCalls } = JSON.parse(
          fs.readFileSync(path.join(directory, 'parse-count.json'), 'utf8'),
        );
        if (bundler === 'webpack') expect(parseCalls).toBe(0);
        else expect(parseCalls).toBeGreaterThan(0);

        for (const output of [manifest, stats]) {
          expect(output.metaData.serviceBaseUrl).toBe(
            'https://renderer.example.test/weather/',
          );
          expect(
            output.exposes.find((item: any) => item.name === 'Service'),
          ).toMatchObject({
            render: 'bridge',
            servicePath: '__mf/service/Service',
          });
          for (const name of [
            'App',
            'Bundled',
            'ReExport',
            'Wrapped',
            'AliasExpose',
            'AliasChain',
            'NamespaceReExport',
            'RuleAlias',
            'Replaced',
            'LoaderBridge',
            'Query',
            'MixedDependency',
            'DefaultImportRelative',
            'DefaultImportAlias',
          ]) {
            expect(
              output.exposes.find((item: any) => item.name === name),
            ).toMatchObject({ render: 'bridge' });
          }
          for (const name of [
            'Card',
            'Named',
            'RenamedWrapper',
            'RemoteImport',
            'RemoteReExport',
            'ReplacedOrdinary',
            'LoaderOrdinary',
            'External',
            'DefaultImportOrdinaryRelative',
            'DefaultImportOrdinaryAlias',
          ]) {
            expect(
              output.exposes.find((item: any) => item.name === name),
            ).not.toHaveProperty('render');
          }
        }
        for (const expose of manifest.exposes) {
          expect(expose).not.toHaveProperty('isService');
          if (expose.name !== 'Service')
            expect(expose).not.toHaveProperty('servicePath');
        }
        expect(
          stats.exposes.find((item: any) => item.name === 'Service').isService,
        ).toBe(true);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }, 30000);
  },
);
