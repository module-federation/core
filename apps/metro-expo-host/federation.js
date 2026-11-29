// Keep the public-repro and shared-Expo configurations as distinct test runs.
function shared(eager) {
  const packages = ['react', 'react-native'];
  if (process.env.MF_EXPO_SHARE_EXPO === '1') {
    packages.push('expo', 'expo-modules-core');
  }
  return Object.fromEntries(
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
}

const flags = {
  unstable_patchHMRClient: true,
  unstable_patchInitializeCore: false,
  unstable_patchRuntimeRequire: true,
};

module.exports = { shared, flags };
