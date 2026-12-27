import { RemoteAppWrapper } from './remote/RemoteAppWrapper.server';
import { useServerEnvironment } from './remote/environment.server';
import {
  createInternalReactRemoteFactory,
  createInternalReactRemoteComponentFactory,
  createPublicReactRemoteFactory,
} from './reactRemote.shared';
export type * from './reactRemoteTypes';

export const createReactRemote =
  /* @__PURE__ */ createInternalReactRemoteFactory(
    RemoteAppWrapper,
    useServerEnvironment,
  );
export const ReactRemote =
  /* @__PURE__ */ createInternalReactRemoteComponentFactory(
    RemoteAppWrapper,
    useServerEnvironment,
  );
export const createReactRemoteFactory =
  /* @__PURE__ */ createPublicReactRemoteFactory(
    createReactRemote,
    ReactRemote,
    true,
  );
