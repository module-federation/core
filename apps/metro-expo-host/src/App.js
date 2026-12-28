import { Component, Suspense, lazy, useRef, useState } from 'react';
import { Button, ScrollView, StyleSheet, Text, View } from 'react-native';
import identity from '@babel/runtime/helpers/identity';

const hostPrefix = globalThis.__METRO_GLOBAL_PREFIX__ ?? '';
const hostRefresh = globalThis[hostPrefix + '__ReactRefresh'];
// Observation only: this does not install or repair the production adapter.
globalThis.__MF_EXPO_E2E_HOST_REFRESH__ = hostRefresh;
console.info(
  '[expo-e2e:host-refresh]',
  JSON.stringify({
    hostPrefix,
    ready: !!hostRefresh,
    adapterKeys: Object.keys(globalThis).filter((key) =>
      key.endsWith('__ReactRefresh'),
    ),
  }),
);

const RemoteCard = lazy(() => import('expo_e2e_remote/Card'));
const HostSplitAfterRemote = lazy(async () => {
  // The host's loader must still belong to the host after the remote entry runs.
  await import('expo_e2e_remote/Card');
  return import('./HostChunk');
});

class RemoteBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    return this.state.error ? (
      <Text>Remote startup failed: {String(this.state.error)}</Text>
    ) : (
      this.props.children
    );
  }
}

export default function App() {
  const [count, setCount] = useState(0);
  const [retryStatus, setRetryStatus] = useState('Retry import idle');
  const [Retry, setRetry] = useState(null);
  const retryAttempt = useRef(0);
  const retryPending = useRef(false);

  async function loadRetry() {
    // Maestro can deliver two taps before React renders the pending state.
    if (retryPending.current) return;
    retryPending.current = true;
    const attempt = ++retryAttempt.current;
    setRetryStatus(`Retry import ${attempt} pending`);
    console.info(
      '[expo-e2e:retry-attempt]',
      JSON.stringify({ attempt, phase: 'start' }),
    );
    try {
      const module = await import('expo_e2e_remote/Retry');
      console.info(
        '[expo-e2e:retry-attempt]',
        JSON.stringify({ attempt, phase: 'resolved' }),
      );
      setRetry(() => module.default);
      setRetryStatus(`Retry import ${attempt} succeeded`);
    } catch (error) {
      console.info(
        '[expo-e2e:retry-attempt]',
        JSON.stringify({
          attempt,
          phase: 'rejected',
          error: String(error),
          stack: error?.stack,
        }),
      );
      setRetryStatus(`Retry import ${attempt} failed`);
    } finally {
      retryPending.current = false;
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Federation Expo native development</Text>
      <Text>Host Refresh: {hostRefresh ? 'ready' : 'missing'}</Text>
      <Text>{identity('Host-only share loaded')}</Text>
      <Text>Host count: {count}</Text>
      <Button title="Increment host" onPress={() => setCount(count + 1)} />
      <RemoteBoundary>
        <Suspense fallback={<Text>Remote loading</Text>}>
          <RemoteCard />
          <HostSplitAfterRemote />
        </Suspense>
      </RemoteBoundary>
      <View style={styles.card}>
        <Text>{retryStatus}</Text>
        <Button title="Load retry remote" onPress={loadRetry} />
        {Retry ? <Retry /> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, paddingTop: 64, gap: 12 },
  title: { fontSize: 20, fontWeight: '600' },
  card: { padding: 12, gap: 8, backgroundColor: '#e8eef7' },
});
