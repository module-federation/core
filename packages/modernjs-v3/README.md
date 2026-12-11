# @module-federation/modern-js-v3

This plugin provides Module Federation supporting functions for Modern.js

See [documentation](https://module-federation.io/guide/framework/modernjs.html) for more details .

## React sharing

When `react` is shared, this integration also shares `react/jsx-runtime` and
`react/jsx-dev-runtime` with React's sharing policy. Explicit entries for either
subpath take precedence. A `react/` prefix entry also disables these defaults.
This keeps JSX runtimes aligned with the shared React version without adding
React-specific behavior to the core federation plugins.

If React's `import` points to a replacement package or entry file, configure
the JSX subpaths explicitly; the integration does not infer their locations.

React configured with `import: false` receives no implicit JSX entries. Its host
can continue to share only `react` while the remote bundles its local JSX
runtimes. Explicit JSX entries remain unchanged.
