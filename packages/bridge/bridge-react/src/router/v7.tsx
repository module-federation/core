// The upper alias react-router$ into this file avoids the loop
import * as ReactRouterDom from 'react-router';
import { createRouterProxy } from './create-router-proxy';

const { BrowserRouter, RouterProvider } =
  /* @__PURE__ */ createRouterProxy(ReactRouterDom);

export * from 'react-router';
export { BrowserRouter, RouterProvider };
