// Keep the public-repro and shared-Expo configurations as distinct test runs.
function shared(eager) {
  const packages = ['react', 'react-native'];
  if (process.env.MF_EXPO_SHARE_EXPO === '1') {
    packages.push('expo', 'expo-modules-core');
  }
  const config = Object.fromEntries(
    packages.map((name) => {
      const { version } = require(name + '/package.json');
      return [
        name,
        {
          singleton: true,
          eager,
          requiredVersion: version,
          version,
          ...(eager ? {} : { import: false }),
        },
      ];
    }),
  );

  if (eager) {
    // Exercise a host-only shared module without adding another dependency.
    // The remote must initialize without trying to consume this declaration.
    const { version } = require('@babel/runtime/package.json');
    config['@babel/runtime/helpers/identity'] = {
      eager: true,
      requiredVersion: version,
      version,
    };
  }
  return config;
}

const flags = {
  unstable_patchHMRClient: true,
  unstable_patchInitializeCore: false,
  unstable_patchRuntimeRequire: true,
};

module.exports = { shared, flags };
