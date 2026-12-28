import React, { forwardRef, useContext } from 'react';
import { BridgeSSRContext } from '../ssr-context';
import { getBridgeContainerAttrs } from '../utils';
import type { RemoteAppWrapperProps } from './RemoteAppWrapper';
export const RemoteAppWrapper = /* @__PURE__ */ forwardRef<
  HTMLDivElement,
  RemoteAppWrapperProps
>((props, ref) => {
  const ssr = useContext(BridgeSSRContext);
  const id = props.ssrInstanceId;
  if (ssr && id && props.ssrProvider)
    ssr.reserve(id).activate(() => props.ssrProvider!, {
      moduleName: props.moduleName,
      basename: props.routing?.basename,
      memoryRoute: props.routing?.memoryRoute,
      props: props.remoteProps,
    });
  return (
    <div
      ref={ref}
      {...getBridgeContainerAttrs({
        moduleName: props.moduleName,
        instanceId: id,
        ssr: Boolean(props.ssrProvider),
        hasFallback: props.hasFallback,
        csrFallback:
          Boolean(props.ssrProvider) && (props.ssrFallback ?? 'csr') === 'csr',
        className: props.className,
        style: props.style,
      })}
    >
      {props.loading}
    </div>
  );
});
