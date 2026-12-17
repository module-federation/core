import { ContainerManager } from '../src/ContainerManager';

describe('ContainerManager', () => {
  it.each([false, true])(
    'preserves shorthand import arrays (array form: %s)',
    (arrayForm) => {
      const imports = ['./setup.js', './component.js'];
      const exposes = { './Multi': imports };
      const manager = new ContainerManager();
      manager.init({
        name: 'arrays',
        exposes: arrayForm ? [exposes] : exposes,
      });
      expect(manager.containerPluginExposesOptions['./Multi']).toMatchObject({
        import: imports,
      });
      expect(Object.values(manager.exposeFileNameImportMap)).toEqual([imports]);
    },
  );

  it('will not use containerPlugin while expose is empty', () => {
    const options = {
      name: '@module-federation/container-managers-test',
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(containerManager.enable).toEqual(false);
  });

  it('use options.name as globalName value by default  ', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { '.': './src/Button.jsx' },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(containerManager.globalEntryName).toEqual(options.name);
  });

  it('get globalEntryName while typeof library.name is string ', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { '.': './src/Button.jsx' },
      library: {
        name: 'testGlobalName',
        type: 'script',
      },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(containerManager.globalEntryName).toEqual(options.library.name);
  });

  // TODO: support in future
  it('can not accept typeof library.name!==string  ', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { '.': './src/Button.jsx' },
      library: {
        name: { amd: 'amdName', commonjs: 'commonjsName', root: 'umdName' },
        type: 'script',
      },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(containerManager.globalEntryName).toEqual(
      '@module-federation/container-managers-test',
    );
  });

  it('set expose name by default', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { './Button': './src/Button.jsx' },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(
      containerManager.containerPluginExposesOptions['./Button'].name,
    ).toEqual('__federation_expose_Button');
  });

  it('preserves named and omitted expose layers', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: {
        './Server': { import: './src/Server.jsx', layer: 'server' },
        './Plain': { import: './src/Plain.jsx' },
      },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    const exposes = containerManager.containerPluginExposesOptions as Record<
      string,
      { import: string[]; name: string; layer?: string }
    >;
    expect(exposes['./Server'].layer).toEqual('server');
    expect('layer' in exposes['./Plain']).toEqual(false);
  });

  it('set expose import as array', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { './Button': './src/Button.jsx' },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(
      Array.isArray(
        containerManager.containerPluginExposesOptions['./Button'].import,
      ),
    ).toEqual(true);
  });

  it('exposeFileNameImportMap', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { './Button': './src/Button.jsx' },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);
    expect(
      JSON.stringify(
        containerManager.exposeFileNameImportMap['__federation_expose_Button'],
      ),
    ).toEqual(JSON.stringify([options.exposes['./Button']]));
  });

  it('exposeObject: return relative path which removed ext as well', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: { './Button': './src/Button.jsx' },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(JSON.stringify(containerManager.exposeObject['./Button'])).toEqual(
      JSON.stringify(['src/Button']),
    );
  });

  it('exposeFiles: get all expose files', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: {
        './Button': './src/Button.jsx',
        './Button2': './src/Button2.jsx',
      },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(JSON.stringify(containerManager.exposeFiles)).toEqual(
      JSON.stringify([
        options.exposes['./Button'],
        options.exposes['./Button2'],
      ]),
    );
  });

  it('manifestModuleInfos', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: {
        './Button': './src/Button.jsx',
        './Button2': './src/Button2.jsx',
      },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(containerManager.manifestModuleInfos).toMatchSnapshot();
  });

  it('webpackEntry', () => {
    const options = {
      name: '@module-federation/container-managers-test',
      exposes: {
        './Button': './src/Button.jsx',
        './Button2': './src/Button2.jsx',
      },
    };
    const containerManager = new ContainerManager();
    containerManager.init(options);

    expect(containerManager.webpackEntry).toMatchSnapshot();
  });

  it('collects eagerExposeEntries and strips eager from containerPluginExposesOptions', () => {
    const containerManager = new ContainerManager();
    containerManager.init({
      name: '@module-federation/container-managers-test',
      exposes: {
        './App': './src/App.tsx',
        './App.data.client': {
          import: './src/App.data.client.ts',
          eager: true,
        },
        './Utils': {
          import: ['./src/utils.ts', './src/helpers.ts'],
          eager: true,
        },
        './Lazy': {
          import: './src/Lazy.tsx',
          eager: false,
        },
      },
    });

    expect(containerManager.eagerExposeEntries).toEqual([
      {
        exposeKey: './App.data.client',
        requests: ['./src/App.data.client.ts'],
      },
      {
        exposeKey: './Utils',
        requests: ['./src/utils.ts', './src/helpers.ts'],
      },
    ]);

    const pluginExposes =
      containerManager.containerPluginExposesOptions as Record<
        string,
        Record<string, unknown>
      >;
    expect('eager' in pluginExposes['./App.data.client']).toBe(false);
    expect('eager' in pluginExposes['./Utils']).toBe(false);
    expect('eager' in pluginExposes['./Lazy']).toBe(false);
    expect(pluginExposes['./App.data.client'].import).toEqual([
      './src/App.data.client.ts',
    ]);
  });
});
