import { RemoteAppWrapper } from './remote/RemoteAppWrapper';
import { useBrowserEnvironment } from './remote/environment.browser';
import {
  createInternalReactRemoteFactory,
  createInternalReactRemoteComponentFactory,
  createPublicReactRemoteFactory,
} from './reactRemote.shared';
export type * from './reactRemoteTypes';

export const createReactRemote =
  /* @__PURE__ */ createInternalReactRemoteFactory(
    RemoteAppWrapper,
    useBrowserEnvironment,
  );
export const ReactRemote =
  /* @__PURE__ */ createInternalReactRemoteComponentFactory(
    RemoteAppWrapper,
    useBrowserEnvironment,
  );
export const createReactRemoteFactory =
  /* @__PURE__ */ createPublicReactRemoteFactory(
    createReactRemote,
    ReactRemote,
    false,
  );
