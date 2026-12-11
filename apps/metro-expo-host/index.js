import { withAsyncStartup } from '@module-federation/metro/bootstrap';
import { registerRootComponent } from 'expo';

registerRootComponent(withAsyncStartup(() => require('./src/App'))());
