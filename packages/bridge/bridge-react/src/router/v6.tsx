// The upper alias react-router-dom$ into this file avoids the loop
import * as ReactRouterDom from 'react-router-dom/dist/index.js';
import { createRouterProxy } from './create-router-proxy';

const { BrowserRouter, RouterProvider } =
  /* @__PURE__ */ createRouterProxy(ReactRouterDom);

export * from 'react-router-dom/';
export { BrowserRouter, RouterProvider };
