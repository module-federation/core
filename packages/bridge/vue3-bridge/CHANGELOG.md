# @module-federation/bridge-vue3

## 2.9.7

### Patch Changes

- @module-federation/runtime@2.9.7
- @module-federation/sdk@2.9.7
- @module-federation/bridge-shared@2.9.7

## 2.9.6

### Patch Changes

- @module-federation/runtime@2.9.6
- @module-federation/sdk@2.9.6
- @module-federation/bridge-shared@2.9.6

## 2.9.5

### Patch Changes

- Updated dependencies [394619a]
- Updated dependencies [5c54699]
- Updated dependencies [394619a]
  - @module-federation/sdk@2.9.5
  - @module-federation/runtime@2.9.5
  - @module-federation/bridge-shared@2.9.5

## 2.9.4

### Patch Changes

- Updated dependencies [28187fb]
  - @module-federation/sdk@2.9.4
  - @module-federation/runtime@2.9.4
  - @module-federation/bridge-shared@2.9.4

## 2.9.3

### Patch Changes

- Updated dependencies [9135b23]
  - @module-federation/runtime@2.9.3
  - @module-federation/sdk@2.9.3
  - @module-federation/bridge-shared@2.9.3

## 2.9.2

### Patch Changes

- @module-federation/runtime@2.9.2
- @module-federation/sdk@2.9.2
- @module-federation/bridge-shared@2.9.2

## 2.9.1

### Patch Changes

- @module-federation/runtime@2.9.1
- @module-federation/sdk@2.9.1
- @module-federation/bridge-shared@2.9.1

## 2.9.0

### Patch Changes

- df8b40f: Extend the existing Bridge render and destroy hooks with semantic context, add a route synchronization hook, and keep timing, sanitization, and correlation in the observability plugin.
- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
  - @module-federation/runtime@2.9.0
  - @module-federation/bridge-shared@2.9.0
  - @module-federation/sdk@2.9.0

## 2.8.2

### Patch Changes

- @module-federation/runtime@2.8.2
- @module-federation/sdk@2.8.2
- @module-federation/bridge-shared@2.8.2

## 2.8.1

### Patch Changes

- Updated dependencies [d901e2c]
  - @module-federation/sdk@2.8.1
  - @module-federation/runtime@2.8.1
  - @module-federation/bridge-shared@2.8.1

## 2.8.0

### Patch Changes

- Updated dependencies [ea490ae]
  - @module-federation/sdk@2.8.0
  - @module-federation/runtime@2.8.0
  - @module-federation/bridge-shared@2.8.0

## 2.7.0

### Patch Changes

- Updated dependencies [dcc640b]
- Updated dependencies [9958086]
  - @module-federation/sdk@2.7.0
  - @module-federation/runtime@2.7.0
  - @module-federation/bridge-shared@2.7.0

## 2.6.0

### Patch Changes

- 56991cc: Fix RemoteApp lifecycle handling when it is wrapped by Vue KeepAlive.
  - @module-federation/runtime@2.6.0
  - @module-federation/sdk@2.6.0
  - @module-federation/bridge-shared@2.6.0

## 2.5.1

### Patch Changes

- Updated dependencies [b9b3b8c]
  - @module-federation/sdk@2.5.1
  - @module-federation/runtime@2.5.1
  - @module-federation/bridge-shared@2.5.1

## 2.5.0

### Patch Changes

- Updated dependencies [5d4095d]
- Updated dependencies [d433ec9]
- Updated dependencies [0716c11]
- Updated dependencies [41281f4]
  - @module-federation/sdk@2.5.0
  - @module-federation/runtime@2.5.0
  - @module-federation/bridge-shared@2.5.0

## 2.4.0

### Patch Changes

- Updated dependencies [5eba770]
- Updated dependencies [3a3414c]
- Updated dependencies [13b1e84]
  - @module-federation/sdk@2.4.0
  - @module-federation/runtime@2.4.0
  - @module-federation/bridge-shared@2.4.0

## 2.3.3

### Patch Changes

- b883505: fix(bridge-vue3): fix route processing for relative paths and default child routes with basename

  Two issues in `routeUtils` are fixed:
  1. **Relative child paths no longer get double-prefixed.** `prefixPath` now skips paths that don't start with `/`, letting Vue Router resolve them against the already-prefixed parent. This prevents breakage with nested route children like `path: 'history'` or `path: ':id?'`.
  2. **Default child routes (`path: ''`) no longer cause infinite recursion.** `flatRoutesMap` now stores arrays of candidates per path, and child matching skips the current parent route and uses the child's `name` when available. This correctly handles the case where a parent and its default child resolve to the same absolute path.
  - @module-federation/runtime@2.3.3
  - @module-federation/sdk@2.3.3
  - @module-federation/bridge-shared@2.3.3

## 2.3.2

### Patch Changes

- 1f1ca88: feat(bridge-vue3): add afterRouterCreate callback to preserve navigation guards

  The bridge internally recreates the Vue Router instance, which discards any
  global navigation guards (beforeEach, afterEach, beforeResolve) registered on
  the original router. The new optional `afterRouterCreate` callback in the
  `appOptions` return value is invoked with the bridge's internal router right
  after creation but before any navigation, allowing consumers to re-register
  their guards on the actual router that will be used.

- 1f1ca88: fix(bridge-vue3): skip rewriting relative paths, query strings, and hash fragments in hash+basename mode

  The `patchRouter` function created by `createHashBasenamePatch()` now only rewrites
  **absolute** paths (starting with `/`). Previously it blindly prefixed any string
  navigation, which caused:
  - Relative paths like `router.push('settings')` to become `/barbersettings` instead of
    being resolved by Vue Router against the current route.
  - Query-only navigations like `router.push('?tab=details')` to jump to `/barber?tab=details`,
    dropping the current path.
  - Hash-only navigations like `router.push('#anchor')` to jump to `/barber#anchor`.
  - @module-federation/runtime@2.3.2
  - @module-federation/sdk@2.3.2
  - @module-federation/bridge-shared@2.3.2

## 2.3.1

### Patch Changes

- @module-federation/runtime@2.3.1
- @module-federation/sdk@2.3.1
- @module-federation/bridge-shared@2.3.1

## 2.3.0

### Patch Changes

- Updated dependencies [eb26065]
- Updated dependencies [8f2ec9b]
  - @module-federation/sdk@2.3.0
  - @module-federation/runtime@2.3.0
  - @module-federation/bridge-shared@2.3.0

## 2.2.3

### Patch Changes

- 7489d7c: fix(bridge-vue3): pass hashRoute and memoryRoute to RemoteApp, fix path and redirect prefixing in addBasenameToNestedRoutes
  - @module-federation/runtime@2.2.3
  - @module-federation/sdk@2.2.3
  - @module-federation/bridge-shared@2.2.3

## 2.2.2

### Patch Changes

- @module-federation/runtime@2.2.2
- @module-federation/sdk@2.2.2
- @module-federation/bridge-shared@2.2.2

## 2.2.1

### Patch Changes

- @module-federation/runtime@2.2.1
- @module-federation/sdk@2.2.1
- @module-federation/bridge-shared@2.2.1

## 2.2.0

### Patch Changes

- Updated dependencies [c856ec1]
- Updated dependencies [12240bb]
- Updated dependencies [e5dd6ef]
  - @module-federation/sdk@2.2.0
  - @module-federation/runtime@2.2.0
  - @module-federation/bridge-shared@2.2.0

## 2.1.0

### Patch Changes

- Updated dependencies [918294f]
- Updated dependencies [918294f]
  - @module-federation/runtime@2.1.0
  - @module-federation/sdk@2.1.0
  - @module-federation/bridge-shared@2.1.0

## 2.0.1

### Patch Changes

- @module-federation/runtime@2.0.1
- @module-federation/sdk@2.0.1
- @module-federation/bridge-shared@2.0.1

## 2.0.0

### Patch Changes

- @module-federation/runtime@2.0.0
- @module-federation/sdk@2.0.0
- @module-federation/bridge-shared@2.0.0

## 0.24.1

### Patch Changes

- @module-federation/runtime@0.24.1
- @module-federation/sdk@0.24.1
- @module-federation/bridge-shared@0.24.1

## 0.24.0

### Patch Changes

- @module-federation/runtime@0.24.0
- @module-federation/sdk@0.24.0
- @module-federation/bridge-shared@0.24.0

## 0.23.0

### Patch Changes

- @module-federation/runtime@0.23.0
- @module-federation/sdk@0.23.0
- @module-federation/bridge-shared@0.23.0

## 0.22.1

### Patch Changes

- @module-federation/runtime@0.22.1
- @module-federation/sdk@0.22.1
- @module-federation/bridge-shared@0.22.1

## 0.22.0

### Patch Changes

- @module-federation/runtime@0.22.0
- @module-federation/sdk@0.22.0
- @module-federation/bridge-shared@0.22.0

## 0.21.6

### Patch Changes

- @module-federation/runtime@0.21.6
- @module-federation/sdk@0.21.6
- @module-federation/bridge-shared@0.21.6

## 0.21.5

### Patch Changes

- Updated dependencies [94d8868]
  - @module-federation/sdk@0.21.5
  - @module-federation/runtime@0.21.5
  - @module-federation/bridge-shared@0.21.5

## 0.21.4

### Patch Changes

- Updated dependencies [a50e068]
  - @module-federation/sdk@0.21.4
  - @module-federation/runtime@0.21.4
  - @module-federation/bridge-shared@0.21.4

## 0.21.3

### Patch Changes

- @module-federation/runtime@0.21.3
- @module-federation/sdk@0.21.3
- @module-federation/bridge-shared@0.21.3

## 0.21.2

### Patch Changes

- @module-federation/runtime@0.21.2
- @module-federation/sdk@0.21.2
- @module-federation/bridge-shared@0.21.2

## 0.21.1

### Patch Changes

- @module-federation/runtime@0.21.1
- @module-federation/sdk@0.21.1
- @module-federation/bridge-shared@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [d1e90a4]
  - @module-federation/sdk@0.21.0
  - @module-federation/runtime@0.21.0
  - @module-federation/bridge-shared@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [e89e972]
- Updated dependencies [37346d4]
- Updated dependencies [639a83b]
  - @module-federation/runtime@0.20.0
  - @module-federation/sdk@0.20.0
  - @module-federation/bridge-shared@0.20.0

## 0.19.1

### Patch Changes

- Updated dependencies
  - @module-federation/sdk@0.19.1
  - @module-federation/runtime@0.19.1
  - @module-federation/bridge-shared@0.19.1

## 0.19.0

### Patch Changes

- @module-federation/runtime@0.19.0
- @module-federation/sdk@0.19.0
- @module-federation/bridge-shared@0.19.0

## 0.18.4

### Patch Changes

- Updated dependencies [8061f8c]
  - @module-federation/runtime@0.18.4
  - @module-federation/sdk@0.18.4
  - @module-federation/bridge-shared@0.18.4

## 0.18.3

### Patch Changes

- @module-federation/runtime@0.18.3
- @module-federation/sdk@0.18.3
- @module-federation/bridge-shared@0.18.3

## 0.18.2

### Patch Changes

- @module-federation/runtime@0.18.2
- @module-federation/sdk@0.18.2
- @module-federation/bridge-shared@0.18.2

## 0.18.1

### Patch Changes

- Updated dependencies [0bf3a3a]
- Updated dependencies [7dbc25d]
  - @module-federation/sdk@0.18.1
  - @module-federation/runtime@0.18.1
  - @module-federation/bridge-shared@0.18.1

## 0.18.0

### Patch Changes

- Updated dependencies [609d477]
- Updated dependencies [f6381e6]
  - @module-federation/runtime@0.18.0
  - @module-federation/sdk@0.18.0
  - @module-federation/bridge-shared@0.18.0

## 0.17.1

### Patch Changes

- a7cf276: chore: upgrade NX to 21.2.3, Storybook to 9.0.9, and TypeScript to 5.8.3
  - Upgraded NX from 21.0.3 to 21.2.3 with workspace configuration updates
  - Migrated Storybook from 8.3.5 to 9.0.9 with updated configurations and automigrations
  - Upgraded TypeScript from 5.7.3 to 5.8.3 with compatibility fixes
  - Fixed package exports and type declaration paths across all packages
  - Resolved module resolution issues and TypeScript compatibility problems
  - Updated build configurations and dependencies to support latest versions

- Updated dependencies [2428be0]
- Updated dependencies [a7cf276]
- Updated dependencies [d31a326]
  - @module-federation/runtime@0.17.1
  - @module-federation/sdk@0.17.1
  - @module-federation/bridge-shared@0.17.1

## 0.17.0

### Minor Changes

- e874c64: refactor(vue3-bridge): rename createRemoteComponent as createRemoteAppComponent

### Patch Changes

- Updated dependencies [3f736b6]
- Updated dependencies [3f736b6]
- Updated dependencies [3f736b6]
- Updated dependencies [3f736b6]
  - @module-federation/runtime@0.17.0
  - @module-federation/sdk@0.17.0
  - @module-federation/bridge-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [1485fcf]
  - @module-federation/sdk@0.16.0
  - @module-federation/runtime@0.16.0
  - @module-federation/bridge-shared@0.16.0

## 0.15.0

### Patch Changes

- @module-federation/runtime@0.15.0
- @module-federation/sdk@0.15.0
- @module-federation/bridge-shared@0.15.0

## 0.14.3

### Patch Changes

- @module-federation/runtime@0.14.3
- @module-federation/sdk@0.14.3
- @module-federation/bridge-shared@0.14.3

## 0.14.2

### Patch Changes

- @module-federation/runtime@0.14.2
- @module-federation/sdk@0.14.2
- @module-federation/bridge-shared@0.14.2

## 0.14.1

### Patch Changes

- @module-federation/runtime@0.14.1
- @module-federation/sdk@0.14.1
- @module-federation/bridge-shared@0.14.1

## 0.14.0

### Patch Changes

- 677aac9: vue.js has router option added to the vue3-bridge
- Updated dependencies [82b8cac]
- Updated dependencies [677aac9]
  - @module-federation/sdk@0.14.0
  - @module-federation/bridge-shared@0.14.0
  - @module-federation/runtime@0.14.0

## 0.13.1

### Patch Changes

- @module-federation/runtime@0.13.1
- @module-federation/sdk@0.13.1
- @module-federation/bridge-shared@0.13.1

## 0.13.0

### Patch Changes

- 38f324f: Disable live bindings on cjs builds of the runtime packages
- Updated dependencies [38f324f]
  - @module-federation/bridge-shared@0.13.0
  - @module-federation/runtime@0.13.0
  - @module-federation/sdk@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [f4fb242]
- Updated dependencies [c399b9a]
- Updated dependencies [ef96c4d]
- Updated dependencies [f4fb242]
  - @module-federation/runtime@0.12.0
  - @module-federation/sdk@0.12.0
  - @module-federation/bridge-shared@0.12.0

## 0.11.4

### Patch Changes

- Updated dependencies [64a2bc1]
- Updated dependencies [c14842f]
  - @module-federation/sdk@0.11.4
  - @module-federation/runtime@0.11.4
  - @module-federation/bridge-shared@0.11.4

## 0.11.3

### Patch Changes

- @module-federation/runtime@0.11.3
- @module-federation/sdk@0.11.3
- @module-federation/bridge-shared@0.11.3

## 0.11.2

### Patch Changes

- Updated dependencies [047857b]
  - @module-federation/sdk@0.11.2
  - @module-federation/runtime@0.11.2
  - @module-federation/bridge-shared@0.11.2

## 0.11.1

### Patch Changes

- @module-federation/runtime@0.11.1
- @module-federation/sdk@0.11.1
- @module-federation/bridge-shared@0.11.1

## 0.11.0

### Patch Changes

- Updated dependencies [fce107e]
  - @module-federation/sdk@0.11.0
  - @module-federation/runtime@0.11.0
  - @module-federation/bridge-shared@0.11.0

## 0.10.0

### Patch Changes

- 6bc13cf: Fixed several issues:
  1. Resolved inconsistencies in naming between `name` and `moduleName` to align with the type defined in `packages/bridge/bridge-shared/src/type.ts`. This also fixed an issue where `name` was being passed to the remote component, and if it was `<router-view>`, it caused rendering issues.
  2. Issue: When passing props from a Vue 3 host application to a Vue 3 remote application created with `createRemoteComponent`, the props were being applied as attributes on the root container instead of being passed to the remote component.
     Fix: Set `inheritAttrs: false` in `remoteApp.tsx` and explicitly pass all attributes to the remote component using `useAttrs()`.
  3. Added a `rootAttrs` parameter to `createRemoteComponent` to allow passing attributes to the root container where the remote application is mounted. This enables setting classes, identifiers, and other attributes for the container element.

- Updated dependencies [0f71cbc]
- Updated dependencies [22fcccd]
  - @module-federation/sdk@0.10.0
  - @module-federation/runtime@0.10.0
  - @module-federation/bridge-shared@0.10.0

## 0.9.1

### Patch Changes

- Updated dependencies [35d925b]
- Updated dependencies [35d925b]
- Updated dependencies [8acd217]
  - @module-federation/sdk@0.9.1
  - @module-federation/runtime@0.9.1
  - @module-federation/bridge-shared@0.9.1

## 0.9.0

### Patch Changes

- @module-federation/runtime@0.9.0
- @module-federation/sdk@0.9.0
- @module-federation/bridge-shared@0.9.0

## 0.8.12

### Patch Changes

- @module-federation/runtime@0.8.12
- @module-federation/sdk@0.8.12
- @module-federation/bridge-shared@0.8.12

## 0.8.11

### Patch Changes

- @module-federation/runtime@0.8.11
- @module-federation/sdk@0.8.11
- @module-federation/bridge-shared@0.8.11

## 0.8.10

### Patch Changes

- f141396: fix(vue3-bridge): bridge-vue3 parameter lossing issue
  - @module-federation/runtime@0.8.10
  - @module-federation/sdk@0.8.10
  - @module-federation/bridge-shared@0.8.10

## 0.8.9

### Patch Changes

- @module-federation/runtime@0.8.9
- @module-federation/sdk@0.8.9
- @module-federation/bridge-shared@0.8.9

## 0.8.8

### Patch Changes

- @module-federation/runtime@0.8.8
- @module-federation/sdk@0.8.8
- @module-federation/bridge-shared@0.8.8

## 0.8.7

### Patch Changes

- Updated dependencies [835b09c]
- Updated dependencies [f573ad0]
- Updated dependencies [336f3d8]
- Updated dependencies [4fd33fb]
  - @module-federation/sdk@0.8.7
  - @module-federation/runtime@0.8.7
  - @module-federation/bridge-shared@0.8.7

## 0.8.6

### Patch Changes

- 85e7482: fix(bridge-react): change all logs from info to debug in all bridge packages
  - @module-federation/runtime@0.8.6
  - @module-federation/sdk@0.8.6
  - @module-federation/bridge-shared@0.8.6

## 0.8.5

### Patch Changes

- d161cbe: 1. Added type annotations for the argument in the `createBridgeComponent` function. 2. Added passing the instance of the created Vue-application to `appOptions` so that necessary plugins can be registered in this callback. 3. Made `router` returned from `appOptions` optional. 4. Fixed issues reported by TypeScript and ESLint, including allowing `beforeBridgeRenderRes` to be a promise. 5. Updated the documentation.
  - @module-federation/runtime@0.8.5
  - @module-federation/sdk@0.8.5
  - @module-federation/bridge-shared@0.8.5

## 0.8.4

### Patch Changes

- @module-federation/runtime@0.8.4
- @module-federation/sdk@0.8.4
- @module-federation/bridge-shared@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [f817674]
- Updated dependencies [8e172c8]
  - @module-federation/runtime@0.8.3
  - @module-federation/sdk@0.8.3
  - @module-federation/bridge-shared@0.8.3

## 0.8.2

### Patch Changes

- Updated dependencies [fa7a0bd]
  - @module-federation/runtime@0.8.2
  - @module-federation/sdk@0.8.2
  - @module-federation/bridge-shared@0.8.2

## 0.8.1

### Patch Changes

- @module-federation/runtime@0.8.1
- @module-federation/sdk@0.8.1
- @module-federation/bridge-shared@0.8.1

## 0.8.0

### Minor Changes

- 734df18: Added the ability to pass parameters to `defineAsyncComponent`, which solves the following issues:
  - Enables control over fallback components and their display parameters;
  - Improves compatibility with Nuxt by allowing configuration of the `suspensible` parameter;
  - Eliminates the package requirement to `Configure your bundler to alias "vue" to "vue/dist/vue.esm-bundler.js"`.

### Patch Changes

- @module-federation/runtime@0.8.0
- @module-federation/sdk@0.8.0
- @module-federation/bridge-shared@0.8.0

## 0.7.7

### Patch Changes

- Updated dependencies [a960c88]
- Updated dependencies [e26d107]
  - @module-federation/runtime@0.7.7
  - @module-federation/sdk@0.7.7
  - @module-federation/bridge-shared@0.7.7

## 0.7.6

### Patch Changes

- @module-federation/runtime@0.7.6
- @module-federation/sdk@0.7.6
- @module-federation/bridge-shared@0.7.6

## 0.7.5

### Patch Changes

- @module-federation/runtime@0.7.5
- @module-federation/sdk@0.7.5
- @module-federation/bridge-shared@0.7.5

## 0.7.4

### Patch Changes

- ff8ce29: feat: feat: support lifecycyle hooks in module-deferation bridge
- Updated dependencies [ff8ce29]
  - @module-federation/runtime@0.7.4
  - @module-federation/sdk@0.7.4
  - @module-federation/bridge-shared@0.7.4

## 0.7.3

### Patch Changes

- Updated dependencies [4ab9295]
  - @module-federation/sdk@0.7.3
  - @module-federation/bridge-shared@0.7.3

## 0.7.2

### Patch Changes

- @module-federation/sdk@0.7.2
- @module-federation/bridge-shared@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [6db4c5f]
  - @module-federation/sdk@0.7.1
  - @module-federation/bridge-shared@0.7.1

## 0.7.0

### Minor Changes

- 3942740: add license information
- Updated dependencies [879ad87]
- Updated dependencies [4eb09e7]
- Updated dependencies [3942740]
- Updated dependencies [206b56d]
  - @module-federation/sdk@0.7.0
  - @module-federation/bridge-shared@0.7.0

## 0.6.16

### Patch Changes

- Updated dependencies [f779188]
- Updated dependencies [024df60]
  - @module-federation/sdk@0.6.16
  - @module-federation/bridge-shared@0.6.16

## 0.6.15

### Patch Changes

- @module-federation/sdk@0.6.15
- @module-federation/bridge-shared@0.6.15

## 0.6.14

### Patch Changes

- ad605d2: chore: unified logger
- Updated dependencies [ad605d2]
  - @module-federation/bridge-shared@0.6.14
  - @module-federation/sdk@0.6.14

## 0.6.13

### Patch Changes

- @module-federation/bridge-shared@0.6.13

## 0.6.12

### Patch Changes

- @module-federation/bridge-shared@0.6.12

## 0.6.11

### Patch Changes

- @module-federation/bridge-shared@0.6.11

## 0.6.10

### Patch Changes

- @module-federation/bridge-shared@0.6.10

## 0.6.9

### Patch Changes

- @module-federation/bridge-shared@0.6.9

## 0.6.8

### Patch Changes

- @module-federation/bridge-shared@0.6.8

## 0.6.7

### Patch Changes

- @module-federation/bridge-shared@0.6.7

## 0.6.6

### Patch Changes

- @module-federation/bridge-shared@0.6.6

## 0.6.5

### Patch Changes

- @module-federation/bridge-shared@0.6.5

## 0.6.4

### Patch Changes

- @module-federation/bridge-shared@0.6.4

## 0.6.3

### Patch Changes

- @module-federation/bridge-shared@0.6.3

## 0.6.2

### Patch Changes

- @module-federation/bridge-shared@0.6.2

## 0.6.1

### Patch Changes

- @module-federation/bridge-shared@0.6.1

## 0.6.0

### Patch Changes

- @module-federation/bridge-shared@0.6.0

## 0.5.2

### Patch Changes

- @module-federation/bridge-shared@0.5.2

## 0.5.1

### Patch Changes

- @module-federation/bridge-shared@0.5.1

## 0.5.0

### Patch Changes

- 49d6135: feat(@module-federation/bridge): enhance Bridge capabilities and fix some issues
- Updated dependencies [49d6135]
  - @module-federation/bridge-shared@0.5.0

## 0.4.0

### Patch Changes

- @module-federation/bridge-shared@0.4.0

## 0.3.5

### Patch Changes

- @module-federation/bridge-shared@0.3.5

## 0.3.4

### Patch Changes

- @module-federation/bridge-shared@0.3.4

## 0.3.3

### Patch Changes

- @module-federation/bridge-shared@0.3.3

## 0.3.2

### Patch Changes

- @module-federation/bridge-shared@0.3.2

## 0.3.1

### Patch Changes

- @module-federation/bridge-shared@0.3.1

## 0.3.0

### Patch Changes

- @module-federation/bridge-shared@0.3.0

## 0.2.8

### Patch Changes

- @module-federation/bridge-shared@0.2.8

## 0.2.7

### Patch Changes

- @module-federation/bridge-shared@0.2.7

## 0.2.6

### Patch Changes

- @module-federation/bridge-shared@0.2.6

## 0.2.5

### Patch Changes

- @module-federation/bridge-shared@0.2.5

## 0.2.4

### Patch Changes

- @module-federation/bridge-shared@0.2.4

## 0.2.3

### Patch Changes

- @module-federation/bridge-shared@0.2.3

## 0.2.2

### Patch Changes

- @module-federation/bridge-shared@0.2.2

## 0.2.1

### Patch Changes

- @module-federation/bridge-shared@0.2.1

## 0.2.0

### Minor Changes

- d2ab821: feat(bridge): Supports exporting and loading of application-level modules (with routing), currently supports react and vue3

### Patch Changes

- Updated dependencies [d2ab821]
  - @module-federation/bridge-shared@0.2.0
