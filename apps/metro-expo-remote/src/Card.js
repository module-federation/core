import { useEffect, useState } from 'react';
import { Button, Text, View } from 'react-native';

export default function Card() {
  const [count, setCount] = useState(0);
  const [split, setSplit] = useState('Remote split pending');
  const localPrefix =
    typeof __METRO_GLOBAL_PREFIX__ === 'string' ? __METRO_GLOBAL_PREFIX__ : '';
  const globalPrefix = globalThis.__METRO_GLOBAL_PREFIX__ ?? '';
  const refreshProvider =
    globalThis.__FEDERATION__?.__NATIVE__?.[localPrefix]?.refreshProvider ??
    globalPrefix;
  const refresh =
    globalThis[localPrefix + '__ReactRefresh'] ||
    globalThis[refreshProvider + '__ReactRefresh'] ||
    require.Refresh;
  const hasHostRefresh =
    !!refresh && refresh === globalThis.__MF_EXPO_E2E_HOST_REFRESH__;

  useEffect(() => {
    console.info(
      '[expo-e2e:remote-refresh]',
      JSON.stringify({
        localPrefix,
        globalPrefix,
        refreshProvider,
        ready: !!refresh,
        hasHostRefresh,
      }),
    );
    import('./chunk').then(
      (module) => setSplit(module.default),
      (error) => setSplit('Remote split failed: ' + String(error)),
    );
  }, []);

  return (
    <View style={{ padding: 12, gap: 8, backgroundColor: '#e6f4ea' }}>
      <Text>Remote revision A</Text>
      <Text>
        Remote Refresh: {hasHostRefresh ? 'host' : 'missing or different'}
      </Text>
      <Text>Remote count: {count}</Text>
      <Text>{split}</Text>
      <Button title="Increment remote" onPress={() => setCount(count + 1)} />
    </View>
  );
}
