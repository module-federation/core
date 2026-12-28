import HMRClient from 'react-native/Libraries/Utilities/HMRClient';
import { parseHmrUrl } from './parseHmrUrl';

let hmrOrigin: string | null = null;

const originalRegisterBundle = HMRClient.registerBundle;
const originalSetup = HMRClient.setup;

HMRClient.setup = (
  platform: string,
  bundleEntry: string,
  host: string,
  port: number | string,
  isEnabled: boolean,
  scheme = 'http',
) => {
  const serverHost = port !== null && port !== '' ? `${host}:${port}` : host;
  hmrOrigin = parseHmrUrl(`${scheme}://${serverHost}`)?.origin ?? null;

  return originalSetup(platform, bundleEntry, host, port, isEnabled, scheme);
};

HMRClient.registerBundle = (requestUrl: string) => {
  // only process registerBundle calls from the same origin
  if (hmrOrigin === null || parseHmrUrl(requestUrl)?.origin !== hmrOrigin) {
    return;
  }

  return originalRegisterBundle(requestUrl);
};

export default HMRClient;
