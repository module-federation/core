import { isRequiredVersion } from '@module-federation/sdk';
import type { moduleFederationPlugin } from '@module-federation/sdk';

export function withReactSharedDefaults(
  shared: moduleFederationPlugin.ModuleFederationPluginOptions['shared'],
): moduleFederationPlugin.ModuleFederationPluginOptions['shared'] {
  if (!shared) {
    return shared;
  }

  const entries = new Map<
    string,
    moduleFederationPlugin.SharedObject[string]
  >();
  for (const item of Array.isArray(shared) ? shared : [shared]) {
    if (typeof item === 'string') {
      entries.set(item, item);
    } else {
      for (const [name, config] of Object.entries(item)) {
        entries.set(name, config);
      }
    }
  }

  const react = entries.get('react');
  if (react === undefined || entries.has('react/')) {
    return shared;
  }

  const reactConfig: moduleFederationPlugin.SharedConfig =
    typeof react === 'string'
      ? isRequiredVersion(react)
        ? { requiredVersion: react }
        : { import: react }
      : react;
  // A host that provides React need not provide either JSX runtime.
  if (reactConfig.import === false) {
    return shared;
  }
  // A replacement module or entry file need not expose React's JSX subpaths.
  if (reactConfig.import && reactConfig.import !== 'react') {
    return shared;
  }
  const defaults: moduleFederationPlugin.SharedObject = {};

  for (const runtime of ['jsx-runtime', 'jsx-dev-runtime']) {
    const name = `react/${runtime}`;
    if (entries.has(name)) {
      continue;
    }

    const config = { ...reactConfig };
    delete config.import;
    delete config.request;
    delete config.shareKey;
    defaults[name] = config;
  }

  if (!Object.keys(defaults).length) {
    return shared;
  }
  return Array.isArray(shared)
    ? [...shared, defaults]
    : { ...shared, ...defaults };
}
