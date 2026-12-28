# @module-federation/devtools

## 2.9.7

### Patch Changes

- @module-federation/sdk@2.9.7
- @module-federation/observability-plugin@2.6.7

## 2.9.6

### Patch Changes

- @module-federation/observability-plugin@2.6.6
- @module-federation/sdk@2.9.6

## 2.9.5

### Patch Changes

- Updated dependencies [394619a]
- Updated dependencies [5c54699]
- Updated dependencies [394619a]
  - @module-federation/sdk@2.9.5
  - @module-federation/observability-plugin@2.6.5

## 2.9.4

### Patch Changes

- Updated dependencies [28187fb]
  - @module-federation/sdk@2.9.4
  - @module-federation/observability-plugin@2.6.4

## 2.9.3

### Patch Changes

- Updated dependencies [9135b23]
  - @module-federation/sdk@2.9.3
  - @module-federation/observability-plugin@2.6.3

## 2.9.2

### Patch Changes

- @module-federation/observability-plugin@2.6.2
- @module-federation/sdk@2.9.2

## 2.9.1

### Patch Changes

- 35f2119: Add page-level WebMCP tools for Module Federation inspection, proxy rules, HMR and loading traces. Build separate Chrome side-panel and embedded-browser popup extensions, with a compact popup layout and shared page configuration.

  Use pinned umd-react 19.2.4 development builds for React 19 Fast Refresh, including react-dom/client and eager shared dependencies.

  Register WebMCP tools at document start, retry late host API availability, and expose registration diagnostics.

  Support WebMCP hosts that expose registerTool without unregisterTool.
  - @module-federation/observability-plugin@2.6.1
  - @module-federation/sdk@2.9.1

## 2.9.0

### Patch Changes

- 403eebc: Fix remote overrides to support both direct and default proxy core exports.
- af82ae4: Fix the shared dependencies packages badge rendering its count twice. The badge printed `stats.totalPackages` next to the `packagesBadge` translation, which already interpolates the same value, so a single package showed as "11 packages".
- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
  - @module-federation/observability-plugin@2.6.0
  - @module-federation/sdk@2.9.0

## 2.8.2

### Patch Changes

- @module-federation/observability-plugin@2.5.6
- @module-federation/sdk@2.8.2

## 2.8.1

### Patch Changes

- Updated dependencies [d901e2c]
  - @module-federation/sdk@2.8.1
  - @module-federation/observability-plugin@2.5.5

## 2.8.0

### Patch Changes

- Updated dependencies [ea490ae]
  - @module-federation/sdk@2.8.0
  - @module-federation/observability-plugin@2.5.4

## 2.7.0

### Patch Changes

- 8e3d5cb: Fix dependency graph cards for remotes that are only known by their manifest URL.
- 538e38b: Guard Chrome DevTools module info sync against invalid undefined placeholder payloads.
- 8ec950c: Bump runtime dependencies: echarts 6.1.0 (devtools), hono 4.12.26 and @hono/node-server 1.19.13 (treeshake-server), lodash-es 4.18.1 (rspress-plugin), handlebars 4.7.9 (create-module-federation), resolve 1.22.12 (third-party-dts-extractor).
- Updated dependencies [dcc640b]
- Updated dependencies [9958086]
  - @module-federation/sdk@2.7.0
  - @module-federation/observability-plugin@2.5.3

## 2.6.0

### Patch Changes

- @module-federation/observability-plugin@2.5.2
- @module-federation/sdk@2.6.0

## 2.5.1

### Patch Changes

- Updated dependencies [b9b3b8c]
  - @module-federation/sdk@2.5.1
  - @module-federation/observability-plugin@2.5.1

## 2.5.0

### Minor Changes

- 41281f4: Add a Loading Trace panel that can configure and inject the observability plugin, reload the inspected page, stream loading events, and export collected reports.

### Patch Changes

- d2e8d79: Consolidate the Chrome DevTools proxy logic into a bundled proxy asset.
- Updated dependencies [41281f4]
- Updated dependencies [5d4095d]
- Updated dependencies [0716c11]
- Updated dependencies [328542c]
- Updated dependencies [41281f4]
  - @module-federation/observability-plugin@2.5.0
  - @module-federation/sdk@2.5.0

## 2.4.0

### Minor Changes

- 2dc50ff: feat: support proxying runtime-registered React and ReactDOM in devtools fast refresh across multiple share scopes.

### Patch Changes

- 7356321: fix(chrome-devtools): update remote identifier to use MODULE_DEVTOOL_IDENTIFIER
- Updated dependencies [5eba770]
- Updated dependencies [13b1e84]
  - @module-federation/sdk@2.4.0

## 2.3.3

### Patch Changes

- @module-federation/sdk@2.3.3

## 2.3.2

### Patch Changes

- 1c02710: chore: lock deps
  - @module-federation/sdk@2.3.2

## 2.3.1

### Patch Changes

- e7d83ea: fix(chrome-devtool): Avoid message crashes in devtools by converting functions and other unsafe values into safe placeholders before forwarding module data.
  - @module-federation/sdk@2.3.1

## 2.3.0

### Patch Changes

- Updated dependencies [eb26065]
- Updated dependencies [8f2ec9b]
  - @module-federation/sdk@2.3.0

## 2.2.3

### Patch Changes

- @module-federation/sdk@2.2.3

## 2.2.2

### Patch Changes

- @module-federation/sdk@2.2.2

## 2.2.1

### Patch Changes

- @module-federation/sdk@2.2.1

## 2.2.0

### Patch Changes

- 94de418: feat(chrome-devtools): add diagnostic messaging and UI enhancements for error handling
- Updated dependencies [c856ec1]
- Updated dependencies [12240bb]
- Updated dependencies [e5dd6ef]
  - @module-federation/sdk@2.2.0

## 2.1.0

### Patch Changes

- 5f85a56: fix(devtools): initialize missing **FEDERATION** defaults to avoid runtime undefined access in devtools integration.
- Updated dependencies [918294f]
  - @module-federation/sdk@2.1.0

## 2.0.1

### Patch Changes

- @module-federation/sdk@2.0.1

## 2.0.0

### Major Changes

- 2bd445d: feat: upgrade to modern js 3.0

### Patch Changes

- @module-federation/sdk@2.0.0

## 0.24.1

### Patch Changes

- @module-federation/sdk@0.24.1

## 0.24.0

### Patch Changes

- @module-federation/sdk@0.24.0

## 0.23.0

### Patch Changes

- 813923c: feat(chrome-devtools): support i18n and dark mode
  - @module-federation/sdk@0.23.0

## 0.22.1

### Patch Changes

- 88bee80: feat(chrome-devtools): optimize UI
  - @module-federation/sdk@0.22.1

## 0.22.0

### Patch Changes

- @module-federation/sdk@0.22.0

## 0.21.6

### Patch Changes

- @module-federation/sdk@0.21.6

## 0.21.5

### Patch Changes

- Updated dependencies [94d8868]
  - @module-federation/sdk@0.21.5

## 0.21.4

### Patch Changes

- 8ff85f2: feat(chrome-devtools): support inject dev lib with eager mode
- Updated dependencies [a50e068]
  - @module-federation/sdk@0.21.4

## 0.21.3

### Patch Changes

- @module-federation/sdk@0.21.3

## 0.21.2

### Patch Changes

- @module-federation/sdk@0.21.2

## 0.21.1

### Patch Changes

- @module-federation/sdk@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [d1e90a4]
  - @module-federation/sdk@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [37346d4]
- Updated dependencies [639a83b]
  - @module-federation/sdk@0.20.0

## 0.19.1

### Patch Changes

- Updated dependencies
  - @module-federation/sdk@0.19.1

## 0.19.0

### Patch Changes

- @module-federation/sdk@0.19.0

## 0.18.4

### Patch Changes

- Updated dependencies [8061f8c]
  - @module-federation/sdk@0.18.4

## 0.18.3

### Patch Changes

- @module-federation/sdk@0.18.3

## 0.18.2

### Patch Changes

- @module-federation/sdk@0.18.2

## 0.18.1

### Patch Changes

- Updated dependencies [0bf3a3a]
  - @module-federation/sdk@0.18.1

## 0.18.0

### Patch Changes

- Updated dependencies [f6381e6]
  - @module-federation/sdk@0.18.0

## 0.17.1

### Patch Changes

- a7cf276: chore: upgrade NX to 21.2.3, Storybook to 9.0.9, and TypeScript to 5.8.3
  - Upgraded NX from 21.0.3 to 21.2.3 with workspace configuration updates
  - Migrated Storybook from 8.3.5 to 9.0.9 with updated configurations and automigrations
  - Upgraded TypeScript from 5.7.3 to 5.8.3 with compatibility fixes
  - Fixed package exports and type declaration paths across all packages
  - Resolved module resolution issues and TypeScript compatibility problems
  - Updated build configurations and dependencies to support latest versions

- Updated dependencies [a7cf276]
  - @module-federation/sdk@0.17.1

## 0.17.0

### Patch Changes

- e0ceca6: bump modern.js to fix esbuild vulnerability
  - @module-federation/sdk@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [1485fcf]
  - @module-federation/sdk@0.16.0

## 0.15.0

### Patch Changes

- @module-federation/sdk@0.15.0

## 0.14.3

### Patch Changes

- @module-federation/sdk@0.14.3

## 0.14.2

### Patch Changes

- @module-federation/sdk@0.14.2

## 0.14.1

### Patch Changes

- 0c68c2f: feat(modern-js-plugin): add server plugin to handle remote's SSR assets
  - @module-federation/sdk@0.14.1

## 0.14.0

### Patch Changes

- Updated dependencies [82b8cac]
  - @module-federation/sdk@0.14.0

## 0.13.1

### Patch Changes

- @module-federation/sdk@0.13.1

## 0.13.0

### Patch Changes

- 38f324f: Disable live bindings on cjs builds of the runtime packages
- Updated dependencies [38f324f]
  - @module-federation/sdk@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [c399b9a]
- Updated dependencies [ef96c4d]
- Updated dependencies [f4fb242]
  - @module-federation/sdk@0.12.0

## 0.11.4

### Patch Changes

- Updated dependencies [64a2bc1]
- Updated dependencies [c14842f]
  - @module-federation/sdk@0.11.4

## 0.11.3

### Patch Changes

- @module-federation/sdk@0.11.3

## 0.11.2

### Patch Changes

- Updated dependencies [047857b]
  - @module-federation/sdk@0.11.2

## 0.11.1

### Patch Changes

- @module-federation/sdk@0.11.1

## 0.11.0

### Patch Changes

- Updated dependencies [fce107e]
  - @module-federation/sdk@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [0f71cbc]
- Updated dependencies [22fcccd]
  - @module-federation/sdk@0.10.0

## 0.9.1

### Patch Changes

- Updated dependencies [35d925b]
- Updated dependencies [35d925b]
- Updated dependencies [8acd217]
  - @module-federation/sdk@0.9.1

## 0.9.0

### Patch Changes

- @module-federation/sdk@0.9.0

## 0.8.12

### Patch Changes

- @module-federation/sdk@0.8.12

## 0.8.11

### Patch Changes

- @module-federation/sdk@0.8.11

## 0.8.10

### Patch Changes

- @module-federation/sdk@0.8.10

## 0.8.9

### Patch Changes

- @module-federation/sdk@0.8.9

## 0.8.8

### Patch Changes

- @module-federation/sdk@0.8.8

## 0.8.7

### Patch Changes

- Updated dependencies [835b09c]
- Updated dependencies [336f3d8]
- Updated dependencies [4fd33fb]
  - @module-federation/sdk@0.8.7

## 0.8.6

### Patch Changes

- 5b347f5: feat(chrome-devtools): add option customValueValidate for form component
  - @module-federation/sdk@0.8.6

## 0.8.5

### Patch Changes

- @module-federation/sdk@0.8.5

## 0.8.4

### Patch Changes

- @module-federation/sdk@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [8e172c8]
  - @module-federation/sdk@0.8.3

## 0.8.2

### Patch Changes

- 76cf320: fix: immediately inject global runtime plugins
  - @module-federation/sdk@0.8.2

## 0.8.1

### Patch Changes

- @module-federation/sdk@0.8.1

## 0.8.0

### Patch Changes

- @module-federation/sdk@0.8.0

## 0.7.7

### Patch Changes

- @module-federation/sdk@0.7.7

## 0.7.6

### Patch Changes

- @module-federation/sdk@0.7.6

## 0.7.5

### Patch Changes

- @module-federation/sdk@0.7.5

## 0.7.4

### Patch Changes

- @module-federation/sdk@0.7.4

## 0.7.3

### Patch Changes

- Updated dependencies [4ab9295]
  - @module-federation/sdk@0.7.3

## 0.7.2

### Patch Changes

- @module-federation/sdk@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [6db4c5f]
  - @module-federation/sdk@0.7.1

## 0.7.0

### Minor Changes

- 3942740: add license information
- Updated dependencies [879ad87]
- Updated dependencies [4eb09e7]
- Updated dependencies [206b56d]
  - @module-federation/sdk@0.7.0

## 0.6.16

### Patch Changes

- Updated dependencies [f779188]
- Updated dependencies [024df60]
  - @module-federation/sdk@0.6.16

## 0.6.15

### Patch Changes

- @module-federation/sdk@0.6.15

## 0.6.14

### Patch Changes

- Updated dependencies [ad605d2]
  - @module-federation/sdk@0.6.14

## 0.6.13

### Patch Changes

- @module-federation/sdk@0.6.13

## 0.6.12

### Patch Changes

- @module-federation/sdk@0.6.12

## 0.6.11

### Patch Changes

- Updated dependencies [d5a3072]
  - @module-federation/sdk@0.6.11

## 0.6.10

### Patch Changes

- Updated dependencies [22a3b83]
  - @module-federation/sdk@0.6.10

## 0.6.9

### Patch Changes

- @module-federation/sdk@0.6.9

## 0.6.8

### Patch Changes

- Updated dependencies [32db0ac]
  - @module-federation/sdk@0.6.8

## 0.6.7

### Patch Changes

- Updated dependencies [9e32644]
  - @module-federation/sdk@0.6.7

## 0.6.6

### Patch Changes

- @module-federation/sdk@0.6.6

## 0.6.5

### Patch Changes

- @module-federation/sdk@0.6.5

## 0.6.4

### Patch Changes

- @module-federation/sdk@0.6.4

## 0.6.3

### Patch Changes

- @module-federation/sdk@0.6.3

## 0.6.2

### Patch Changes

- @module-federation/sdk@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [2855583]
- Updated dependencies [813680f]
  - @module-federation/sdk@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [1d9bb77]
  - @module-federation/sdk@0.6.0

## 0.5.2

### Patch Changes

- Updated dependencies [b90fa7d]
  - @module-federation/sdk@0.5.2

## 0.5.1

### Patch Changes

- @module-federation/sdk@0.5.1

## 0.5.0

### Patch Changes

- Updated dependencies [8378a77]
  - @module-federation/sdk@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [a6e2bed]
- Updated dependencies [a6e2bed]
  - @module-federation/sdk@0.4.0

## 0.3.5

### Patch Changes

- @module-federation/sdk@0.3.5

## 0.3.4

### Patch Changes

- 2a1df29: fix(chrome-devtools): fix dependency graph lose node
  - @module-federation/sdk@0.3.4

## 0.3.3

### Patch Changes

- @module-federation/sdk@0.3.3

## 0.3.2

### Patch Changes

- @module-federation/sdk@0.3.2

## 0.3.1

### Patch Changes

- @module-federation/sdk@0.3.1

## 0.3.0

### Minor Changes

- fa37cc4: feat: support modern.js ssr [#2348](https://github.com/module-federation/core/issues/2348)

### Patch Changes

- Updated dependencies [fa37cc4]
  - @module-federation/sdk@0.3.0

## 0.2.8

### Patch Changes

- @module-federation/sdk@0.2.8

## 0.2.7

### Patch Changes

- Updated dependencies [b00ef13]
  - @module-federation/sdk@0.2.7

## 0.2.6

### Patch Changes

- Updated dependencies [91bf689]
  - @module-federation/sdk@0.2.6

## 0.2.5

### Patch Changes

- Updated dependencies [8cce571]
  - @module-federation/sdk@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [09b792d]
- Updated dependencies [09b792d]
  - @module-federation/sdk@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [32f26af]
- Updated dependencies [32f26af]
  - @module-federation/sdk@0.2.3

## 0.2.2

### Patch Changes

- @module-federation/sdk@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [88445e7]
  - @module-federation/sdk@0.2.1

## 0.2.0

### Patch Changes

- @module-federation/sdk@0.2.0

## 0.1.21

### Patch Changes

- Updated dependencies [88900ad]
  - @module-federation/sdk@0.1.21

## 0.1.20

### Patch Changes

- 8671892: fix(chrome-devtools): fix sharedInfo conflict with userOptions.sharedInfo cause hmr fail
- Updated dependencies [685c607]
- Updated dependencies [e8e0969]
- Updated dependencies [349c381]
  - @module-federation/sdk@0.1.20

## 0.1.19

### Patch Changes

- a2bfb9b: fix: devtools Adjustments hmr changes the behavior of shared to make changes more stable
- Updated dependencies [031454d]
- Updated dependencies [b0a31a7]
- Updated dependencies [a2bfb9b]
  - @module-federation/sdk@0.1.19

## 0.1.18

### Patch Changes

- Updated dependencies [80af3f3]
  - @module-federation/sdk@0.1.18

## 0.1.17

### Patch Changes

- @module-federation/sdk@0.1.17

## 0.1.16

### Patch Changes

- Updated dependencies [364f2bc]
  - @module-federation/sdk@0.1.16

## 0.1.15

### Patch Changes

- @module-federation/sdk@0.1.15

## 0.1.14

### Patch Changes

- Updated dependencies [103b2b8]
  - @module-federation/sdk@0.1.14

## 0.1.13

### Patch Changes

- Updated dependencies [2e52e51]
  - @module-federation/sdk@0.1.13

## 0.1.12

### Patch Changes

- 2d761ae: fix: fix publish private error
  - @module-federation/sdk@0.1.12

## 0.1.11

### Patch Changes

- 99b23f7: fix(chrome-devtools): fix options undefined cause error
- f8c6db7: chore(devtools): add modern lib to publish npm package
  - @module-federation/sdk@0.1.11

## 0.0.26

### Patch Changes

- @module-federation/sdk@0.1.10

## 0.0.25

### Patch Changes

- @module-federation/sdk@0.1.9

## 0.0.24

### Patch Changes

- @module-federation/sdk@0.1.8

## 0.0.23

### Patch Changes

- @module-federation/sdk@0.1.7

## 0.0.22

### Patch Changes

- Updated dependencies [72c7b80]
  - @module-federation/sdk@0.1.6

## 0.0.21

### Patch Changes

- Updated dependencies [ca271ab]
- Updated dependencies [1a9c6e7]
  - @module-federation/sdk@0.1.5

## 0.0.20

### Patch Changes

- Updated dependencies [8f3a440]
- Updated dependencies [2f697b9]
  - @module-federation/sdk@0.1.4

## 0.0.19

### Patch Changes

- @module-federation/sdk@0.1.3

## 0.0.18

### Patch Changes

- 8632f69: feat: Added chrome devtool
- Updated dependencies [c8c0ad2]
  - @module-federation/sdk@0.1.2
