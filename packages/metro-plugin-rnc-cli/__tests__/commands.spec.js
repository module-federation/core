jest.mock('node:child_process', () => ({ execSync: jest.fn() }));
jest.mock('@module-federation/metro/commands', () => ({
  default: {
    bundleFederatedHost: jest.fn(),
    bundleFederatedHostOptions: [{ name: '--platform <string>' }],
    bundleFederatedRemote: jest.fn(),
    bundleFederatedRemoteOptions: [{ name: '--platform <string>' }],
    loadMetroConfig: jest.fn(),
  },
}));

const { execSync } = require('node:child_process');
const { default: commands } = require('@module-federation/metro/commands');
const {
  bundleMFHostCommand,
  bundleMFRemoteCommand,
  loadMetroConfig,
} = require('../index');

describe('bundle-mf-host native config arguments', () => {
  const cliConfig = { root: '/cli-project', platforms: { ios: {} } };
  const nativeConfig = {
    root: '/native-project',
    reactNativePath: '/native-project/node_modules/react-native',
    platforms: { ios: {}, android: {} },
    label: "quoted '",
  };

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('registers both native config arguments with required values', () => {
    expect(bundleMFHostCommand.options.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        '--config-cmd <string>',
        '--load-config <string>',
      ]),
    );
  });

  it('delegates unchanged when no native config argument is supplied', () => {
    const argv = ['bundle-mf-host'];
    const args = { entryFile: 'index.js', platform: 'ios', dev: false };
    const result = global.Promise.resolve();
    commands.bundleFederatedHost.mockReturnValue(result);

    expect(bundleMFHostCommand.func(argv, cliConfig, args)).toBe(result);

    const [receivedArgv, receivedConfig, receivedArgs] =
      commands.bundleFederatedHost.mock.calls[0];
    expect(receivedArgv).toBe(argv);
    expect(receivedConfig).toBe(cliConfig);
    expect(receivedArgs).toBe(args);
    expect(execSync).not.toHaveBeenCalled();
  });

  it.each([
    ['unquoted', (json) => json],
    ['shell-quoted', (json) => `'${json}'`],
    ['whitespace-wrapped', (json) => ` \n\t${json}\r\n `],
    ['whitespace-wrapped shell-quoted', (json) => ` \n\t'${json}'\r\n `],
  ])(
    'uses %s CONFIG_JSON before a config command or the CLI config',
    (_name, quote) => {
      const argv = [];
      const args = {
        loadConfig: quote(JSON.stringify(nativeConfig)),
        configCmd: 'node native-config.js',
      };

      bundleMFHostCommand.func(argv, cliConfig, args);

      expect(commands.bundleFederatedHost).toHaveBeenCalledWith(
        argv,
        nativeConfig,
        args,
      );
      expect(execSync).not.toHaveBeenCalled();
    },
  );

  it('uses the JSON produced by CONFIG_CMD instead of the CLI config', () => {
    const argv = [];
    const args = { configCmd: '  node native-config.js  ' };
    execSync.mockReturnValue(`${JSON.stringify(nativeConfig)}\n`);

    bundleMFHostCommand.func(argv, cliConfig, args);

    expect(execSync).toHaveBeenCalledWith('node native-config.js', {
      encoding: 'utf8',
    });
    expect(commands.bundleFederatedHost).toHaveBeenCalledWith(
      argv,
      nativeConfig,
      args,
    );
  });

  it('rejects malformed CONFIG_JSON without running a command or bundling', () => {
    expect(() =>
      bundleMFHostCommand.func([], cliConfig, {
        loadConfig: '{invalid JSON',
        configCmd: 'node native-config.js',
      }),
    ).toThrow(SyntaxError);

    expect(execSync).not.toHaveBeenCalled();
    expect(commands.bundleFederatedHost).not.toHaveBeenCalled();
  });

  it('rejects malformed command output before bundling', () => {
    execSync.mockReturnValue('invalid JSON');

    expect(() =>
      bundleMFHostCommand.func([], cliConfig, {
        configCmd: 'node native-config.js',
      }),
    ).toThrow(SyntaxError);

    expect(commands.bundleFederatedHost).not.toHaveBeenCalled();
  });

  it('removes only one paired single-quote wrapper', () => {
    expect(() =>
      bundleMFHostCommand.func([], cliConfig, {
        loadConfig: `''${JSON.stringify(nativeConfig)}''`,
      }),
    ).toThrow(SyntaxError);

    expect(commands.bundleFederatedHost).not.toHaveBeenCalled();
  });

  it('rejects a null native config before bundling', () => {
    expect(() =>
      bundleMFHostCommand.func([], cliConfig, { loadConfig: 'null' }),
    ).toThrow('No config provided');

    expect(commands.bundleFederatedHost).not.toHaveBeenCalled();
  });

  it('propagates a config command failure without bundling', () => {
    const error = new Error('Native config command failed');
    execSync.mockImplementation(() => {
      throw error;
    });

    expect(() =>
      bundleMFHostCommand.func([], cliConfig, {
        configCmd: 'node native-config.js',
      }),
    ).toThrow(error);

    expect(commands.bundleFederatedHost).not.toHaveBeenCalled();
  });

  it('preserves the other CLI exports and the shared option arrays', () => {
    expect(bundleMFRemoteCommand.func).toBe(commands.bundleFederatedRemote);
    expect(bundleMFRemoteCommand.options).toBe(
      commands.bundleFederatedRemoteOptions,
    );
    expect(loadMetroConfig).toBe(commands.loadMetroConfig);
    expect(commands.bundleFederatedHostOptions).toEqual([
      { name: '--platform <string>' },
    ]);
    expect(bundleMFHostCommand.options[0]).toBe(
      commands.bundleFederatedHostOptions[0],
    );
  });
});
