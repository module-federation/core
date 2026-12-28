const { parseHmrUrl } = require(__HMR_URL_PARSER_PATH__);

export function setup() {
  const HMRClient = require('react-native/Libraries/Utilities/HMRClient');
  const platform = require('react-native').Platform.OS;
  const entry =
    globalThis.__FEDERATION__.__NATIVE__[__METRO_GLOBAL_PREFIX__].origin;
  const parsed = parseHmrUrl(entry);
  if (!parsed) {
    throw new Error('Invalid HMR URL: ' + entry);
  }
  const { scheme, host, port, path } = parsed;

  HMRClient.default.setup(platform, path, host, port, true, scheme);
}
