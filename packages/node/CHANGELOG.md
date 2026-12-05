# @module-federation/node

## 2.7.57

### Patch Changes

- Updated dependencies [3365035]
  - @module-federation/enhanced@2.9.7
  - @module-federation/runtime@2.9.7
  - @module-federation/sdk@2.9.7

## 2.7.56

### Patch Changes

- b14966f: Set the configured public path for Rspack `modern-module` entries, keep Rspack container references bundled in Rstest, and pass the active context to Rspack's Node chunk runtime.
  - @module-federation/runtime@2.9.6
  - @module-federation/enhanced@2.9.6
  - @module-federation/sdk@2.9.6

## 2.7.55

### Patch Changes

- Updated dependencies [d6cd24b]
- Updated dependencies [394619a]
- Updated dependencies [394619a]
- Updated dependencies [5c54699]
- Updated dependencies [394619a]
- Updated dependencies [394619a]
  - @module-federation/enhanced@2.9.5
  - @module-federation/sdk@2.9.5
  - @module-federation/runtime@2.9.5

## 2.7.54

### Patch Changes

- 28187fb: Support webpack 5.112's relocated internals while preserving older layouts. Resolve each candidate through the caller's resolver and accept it only inside the caller's webpack package.

  Resolve the active compiler in CommonJS and ES modules. `getWebpackPath` returns the entry of the webpack package that contains the compiler, or an empty string for a bundled compiler. Keep the SDK browser entry free of Node-only resolver dependencies.

  Generate output paths with webpack's `chunkRootOutputDir` on 5.110 and later. On older webpack, use the real chunk filename so hashes containing `/` have the correct depth. This applies to the federation runtime and the Node chunk loading and public path runtime modules.

  For async startup with ESM output, check `output.module` instead of `experiments.outputModule`, which webpack 5.112 ignores. Detect top-level await from `output.environment.topLevelAwait` on webpack 5.111 and later, and treat it as available on 5.102 to 5.110, where webpack removed `experiments.topLevelAwait`. Use namespace imports in independent shared builds so packages without a default export compile.

- Updated dependencies [28187fb]
- Updated dependencies [28187fb]
- Updated dependencies [28187fb]
  - @module-federation/enhanced@2.9.4
  - @module-federation/sdk@2.9.4
  - @module-federation/runtime@2.9.4

## 2.7.53

### Patch Changes

- Updated dependencies [9135b23]
- Updated dependencies [ee32a0d]
- Updated dependencies [caafd8d]
- Updated dependencies [edf1219]
- Updated dependencies [b4b5477]
- Updated dependencies [543eba3]
- Updated dependencies [fdaeb75]
- Updated dependencies [020fa27]
- Updated dependencies [06cb964]
  - @module-federation/runtime@2.9.3
  - @module-federation/sdk@2.9.3
  - @module-federation/enhanced@2.9.3

## 2.7.52

### Patch Changes

- Updated dependencies [412f62e]
- Updated dependencies [c130946]
- Updated dependencies [923b55d]
  - @module-federation/enhanced@2.9.2
  - @module-federation/runtime@2.9.2
  - @module-federation/sdk@2.9.2

## 2.7.51

### Patch Changes

- @module-federation/enhanced@2.9.1
- @module-federation/runtime@2.9.1
- @module-federation/sdk@2.9.1

## 2.7.50

### Patch Changes

- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
  - @module-federation/runtime@2.9.0
  - @module-federation/enhanced@2.9.0
  - @module-federation/sdk@2.9.0

## 2.7.49

### Patch Changes

- @module-federation/runtime@2.8.2
- @module-federation/enhanced@2.8.2
- @module-federation/sdk@2.8.2

## 2.7.48

### Patch Changes

- d901e2c: Use manifest expose assets for Next.js chunk flushing, including aliased remotes, and derive legacy federated stats compatibility assets without an extra Webpack stats traversal.
- Updated dependencies [d901e2c]
  - @module-federation/sdk@2.8.1
  - @module-federation/enhanced@2.8.1
  - @module-federation/runtime@2.8.1

## 2.7.47

### Patch Changes

- Updated dependencies [ea490ae]
- Updated dependencies [6ee67dc]
- Updated dependencies [681e5d2]
  - @module-federation/enhanced@2.8.0
  - @module-federation/sdk@2.8.0
  - @module-federation/runtime@2.8.0

## 2.7.46

### Patch Changes

- Updated dependencies [dcc640b]
- Updated dependencies [9958086]
  - @module-federation/sdk@2.7.0
  - @module-federation/enhanced@2.7.0
  - @module-federation/runtime@2.7.0

## 2.7.45

### Patch Changes

- Updated dependencies [9dd3a5b]
  - @module-federation/enhanced@2.6.0
  - @module-federation/runtime@2.6.0
  - @module-federation/sdk@2.6.0

## 2.7.44

### Patch Changes

- Updated dependencies [4da5508]
- Updated dependencies [b9b3b8c]
  - @module-federation/enhanced@2.5.1
  - @module-federation/sdk@2.5.1
  - @module-federation/runtime@2.5.1

## 2.7.43

### Patch Changes

- Updated dependencies [5d4095d]
- Updated dependencies [d433ec9]
- Updated dependencies [0716c11]
- Updated dependencies [41281f4]
  - @module-federation/sdk@2.5.0
  - @module-federation/runtime@2.5.0
  - @module-federation/enhanced@2.5.0

## 2.7.42

### Patch Changes

- Updated dependencies [5eba770]
- Updated dependencies [3a3414c]
- Updated dependencies [13b1e84]
  - @module-federation/sdk@2.4.0
  - @module-federation/runtime@2.4.0
  - @module-federation/enhanced@2.4.0

## 2.7.41

### Patch Changes

- bc49c23: feat(node): enhance error handling and metadata for chunk execution in runtimePlugin
  - @module-federation/enhanced@2.3.3
  - @module-federation/runtime@2.3.3
  - @module-federation/sdk@2.3.3

## 2.7.40

### Patch Changes

- 1c02710: chore: lock deps
- Updated dependencies [1c02710]
  - @module-federation/enhanced@2.3.2
  - @module-federation/runtime@2.3.2
  - @module-federation/sdk@2.3.2

## 2.7.39

### Patch Changes

- @module-federation/runtime@2.3.1
- @module-federation/enhanced@2.3.1
- @module-federation/sdk@2.3.1

## 2.7.38

### Patch Changes

- Updated dependencies [eb26065]
- Updated dependencies [8f2ec9b]
  - @module-federation/sdk@2.3.0
  - @module-federation/enhanced@2.3.0
  - @module-federation/runtime@2.3.0

## 2.7.37

### Patch Changes

- @module-federation/runtime@2.2.3
- @module-federation/enhanced@2.2.3
- @module-federation/sdk@2.2.3

## 2.7.36

### Patch Changes

- Updated dependencies [8b8da62]
  - @module-federation/enhanced@2.2.2
  - @module-federation/runtime@2.2.2
  - @module-federation/sdk@2.2.2

## 2.7.35

### Patch Changes

- Updated dependencies
  - @module-federation/enhanced@2.2.1
  - @module-federation/runtime@2.2.1
  - @module-federation/sdk@2.2.1

## 2.7.34

### Patch Changes

- ec7ab53: Fix node chunk parsing and align node webpack-path lint handling.
- Updated dependencies [c856ec1]
- Updated dependencies [12240bb]
- Updated dependencies [e5dd6ef]
- Updated dependencies [90758e9]
  - @module-federation/sdk@2.2.0
  - @module-federation/enhanced@2.2.0
  - @module-federation/runtime@2.2.0

## 2.7.33

### Patch Changes

- 918294f: Add runtime-safe access helpers for webpack require, webpack share-scope globals, and ignored dynamic imports, and migrate core/node runtime loaders to use these helpers. The helpers are exposed via a standalone `@module-federation/sdk/bundler` entrypoint so they can be built and consumed independently from the SDK main index bundle.
- Updated dependencies [987716a]
- Updated dependencies [918294f]
- Updated dependencies [0172491]
- Updated dependencies [a0faa70]
- Updated dependencies [918294f]
  - @module-federation/enhanced@2.1.0
  - @module-federation/runtime@2.1.0
  - @module-federation/sdk@2.1.0

## 2.7.32

### Patch Changes

- @module-federation/enhanced@2.0.1
- @module-federation/runtime@2.0.1
- @module-federation/sdk@2.0.1

## 2.7.31

### Patch Changes

- @module-federation/enhanced@2.0.0
- @module-federation/runtime@2.0.0
- @module-federation/sdk@2.0.0

## 2.7.30

### Patch Changes

- @module-federation/runtime@0.24.1
- @module-federation/enhanced@0.24.1
- @module-federation/sdk@0.24.1

## 2.7.29

### Patch Changes

- Updated dependencies [c3c068e]
  - @module-federation/enhanced@0.24.0
  - @module-federation/runtime@0.24.0
  - @module-federation/sdk@0.24.0

## 2.7.28

### Patch Changes

- @module-federation/enhanced@0.23.0
- @module-federation/runtime@0.23.0
- @module-federation/sdk@0.23.0

## 2.7.27

### Patch Changes

- @module-federation/runtime@0.22.1
- @module-federation/enhanced@0.22.1
- @module-federation/sdk@0.22.1

## 2.7.26

### Patch Changes

- @module-federation/runtime@0.22.0
- @module-federation/enhanced@0.22.0
- @module-federation/sdk@0.22.0

## 2.7.25

### Patch Changes

- @module-federation/runtime@0.21.6
- @module-federation/enhanced@0.21.6
- @module-federation/sdk@0.21.6

## 2.7.24

### Patch Changes

- Updated dependencies [94d8868]
  - @module-federation/sdk@0.21.5
  - @module-federation/enhanced@0.21.5
  - @module-federation/runtime@0.21.5

## 2.7.23

### Patch Changes

- Updated dependencies [a50e068]
  - @module-federation/enhanced@0.21.4
  - @module-federation/sdk@0.21.4
  - @module-federation/runtime@0.21.4

## 2.7.22

### Patch Changes

- @module-federation/runtime@0.21.3
- @module-federation/enhanced@0.21.3
- @module-federation/sdk@0.21.3

## 2.7.21

### Patch Changes

- @module-federation/enhanced@0.21.2
- @module-federation/runtime@0.21.2
- @module-federation/sdk@0.21.2

## 2.7.20

### Patch Changes

- @module-federation/runtime@0.21.1
- @module-federation/enhanced@0.21.1
- @module-federation/sdk@0.21.1

## 2.7.19

### Patch Changes

- Updated dependencies [d1e90a4]
  - @module-federation/sdk@0.21.0
  - @module-federation/enhanced@0.21.0
  - @module-federation/runtime@0.21.0

## 2.7.18

### Patch Changes

- 25df940: catch runInThisContext errors and handle req error in httpVmStrategy
- Updated dependencies [dcc290e]
- Updated dependencies [2eea0d0]
- Updated dependencies [22b9ff9]
- Updated dependencies [8a80605]
- Updated dependencies [e89e972]
- Updated dependencies [c66c21e]
- Updated dependencies [37346d4]
- Updated dependencies [8038f61]
- Updated dependencies [639a83b]
  - @module-federation/enhanced@0.20.0
  - @module-federation/runtime@0.20.0
  - @module-federation/sdk@0.20.0

## 2.7.17

### Patch Changes

- Updated dependencies
  - @module-federation/sdk@0.19.1
  - @module-federation/enhanced@0.19.1
  - @module-federation/runtime@0.19.1

## 2.7.16

### Patch Changes

- @module-federation/runtime@0.19.0
- @module-federation/enhanced@0.19.0
- @module-federation/sdk@0.19.0

## 2.7.15

### Patch Changes

- Updated dependencies [8061f8c]
  - @module-federation/runtime@0.18.4
  - @module-federation/sdk@0.18.4
  - @module-federation/enhanced@0.18.4

## 2.7.14

### Patch Changes

- @module-federation/runtime@0.18.3
- @module-federation/enhanced@0.18.3
- @module-federation/sdk@0.18.3

## 2.7.13

### Patch Changes

- Updated dependencies [756750e]
- Updated dependencies [756750e]
- Updated dependencies [756750e]
  - @module-federation/enhanced@0.18.2
  - @module-federation/runtime@0.18.2
  - @module-federation/sdk@0.18.2

## 2.7.12

### Patch Changes

- 0bf3a3a: fix(node): prevent infinite recursion in module imports
  - Add import cache to prevent infinite recursion when modules have circular dependencies
  - Cache import promises to ensure each module is only imported once
  - Clear cache on import errors to allow retry attempts
  - Add comprehensive test coverage for recursion scenarios

- Updated dependencies [0bf3a3a]
- Updated dependencies [0bf3a3a]
- Updated dependencies [7dbc25d]
  - @module-federation/enhanced@0.18.1
  - @module-federation/sdk@0.18.1
  - @module-federation/runtime@0.18.1

## 2.7.11

### Patch Changes

- Updated dependencies [609d477]
- Updated dependencies [0ab51b8]
- Updated dependencies [98a29c3]
- Updated dependencies [f6381e6]
  - @module-federation/runtime@0.18.0
  - @module-federation/enhanced@0.18.0
  - @module-federation/sdk@0.18.0

## 2.7.10

### Patch Changes

- Updated dependencies [bc3bc10]
- Updated dependencies [7000c1f]
- Updated dependencies [2428be0]
- Updated dependencies [4ffefbe]
- Updated dependencies [a7cf276]
- Updated dependencies [1825b9d]
- Updated dependencies [8727aa3]
  - @module-federation/enhanced@0.17.1
  - @module-federation/runtime@0.17.1
  - @module-federation/sdk@0.17.1

## 2.7.9

### Patch Changes

- 3f736b6: chore: rename FederationHost to ModuleFederation
- Updated dependencies [3f736b6]
- Updated dependencies [3f736b6]
- Updated dependencies [3f736b6]
- Updated dependencies [3f736b6]
  - @module-federation/runtime@0.17.0
  - @module-federation/enhanced@0.17.0
  - @module-federation/sdk@0.17.0

## 2.7.8

### Patch Changes

- 98136ca: fix(node): use contenthash instead of chunkhash
- Updated dependencies [1485fcf]
  - @module-federation/sdk@0.16.0
  - @module-federation/enhanced@0.16.0
  - @module-federation/runtime@0.16.0

## 2.7.7

### Patch Changes

- Updated dependencies [ad446af]
  - @module-federation/enhanced@0.15.0
  - @module-federation/runtime@0.15.0
  - @module-federation/sdk@0.15.0

## 2.7.6

### Patch Changes

- @module-federation/runtime@0.14.3
- @module-federation/enhanced@0.14.3
- @module-federation/sdk@0.14.3

## 2.7.5

### Patch Changes

- @module-federation/runtime@0.14.2
- @module-federation/enhanced@0.14.2
- @module-federation/sdk@0.14.2

## 2.7.4

### Patch Changes

- @module-federation/enhanced@0.14.1
- @module-federation/runtime@0.14.1
- @module-federation/sdk@0.14.1

## 2.7.3

### Patch Changes

- Updated dependencies [82b8cac]
- Updated dependencies [82b8cac]
- Updated dependencies [0eb6697]
  - @module-federation/enhanced@0.14.0
  - @module-federation/sdk@0.14.0
  - @module-federation/runtime@0.14.0

## 2.7.2

### Patch Changes

- @module-federation/enhanced@0.13.1
- @module-federation/runtime@0.13.1
- @module-federation/sdk@0.13.1

## 2.7.1

### Patch Changes

- 122f1b3: fix: remove chunks from installedChunks on fail to enable retries
- 38f324f: Disable live bindings on cjs builds of the runtime packages
- Updated dependencies [9efb9b9]
- Updated dependencies [38f324f]
  - @module-federation/enhanced@0.13.0
  - @module-federation/utilities@3.1.53
  - @module-federation/runtime@0.13.0
  - @module-federation/sdk@0.13.0

## 2.7.0

### Minor Changes

- c399b9a: Switch to esm modules by default

### Patch Changes

- Updated dependencies [f4fb242]
- Updated dependencies [f4fb242]
- Updated dependencies [f4fb242]
- Updated dependencies [f4fb242]
- Updated dependencies [c399b9a]
- Updated dependencies [ef96c4d]
- Updated dependencies [f4fb242]
- Updated dependencies [f4fb242]
  - @module-federation/enhanced@0.12.0
  - @module-federation/runtime@0.12.0
  - @module-federation/sdk@0.12.0
  - @module-federation/utilities@3.1.52

## 2.6.33

### Patch Changes

- ed8bda3: support undoPath and rootOutputDir for correct remote chunk resolution in node
- Updated dependencies [64a2bc1]
- Updated dependencies [ebe7d89]
- Updated dependencies [c14842f]
  - @module-federation/sdk@0.11.4
  - @module-federation/enhanced@0.11.4
  - @module-federation/runtime@0.11.4
  - @module-federation/utilities@3.1.51

## 2.6.32

### Patch Changes

- e5fae18: support undoPath and rootOutputDir for correct remote chunk resolution in node
  - @module-federation/runtime@0.11.3
  - @module-federation/enhanced@0.11.3
  - @module-federation/sdk@0.11.3
  - @module-federation/utilities@3.1.50

## 2.6.31

### Patch Changes

- Updated dependencies [047857b]
  - @module-federation/sdk@0.11.2
  - @module-federation/runtime@0.11.2
  - @module-federation/enhanced@0.11.2
  - @module-federation/utilities@3.1.49

## 2.6.30

### Patch Changes

- Updated dependencies [09d6bc1]
  - @module-federation/enhanced@0.11.1
  - @module-federation/runtime@0.11.1
  - @module-federation/sdk@0.11.1
  - @module-federation/utilities@3.1.48

## 2.6.29

### Patch Changes

- 5c4175e: fix(node): delete server module cache if hot reload
- Updated dependencies [fce107e]
- Updated dependencies [fce107e]
  - @module-federation/enhanced@0.11.0
  - @module-federation/sdk@0.11.0
  - @module-federation/runtime@0.11.0
  - @module-federation/utilities@3.1.47

## 2.6.28

### Patch Changes

- Updated dependencies [0f71cbc]
- Updated dependencies [22fcccd]
  - @module-federation/sdk@0.10.0
  - @module-federation/enhanced@0.10.0
  - @module-federation/runtime@0.10.0
  - @module-federation/utilities@3.1.46

## 2.6.27

### Patch Changes

- Updated dependencies [35d925b]
- Updated dependencies [35d925b]
- Updated dependencies [8acd217]
  - @module-federation/sdk@0.9.1
  - @module-federation/enhanced@0.9.1
  - @module-federation/runtime@0.9.1
  - @module-federation/utilities@3.1.45

## 2.6.26

### Patch Changes

- @module-federation/enhanced@0.9.0
- @module-federation/runtime@0.9.0
- @module-federation/sdk@0.9.0
- @module-federation/utilities@3.1.44

## 2.6.25

### Patch Changes

- Updated dependencies [9062cee]
  - @module-federation/enhanced@0.8.12
  - @module-federation/runtime@0.8.12
  - @module-federation/sdk@0.8.12
  - @module-federation/utilities@3.1.43

## 2.6.24

### Patch Changes

- @module-federation/runtime@0.8.11
- @module-federation/enhanced@0.8.11
- @module-federation/sdk@0.8.11
- @module-federation/utilities@3.1.42

## 2.6.23

### Patch Changes

- @module-federation/runtime@0.8.10
- @module-federation/enhanced@0.8.10
- @module-federation/sdk@0.8.10
- @module-federation/utilities@3.1.41

## 2.6.22

### Patch Changes

- Updated dependencies [6e3afc6]
  - @module-federation/enhanced@0.8.9
  - @module-federation/runtime@0.8.9
  - @module-federation/sdk@0.8.9
  - @module-federation/utilities@3.1.40

## 2.6.21

### Patch Changes

- Updated dependencies [eda5184]
  - @module-federation/enhanced@0.8.8
  - @module-federation/runtime@0.8.8
  - @module-federation/sdk@0.8.8
  - @module-federation/utilities@3.1.39

## 2.6.20

### Patch Changes

- Updated dependencies [835b09c]
- Updated dependencies [f573ad0]
- Updated dependencies [336f3d8]
- Updated dependencies [4fd33fb]
  - @module-federation/sdk@0.8.7
  - @module-federation/enhanced@0.8.7
  - @module-federation/runtime@0.8.7
  - @module-federation/utilities@3.1.38

## 2.6.19

### Patch Changes

- @module-federation/enhanced@0.8.6
- @module-federation/runtime@0.8.6
- @module-federation/sdk@0.8.6
- @module-federation/utilities@3.1.37

## 2.6.18

### Patch Changes

- @module-federation/runtime@0.8.5
- @module-federation/enhanced@0.8.5
- @module-federation/sdk@0.8.5
- @module-federation/utilities@3.1.36

## 2.6.17

### Patch Changes

- @module-federation/enhanced@0.8.4
- @module-federation/runtime@0.8.4
- @module-federation/sdk@0.8.4
- @module-federation/utilities@3.1.35

## 2.6.16

### Patch Changes

- Updated dependencies [f817674]
- Updated dependencies [8e172c8]
  - @module-federation/runtime@0.8.3
  - @module-federation/sdk@0.8.3
  - @module-federation/enhanced@0.8.3
  - @module-federation/utilities@3.1.34

## 2.6.15

### Patch Changes

- Updated dependencies [fa7a0bd]
  - @module-federation/runtime@0.8.2
  - @module-federation/enhanced@0.8.2
  - @module-federation/sdk@0.8.2
  - @module-federation/utilities@3.1.33

## 2.6.14

### Patch Changes

- @module-federation/enhanced@0.8.1
- @module-federation/runtime@0.8.1
- @module-federation/sdk@0.8.1
- @module-federation/utilities@3.1.32

## 2.6.13

### Patch Changes

- @module-federation/runtime@0.8.0
- @module-federation/enhanced@0.8.0
- @module-federation/sdk@0.8.0
- @module-federation/utilities@3.1.31

## 2.6.12

### Patch Changes

- Updated dependencies [a960c88]
- Updated dependencies [e26d107]
  - @module-federation/runtime@0.7.7
  - @module-federation/enhanced@0.7.7
  - @module-federation/sdk@0.7.7
  - @module-federation/utilities@3.1.30

## 2.6.11

### Patch Changes

- 6d35cf7: use eval for require to avoid bundler warnings
  - @module-federation/runtime@0.7.6
  - @module-federation/enhanced@0.7.6
  - @module-federation/sdk@0.7.6
  - @module-federation/utilities@3.1.29

## 2.6.10

### Patch Changes

- Updated dependencies [5613265]
  - @module-federation/enhanced@0.7.5
  - @module-federation/runtime@0.7.5
  - @module-federation/sdk@0.7.5
  - @module-federation/utilities@3.1.28

## 2.6.9

### Patch Changes

- Updated dependencies [ff8ce29]
  - @module-federation/runtime@0.7.4
  - @module-federation/enhanced@0.7.4
  - @module-federation/sdk@0.7.4
  - @module-federation/utilities@3.1.27

## 2.6.8

### Patch Changes

- Updated dependencies [4ab9295]
- Updated dependencies [c2b1efa]
  - @module-federation/utilities@3.1.26
  - @module-federation/runtime@0.7.3
  - @module-federation/sdk@0.7.3
  - @module-federation/enhanced@0.7.3

## 2.6.7

### Patch Changes

- @module-federation/enhanced@0.7.2
- @module-federation/runtime@0.7.2
- @module-federation/sdk@0.7.2
- @module-federation/utilities@3.1.25

## 2.6.6

### Patch Changes

- 66ba7b1: fix: clear globalLoading cache in node env
- Updated dependencies [66ba7b1]
- Updated dependencies [8712967]
- Updated dependencies [6db4c5f]
- Updated dependencies [47fdbc2]
  - @module-federation/runtime@0.7.1
  - @module-federation/sdk@0.7.1
  - @module-federation/enhanced@0.7.1
  - @module-federation/utilities@3.1.24

## 2.6.5

### Patch Changes

- Updated dependencies [752537b]
- Updated dependencies [54bfd1c]
- Updated dependencies [879ad87]
- Updated dependencies [4eb09e7]
- Updated dependencies [206b56d]
  - @module-federation/runtime@0.7.0
  - @module-federation/sdk@0.7.0
  - @module-federation/enhanced@0.7.0
  - @module-federation/utilities@3.1.23

## 2.6.4

### Patch Changes

- Updated dependencies [f779188]
- Updated dependencies [024df60]
  - @module-federation/sdk@0.6.16
  - @module-federation/runtime@0.6.16
  - @module-federation/enhanced@0.6.16
  - @module-federation/utilities@3.1.22

## 2.6.3

### Patch Changes

- Updated dependencies [ec31539]
  - @module-federation/runtime@0.6.15
  - @module-federation/enhanced@0.6.15
  - @module-federation/sdk@0.6.15
  - @module-federation/utilities@3.1.21

## 2.6.2

### Patch Changes

- 87a2862: add optional check while accessing webpack internals
- Updated dependencies [ad605d2]
  - @module-federation/enhanced@0.6.14
  - @module-federation/runtime@0.6.14
  - @module-federation/sdk@0.6.14
  - @module-federation/utilities@3.1.20

## 2.6.1

### Patch Changes

- f1b8848: Improved error handling and cache clearing process in hot-reload utility.
  - Added error handling with try-catch block to manage potential exceptions when clearing the path cache.
  - Replaced direct use of module with a reference to currentChunk for cache path operations.
  - Ensured compatibility with TypeScript by adding @ts-ignore annotations where necessary.

  ```
  - @module-federation/runtime@0.6.13
  - @module-federation/enhanced@0.6.13
  - @module-federation/sdk@0.6.13
  - @module-federation/utilities@3.1.19
  ```

## 2.6.0

### Minor Changes

- 1478f50: Enhanced hot-reload functionality with module decaching and improved type safety.
  - Added `callsite` package for resolving module paths.
  - Implemented `decache` and `searchCache` functions to remove modules from cache safely.
    - Ensure proper handling of relative module paths.
    - Avoid issues with native modules during decaching.
  - Refactored hot-reload logic to use the new decache functionality.
  - Improved type definitions and type safety throughout `hot-reload.ts`.
    - Properly typed function return values.
    - Added TypeScript annotations for better clarity.

### Patch Changes

- 1478f50: Add global flag `moduleGraphDirty` to control forced revalidation in hot-reload.
  - Introduced new global variable `moduleGraphDirty`.
    - Initialized `moduleGraphDirty` to `false` in the global scope.
  - Modified `revalidate` function to check `moduleGraphDirty` flag.
    - Forces revalidation if `moduleGraphDirty` is `true`.
  - @module-federation/runtime@0.6.12
  - @module-federation/enhanced@0.6.12
  - @module-federation/sdk@0.6.12
  - @module-federation/utilities@3.1.18

## 2.5.21

### Patch Changes

- Updated dependencies [ea6d417]
- Updated dependencies [d5a3072]
  - @module-federation/runtime@0.6.11
  - @module-federation/sdk@0.6.11
  - @module-federation/enhanced@0.6.11
  - @module-federation/utilities@3.1.17

## 2.5.20

### Patch Changes

- Updated dependencies [6b02145]
- Updated dependencies [b704f30]
- Updated dependencies [22a3b83]
  - @module-federation/enhanced@0.6.10
  - @module-federation/runtime@0.6.10
  - @module-federation/sdk@0.6.10
  - @module-federation/utilities@3.1.16

## 2.5.19

### Patch Changes

- Updated dependencies [70a1708]
  - @module-federation/enhanced@0.6.9
  - @module-federation/runtime@0.6.9
  - @module-federation/sdk@0.6.9
  - @module-federation/utilities@3.1.15

## 2.5.18

### Patch Changes

- Updated dependencies [32db0ac]
- Updated dependencies [32db0ac]
- Updated dependencies [6c5f444]
- Updated dependencies [fac6ecf]
  - @module-federation/sdk@0.6.8
  - @module-federation/runtime@0.6.8
  - @module-federation/enhanced@0.6.8
  - @module-federation/utilities@3.1.14

## 2.5.17

### Patch Changes

- Updated dependencies [1b6bf0e]
- Updated dependencies [9e32644]
- Updated dependencies [9e32644]
- Updated dependencies [9e32644]
- Updated dependencies [9e32644]
- Updated dependencies [9e32644]
- Updated dependencies [9e32644]
  - @module-federation/enhanced@0.6.7
  - @module-federation/runtime@0.6.7
  - @module-federation/sdk@0.6.7
  - @module-federation/utilities@3.1.13

## 2.5.16

### Patch Changes

- @module-federation/enhanced@0.6.6
- @module-federation/runtime@0.6.6
- @module-federation/sdk@0.6.6
- @module-federation/utilities@3.1.12

## 2.5.15

### Patch Changes

- @module-federation/enhanced@0.6.5
- @module-federation/runtime@0.6.5
- @module-federation/sdk@0.6.5
- @module-federation/utilities@3.1.11

## 2.5.14

### Patch Changes

- @module-federation/enhanced@0.6.4
- @module-federation/runtime@0.6.4
- @module-federation/sdk@0.6.4
- @module-federation/utilities@3.1.10

## 2.5.13

### Patch Changes

- @module-federation/runtime@0.6.3
- @module-federation/enhanced@0.6.3
- @module-federation/sdk@0.6.3
- @module-federation/utilities@3.1.9

## 2.5.12

### Patch Changes

- Updated dependencies [9f98292]
  - @module-federation/runtime@0.6.2
  - @module-federation/enhanced@0.6.2
  - @module-federation/sdk@0.6.2
  - @module-federation/utilities@3.1.8

## 2.5.11

### Patch Changes

- 2855583: remove old experiment flag from node plugin
- Updated dependencies [2855583]
- Updated dependencies [2855583]
- Updated dependencies [2855583]
- Updated dependencies [813680f]
  - @module-federation/enhanced@0.6.1
  - @module-federation/runtime@0.6.1
  - @module-federation/sdk@0.6.1
  - @module-federation/utilities@3.1.7

## 2.5.10

### Patch Changes

- Updated dependencies [f245bb3]
- Updated dependencies [1d9bb77]
  - @module-federation/enhanced@0.6.0
  - @module-federation/sdk@0.6.0
  - @module-federation/runtime@0.6.0
  - @module-federation/utilities@3.1.6

## 2.5.9

### Patch Changes

- Updated dependencies [24ba96e]
- Updated dependencies [b90fa7d]
  - @module-federation/runtime@0.5.2
  - @module-federation/enhanced@0.5.2
  - @module-federation/sdk@0.5.2
  - @module-federation/utilities@3.1.5

## 2.5.8

### Patch Changes

- @module-federation/enhanced@0.5.1
- @module-federation/runtime@0.5.1
- @module-federation/sdk@0.5.1
- @module-federation/utilities@3.1.4

## 2.5.7

### Patch Changes

- Updated dependencies [8378a77]
- Updated dependencies [5c7ac8a]
  - @module-federation/runtime@0.5.0
  - @module-federation/sdk@0.5.0
  - @module-federation/enhanced@0.5.0
  - @module-federation/utilities@3.1.3

## 2.5.6

### Patch Changes

- Updated dependencies [a335707]
- Updated dependencies [f2f02c9]
- Updated dependencies [a6e2bed]
- Updated dependencies [a6e2bed]
  - @module-federation/enhanced@0.4.0
  - @module-federation/runtime@0.4.0
  - @module-federation/sdk@0.4.0
  - @module-federation/utilities@3.1.2

## 2.5.5

### Patch Changes

- Updated dependencies [59db2fd]
  - @module-federation/enhanced@0.3.5
  - @module-federation/runtime@0.3.5
  - @module-federation/sdk@0.3.5
  - @module-federation/utilities@3.1.1

## 2.5.4

### Patch Changes

- Updated dependencies [67ea678]
- Updated dependencies [d26d7e6]
- Updated dependencies [bb1e471]
  - @module-federation/runtime@0.3.4
  - @module-federation/utilities@3.1.0
  - @module-federation/enhanced@0.3.4
  - @module-federation/sdk@0.3.4

## 2.5.3

### Patch Changes

- 85c6a12: fix: support rspack ssr live reload
  - @module-federation/runtime@0.3.3
  - @module-federation/enhanced@0.3.3
  - @module-federation/sdk@0.3.3
  - @module-federation/utilities@3.0.39

## 2.5.2

### Patch Changes

- Updated dependencies [85ae159]
  - @module-federation/enhanced@0.3.2
  - @module-federation/runtime@0.3.2
  - @module-federation/sdk@0.3.2
  - @module-federation/utilities@3.0.38

## 2.5.1

### Patch Changes

- @module-federation/enhanced@0.3.1
- @module-federation/runtime@0.3.1
- @module-federation/sdk@0.3.1
- @module-federation/utilities@3.0.37

## 2.5.0

### Minor Changes

- fa37cc4: feat: support modern.js ssr [#2348](https://github.com/module-federation/core/issues/2348)

### Patch Changes

- Updated dependencies [fa37cc4]
  - @module-federation/enhanced@0.3.0
  - @module-federation/runtime@0.3.0
  - @module-federation/sdk@0.3.0
  - @module-federation/utilities@3.0.36

## 2.4.2

### Patch Changes

- @module-federation/enhanced@0.2.8
- @module-federation/runtime@0.2.8
- @module-federation/sdk@0.2.8
- @module-federation/utilities@3.0.35

## 2.4.1

### Patch Changes

- Updated dependencies [b00ef13]
  - @module-federation/enhanced@0.2.7
  - @module-federation/sdk@0.2.7
  - @module-federation/runtime@0.2.7
  - @module-federation/utilities@3.0.34

## 2.4.0

### Minor Changes

- 91bf689: dynamic import callback handler passed to vm. may require NODE_OPTIONS="--experimental-vm-modules"

### Patch Changes

- 54bcdd1: remove loggers from node runtime plugin
- Updated dependencies [4488064]
- Updated dependencies [91bf689]
  - @module-federation/enhanced@0.2.6
  - @module-federation/sdk@0.2.6
  - @module-federation/runtime@0.2.6
  - @module-federation/utilities@3.0.33

## 2.3.2

### Patch Changes

- Updated dependencies [8cce571]
  - @module-federation/runtime@0.2.5
  - @module-federation/sdk@0.2.5
  - @module-federation/enhanced@0.2.5
  - @module-federation/utilities@3.0.32

## 2.3.1

### Patch Changes

- Updated dependencies [60cd259]
- Updated dependencies [09b792d]
- Updated dependencies [09b792d]
  - @module-federation/runtime@0.2.4
  - @module-federation/sdk@0.2.4
  - @module-federation/enhanced@0.2.4
  - @module-federation/utilities@3.0.31

## 2.3.0

### Minor Changes

- 32f26af: fetch hook supported in node runtime plugin

### Patch Changes

- 32f26af: allow fetch override on runtime plugin with globalThis.webpackChunkLoad
- Updated dependencies [32f26af]
- Updated dependencies [32f26af]
- Updated dependencies [32f26af]
  - @module-federation/sdk@0.2.3
  - @module-federation/runtime@0.2.3
  - @module-federation/enhanced@0.2.3
  - @module-federation/utilities@3.0.30

## 2.2.15

### Patch Changes

- @module-federation/enhanced@0.2.2
- @module-federation/runtime@0.2.2
- @module-federation/sdk@0.2.2
- @module-federation/utilities@3.0.29

## 2.2.14

### Patch Changes

- Updated dependencies [88445e7]
  - @module-federation/enhanced@0.2.1
  - @module-federation/sdk@0.2.1
  - @module-federation/runtime@0.2.1
  - @module-federation/utilities@3.0.28

## 2.2.13

### Patch Changes

- @module-federation/enhanced@0.2.0
- @module-federation/runtime@0.2.0
- @module-federation/sdk@0.2.0
- @module-federation/utilities@3.0.27

## 2.2.12

### Patch Changes

- Updated dependencies [88900ad]
- Updated dependencies [1e93c5e]
  - @module-federation/sdk@0.1.21
  - @module-federation/enhanced@0.1.21
  - @module-federation/runtime@0.1.21
  - @module-federation/utilities@3.0.26

## 2.2.11

### Patch Changes

- Updated dependencies [766de80]
- Updated dependencies [652c8a2]
- Updated dependencies [685c607]
- Updated dependencies [d5ac542]
- Updated dependencies [05c43f3]
- Updated dependencies [e8e0969]
- Updated dependencies [349c381]
  - @module-federation/enhanced@0.1.20
  - @module-federation/runtime@0.1.20
  - @module-federation/sdk@0.1.20
  - @module-federation/utilities@3.0.25

## 2.2.10

### Patch Changes

- Updated dependencies [031454d]
- Updated dependencies [e1518e2]
- Updated dependencies [b0a31a7]
- Updated dependencies [a2bfb9b]
  - @module-federation/runtime@0.1.19
  - @module-federation/sdk@0.1.19
  - @module-federation/enhanced@0.1.19
  - @module-federation/utilities@3.0.24

## 2.2.9

### Patch Changes

- Updated dependencies [80af3f3]
- Updated dependencies [80af3f3]
  - @module-federation/runtime@0.1.18
  - @module-federation/sdk@0.1.18
  - @module-federation/enhanced@0.1.18
  - @module-federation/utilities@3.0.23

## 2.2.8

### Patch Changes

- Updated dependencies [26bff6e]
  - @module-federation/runtime@0.1.17
  - @module-federation/enhanced@0.1.17
  - @module-federation/sdk@0.1.17
  - @module-federation/utilities@3.0.22

## 2.2.7

### Patch Changes

- Updated dependencies [103cd07]
- Updated dependencies [425fc9d]
- Updated dependencies [364f2bc]
  - @module-federation/runtime@0.1.16
  - @module-federation/sdk@0.1.16
  - @module-federation/enhanced@0.1.16
  - @module-federation/utilities@3.0.21

## 2.2.6

### Patch Changes

- @module-federation/enhanced@0.1.15
- @module-federation/runtime@0.1.15
- @module-federation/sdk@0.1.15
- @module-federation/utilities@3.0.20

## 2.2.5

### Patch Changes

- 450c224: missing variable in runtime plugin error call
- Updated dependencies [103b2b8]
  - @module-federation/runtime@0.1.14
  - @module-federation/sdk@0.1.14
  - @module-federation/enhanced@0.1.14
  - @module-federation/utilities@3.0.19

## 2.2.4

### Patch Changes

- 890fff8: fix missing variable in runtime plugin when setting to global for script types
- Updated dependencies [d259a37]
- Updated dependencies [08740a0]
- Updated dependencies [0113b81]
- Updated dependencies [d259a37]
- Updated dependencies [2e52e51]
  - @module-federation/runtime@0.1.13
  - @module-federation/enhanced@0.1.13
  - @module-federation/sdk@0.1.13
  - @module-federation/utilities@3.0.18

## 2.2.3

### Patch Changes

- 7d0a049: fix chunk load logic order of runtime plugin
- Updated dependencies [371d1f1]
  - @module-federation/runtime@0.1.12
  - @module-federation/enhanced@0.1.12
  - @module-federation/sdk@0.1.12
  - @module-federation/utilities@3.0.17

## 2.2.2

### Patch Changes

- Updated dependencies [328cd99]
- Updated dependencies [d45ee54]
- Updated dependencies [3d2c63a]
  - @module-federation/runtime@0.1.11
  - @module-federation/enhanced@0.1.11
  - @module-federation/sdk@0.1.11
  - @module-federation/utilities@3.0.16

## 2.2.1

### Patch Changes

- @module-federation/enhanced@0.1.10
- @module-federation/runtime@0.1.10
- @module-federation/sdk@0.1.10
- @module-federation/utilities@3.0.15

## 2.2.0

### Minor Changes

- f3b764a: Node Runtime Plugin implementation and options

### Patch Changes

- Updated dependencies [fcbae83]
- Updated dependencies [5ef0150]
  - @module-federation/enhanced@0.1.9
  - @module-federation/runtime@0.1.9
  - @module-federation/sdk@0.1.9
  - @module-federation/utilities@3.0.14

## 2.1.8

### Patch Changes

- Updated dependencies [56eb56a]
- Updated dependencies [b120511]
  - @module-federation/enhanced@0.1.8
  - @module-federation/runtime@0.1.8
  - @module-federation/sdk@0.1.8
  - @module-federation/utilities@3.0.13

## 2.1.7

### Patch Changes

- Updated dependencies [648353b]
- Updated dependencies [648353b]
- Updated dependencies [35ebb46]
  - @module-federation/runtime@0.1.7
  - @module-federation/enhanced@0.1.7
  - @module-federation/sdk@0.1.7
  - @module-federation/utilities@3.0.12

## 2.1.6

### Patch Changes

- 72c7b80: chore: fix release tag
- Updated dependencies [72c7b80]
  - @module-federation/runtime@0.1.6
  - @module-federation/enhanced@0.1.6
  - @module-federation/sdk@0.1.6
  - @module-federation/utilities@3.0.11

## 2.1.5

### Patch Changes

- Updated dependencies [876a4ff]
- Updated dependencies [e0acf83]
- Updated dependencies [ca271ab]
- Updated dependencies [f26aa2d]
- Updated dependencies [1a9c6e7]
  - @module-federation/runtime@0.1.5
  - @module-federation/enhanced@0.1.5
  - @module-federation/sdk@0.1.5
  - @module-federation/utilities@3.0.10

## 2.1.4

### Patch Changes

- Updated dependencies [8f3a440]
- Updated dependencies [2f697b9]
- Updated dependencies [8f3a440]
  - @module-federation/enhanced@0.1.4
  - @module-federation/sdk@0.1.4
  - @module-federation/runtime@0.1.4
  - @module-federation/utilities@3.0.9

## 2.1.3

### Patch Changes

- Updated dependencies [6b3b210]
- Updated dependencies [32eba3c]
- Updated dependencies [6b3b210]
  - @module-federation/runtime@0.1.3
  - @module-federation/enhanced@0.1.3
  - @module-federation/sdk@0.1.3
  - @module-federation/utilities@3.0.8

## 2.1.2

### Patch Changes

- 1bb03d1: chore: enhanced export runtime
- Updated dependencies [c1efbbf]
- Updated dependencies [c8c0ad2]
- Updated dependencies [1bb03d1]
- Updated dependencies [1bb03d1]
- Updated dependencies [f9335c7]
  - @module-federation/enhanced@0.1.2
  - @module-federation/sdk@0.1.2
  - @module-federation/utilities@3.0.7
  - @module-federation/runtime@0.1.2

## 2.1.1

### Patch Changes

- Updated dependencies [ee57fb0]
  - @module-federation/enhanced@0.1.1
  - @module-federation/runtime@0.1.1
  - @module-federation/sdk@0.1.1

## 2.1.0

### Minor Changes

- df3ef24: entry tracking and improved hot reloading for node

### Patch Changes

- Updated dependencies [df3ef24]
- Updated dependencies [df3ef24]
- Updated dependencies [df3ef24]
- Updated dependencies [df3ef24]
- Updated dependencies [df3ef24]
  - @module-federation/enhanced@0.1.0
  - @module-federation/runtime@0.1.0
  - @module-federation/sdk@0.1.0

## 2.0.15

### Patch Changes

- Updated dependencies [ce0597e]
  - @module-federation/runtime@0.0.17
  - @module-federation/enhanced@0.0.17
  - @module-federation/sdk@0.0.17

## 2.0.14

### Patch Changes

- @module-federation/enhanced@0.0.16
- @module-federation/runtime@0.0.16
- @module-federation/sdk@0.0.16

## 2.0.13

### Patch Changes

- Updated dependencies [3a45d99]
- Updated dependencies [ba5bedd]
- Updated dependencies [6e9b6d5]
  - @module-federation/sdk@0.0.15
  - @module-federation/enhanced@0.0.15
  - @module-federation/runtime@0.0.15

## 2.0.12

### Patch Changes

- a050645: Expose node script loaders to bundler runtime. Replace require.loadScript from federation/node to use federation.runtime.loadScriptNode
- d21216a: add encoding peer dependency for node-fetch
- Updated dependencies [a050645]
- Updated dependencies [4fc20cc]
- Updated dependencies [cd8c7bf]
- Updated dependencies [5576c6b]
- Updated dependencies [a050645]
  - @module-federation/runtime@0.0.14
  - @module-federation/sdk@0.0.14
  - @module-federation/utilities@3.0.6
  - @module-federation/enhanced@0.0.14

## 2.0.11

### Patch Changes

- Updated dependencies [804447c]
  - @module-federation/runtime@0.0.13
  - @module-federation/sdk@0.0.13
  - @module-federation/enhanced@0.0.13

## 2.0.10

### Patch Changes

- Updated dependencies [4ca0c7b]
  - @module-federation/enhanced@0.0.12
  - @module-federation/runtime@0.0.12
  - @module-federation/sdk@0.0.12

## 2.0.9

### Patch Changes

- Updated dependencies [b2ead7a]
- Updated dependencies [589a3bd]
- Updated dependencies [5c17bc4]
  - @module-federation/runtime@0.0.11
  - @module-federation/enhanced@0.0.11
  - @module-federation/sdk@0.0.11

## 2.0.8

### Patch Changes

- 2b34e46: Refactor AutomaticPublicPath plugin to use federation global manager for auto path resolution in node.js
- 73eb07e: Rewrite chunk flushing and hot reloading to use federation runtime apis
- Updated dependencies [2d774d1]
- Updated dependencies [51b18e0]
- Updated dependencies [2097daa]
  - @module-federation/runtime@0.0.10
  - @module-federation/enhanced@0.0.10
  - @module-federation/sdk@0.0.10

## 2.0.7

### Patch Changes

- Updated dependencies [1147f48]
- Updated dependencies [cf8634d]
- Updated dependencies [2ad29a6]
  - @module-federation/enhanced@0.0.9
  - @module-federation/sdk@0.0.9

## 2.0.6

### Patch Changes

- Updated dependencies [98eb40d]
- Updated dependencies [98eb40d]
  - @module-federation/sdk@0.0.8
  - @module-federation/enhanced@0.0.8

## 2.0.5

### Patch Changes

- @module-federation/enhanced@0.0.7
- @module-federation/sdk@0.0.7

## 2.0.4

### Patch Changes

- @module-federation/enhanced@0.0.6
- @module-federation/sdk@0.0.6

## 2.0.3

### Patch Changes

- Updated dependencies [5a79cb3]
  - @module-federation/sdk@0.0.5
  - @module-federation/enhanced@0.0.5

## 2.0.2

### Patch Changes

- Updated dependencies [966c737]
  - @module-federation/utilities@3.0.5
  - @module-federation/enhanced@0.0.4
  - @module-federation/sdk@0.0.4

### Bug Fixes

- align with bytedance linting ([8000055](https://github.com/module-federation/core/commit/800005571f37e0d1b31590834ddcd4d98bbd3086))
- **enhanced:** refactory async boundary plugin ([230a105](https://github.com/module-federation/core/commit/230a105b230ba108318d3e0aab6bea8e94fb3699))

# [2.1.0-canary.5](https://github.com/module-federation/core/compare/node-2.1.0-canary.4...node-2.1.0-canary.5) (2023-11-20)

### Bug Fixes

- **enhanced:** use getAllReferencedChunks api for federation indexing ([b8846be](https://github.com/module-federation/core/commit/b8846be5135c58841c3c22453e45751bebbecdeb))
- **nextjs-mf:** Improved async startup dep track ([839e47b](https://github.com/module-federation/core/commit/839e47bc7e1b887f0729c17257e6dd17cc3e3a5d))
- nx build dep sync ([38c0902](https://github.com/module-federation/core/commit/38c09025aeee8b3bb91f45721678d59ff814b8ba))
- rename plugin took tap ([b1e0f58](https://github.com/module-federation/core/commit/b1e0f58d689a60223b03277fbffe3c5bd18dd481))

### Features

- **enhanced:** ✨ Reference Hoisting ([6ab3e72](https://github.com/module-federation/core/commit/6ab3e72b147bf8338a4e50fee2ff49cc79c53195))
- **enhanced:** HoistContainerReferencesPlugin ([adc00e7](https://github.com/module-federation/core/commit/adc00e744522d3a96cbac7ff4f6fdfa435f77896))
- **nextjs-mf:** Use HoistReferencePlugin over DelegatePlugin ([e8f1e43](https://github.com/module-federation/core/commit/e8f1e437f13ad0b922c7e147c4911d83ebf1b226))

# [2.1.0-canary.4](https://github.com/module-federation/core/compare/node-2.1.0-canary.3...node-2.1.0-canary.4) (2023-11-08)

### Bug Fixes

- **enhanced:** correct schema validation issues ([5a04a81](https://github.com/module-federation/core/commit/5a04a812f505ab8287d206abd0a6996057a994fc))

# [2.1.0-canary.3](https://github.com/module-federation/core/compare/node-2.1.0-canary.2...node-2.1.0-canary.3) (2023-11-08)

### Bug Fixes

- fix version missmatch ([2d45df4](https://github.com/module-federation/core/commit/2d45df485e72471bd2d5b116a050a0ae2416acc1))

# [2.1.0-canary.2](https://github.com/module-federation/core/compare/node-2.1.0-canary.1...node-2.1.0-canary.2) (2023-11-07)

### Bug Fixes

- issues with integrated runtime chunk ([edc4d97](https://github.com/module-federation/core/commit/edc4d97393c8ad04adecc53062f40a80735defb7))
- issues with integrated runtime chunk ([d4fa90d](https://github.com/module-federation/core/commit/d4fa90de214e5b15957c208436878d82ce223a22))
- issues with integrated runtime chunk ([aa1b137](https://github.com/module-federation/core/commit/aa1b13791e353433d2a219addbef1443b853c2f0))

### Features

- **enhanced:** AsyncBoundary support ESM targets and remix_run framework outputs ([0100694](https://github.com/module-federation/core/commit/0100694a07044460dc44a73cfb4ecff619177457))

# [2.1.0-canary.1](https://github.com/module-federation/core/compare/node-2.0.1...node-2.1.0-canary.1) (2023-11-06)

### Bug Fixes

- add exported file ([19b1afb](https://github.com/module-federation/core/commit/19b1afbd58572897f36b16926f841e35d154c712))
- add missing serialize method on RemoteModule ([e7ac801](https://github.com/module-federation/core/commit/e7ac801151b08dbb5ca025bd8ac03683f792f92f))
- add override to remoteModule ([875038a](https://github.com/module-federation/core/commit/875038ad68dfed05822c1bc7c68ae91e57282f4f))
- Auto Public Path, detect multiple output targets ([65f17b1](https://github.com/module-federation/core/commit/65f17b189f37e0ad9e72bb0bf04463e9c5455929))
- bad impleentation during federation port ([cc2e53f](https://github.com/module-federation/core/commit/cc2e53f0351fb94c9068223ad6b8d990a913ab53))
- broken versioning issues in consumes ([e7fada2](https://github.com/module-federation/core/commit/e7fada211b1e58dc52eafeff4210a9ce62636f9d))
- change exports for module info runtime ([f40c538](https://github.com/module-federation/core/commit/f40c538221353a61938cadf624c9235ec8eb4cce))
- chunk flushing ([c9df545](https://github.com/module-federation/core/commit/c9df5451c84e6458b392884492bf669bf7383d5c))
- **deps:** update dependency axios to v1.5.1 ([ae9a06a](https://github.com/module-federation/core/commit/ae9a06a0cc35fad27a0b493a25370b92617c39fb))
- **deps:** update dependency core-js to v3.33.0 ([30894ca](https://github.com/module-federation/core/commit/30894cafbe5dea4350dc7c633548038d7ec5f8a8))
- **deps:** update dependency typedoc to v0.25.2 ([46c6524](https://github.com/module-federation/core/commit/46c65247e187cee9e15625402c1570ac351bb1fe))
- **deps:** update dependency undici to v5.25.2 ([da3e539](https://github.com/module-federation/core/commit/da3e539a41ed23ccb5086b1dd428fbee0f8d652c))
- **deps:** update dependency undici to v5.25.4 ([1d4f91e](https://github.com/module-federation/core/commit/1d4f91ec93da4326c8a42eef28f150d5d09738bb))
- **deps:** update dependency undici to v5.26.2 [security] ([410a8b8](https://github.com/module-federation/core/commit/410a8b8bd1558dfb5119ae10941d2b3816a0d0e0))
- **deps:** update dependency unplugin to v1.5.0 ([936b3f8](https://github.com/module-federation/core/commit/936b3f8d8061fd9d481d1788fb35b88588928d14))
- dont crash offline remotes ([f0d7671](https://github.com/module-federation/core/commit/f0d7671569ac34f64017a303739b54880f5220e6))
- **enhanced:** module info duplication ([49b4a57](https://github.com/module-federation/core/commit/49b4a5736714c1db4510d10cdd5fe0277123caa8))
- **enhanced:** syntax issue in proxy ([2e5848b](https://github.com/module-federation/core/commit/2e5848b4be3e3bba46508a427c1bc8f2d3043c8d))
- ensure chunk handler exists before calling it ([98ba838](https://github.com/module-federation/core/commit/98ba838f979bbef11f5d678c3bf27a4de534cf9d))
- ensure custom FS works with target: node or async node preset ([a08fcab](https://github.com/module-federation/core/commit/a08fcab7dde903966d34be9dab0b34c8896948ca))
- export parseRemotes ([12ed54c](https://github.com/module-federation/core/commit/12ed54c87ba539bc2a79cdee86058f0a2776653e))
- hot reloading system ([99f733b](https://github.com/module-federation/core/commit/99f733bbdbd727a99fbaaeab3f92f4b65fa568dd))
- import utils manually ([2767191](https://github.com/module-federation/core/commit/2767191467d9d685704b747d42b5f170da233847))
- improve backward compat **remote_scope** global ([ac0efa3](https://github.com/module-federation/core/commit/ac0efa37d975a130aa3badc657fa66d723865a5b))
- improve logic in runtime module info proxy ([8eea1a8](https://github.com/module-federation/core/commit/8eea1a84ae6a12f69dbb16d00f52ec902efbdda6))
- legacy scope duplication on recreation ([347e4c9](https://github.com/module-federation/core/commit/347e4c96e87ff4f28dce319fc6b2fe40f1cbabee))
- no external helpers ([6c47fd4](https://github.com/module-federation/core/commit/6c47fd4ce19f2292f6718d201005fba4a8552252))
- **node:** use ES6 imports and override method in FederationModuleInfoRuntimeModule (#bytedance) ([d420ad9](https://github.com/module-federation/core/commit/d420ad94b7515123254af45c61704abcc0971511))
- override semantic-release-plugin-decorators ([18675de](https://github.com/module-federation/core/commit/18675defef65570d2b3bb6a9caa3fd039badee29))
- package data ([992d298](https://github.com/module-federation/core/commit/992d2985c29d0bf86de6739f728fbf64749e7fd0))
- remote global share scope ([e05d32f](https://github.com/module-federation/core/commit/e05d32f489880d6b4e0fc21a3807e619a40bc5b3))
- remove ensure remote runtime module ([d06c082](https://github.com/module-federation/core/commit/d06c0823435063dcd277897ab551cd3a9c996d3d))
- remove logger in filesystem ([c370ed5](https://github.com/module-federation/core/commit/c370ed5fdc5fe3423703f29daa40a4227ac51cf2))
- remove logging on DFS ([40b8c28](https://github.com/module-federation/core/commit/40b8c28fac9c39fec8623415a36e487152c2ef34))
- remove logs from flush chunks ([b7d317c](https://github.com/module-federation/core/commit/b7d317c4b2b0eda2f3530315dbf471289fa6918b))
- search registry for both ident and unique name ([f22dc25](https://github.com/module-federation/core/commit/f22dc25e5a6374273b1bc51b0e101b57226c5906))
- simplify template ([b4e633b](https://github.com/module-federation/core/commit/b4e633b6624264456800bc7351c6d815430d42b5))
- stats plugin updates ([c1db325](https://github.com/module-federation/core/commit/c1db325d3311b2126964f4ad2ddbfa9d82a50674))
- switch to @goestav/nx-semantic-release ([63a3350](https://github.com/module-federation/core/commit/63a3350a6a1a12235e3c9f1e7c724d54f0476356))
- Ts import error ([6e7974c](https://github.com/module-federation/core/commit/6e7974c22874378122ab31eea27dddd0604505db))
- TS imports to webpack ([d506b49](https://github.com/module-federation/core/commit/d506b492b724ccfb7fdcf6234196ac421564c153))
- TS imports, missing module methods ([8eb422d](https://github.com/module-federation/core/commit/8eb422d30e149cb0d96835f036ec73ce1ccafe53))
- ts in template string ([579b341](https://github.com/module-federation/core/commit/579b341a5eb38ca6396da15f9667729ab84d2ff6))
- ts in template string ([37e790a](https://github.com/module-federation/core/commit/37e790a7b46ff6d8c8fd2c12cfd5629900db1b53))
- ts in template string ([0edbbea](https://github.com/module-federation/core/commit/0edbbeaa42503237b88132252e29a34a79bade51))
- ts in template string ([1d56efd](https://github.com/module-federation/core/commit/1d56efdf3d0bc78d19d187fe561fbbf453bada87))
- ts in template string ([9b8f652](https://github.com/module-federation/core/commit/9b8f652f96bf6f29d5fc238bb616e19187158a57))
- ts in template string ([113d703](https://github.com/module-federation/core/commit/113d7037de8238ed0bcf9418ac1bf3d082fbea66))
- typescript issues ([0a07481](https://github.com/module-federation/core/commit/0a07481552e1df6b35506165cbc649996004c318))

### Features

- add auto public path support for remote modules (node_auto_public_path) ([b12c984](https://github.com/module-federation/core/commit/b12c9841aa55027cb7b77e768ff9c0b456120d51))
- additional plugin exports ([0604461](https://github.com/module-federation/core/commit/0604461ea8806d4e064955f5edef571a9a45d8d0))
- AddRuntimeRequirementToPromiseExternal ([9bc5a20](https://github.com/module-federation/core/commit/9bc5a20b54228de7d1f2554eee10360a34e8d8a1))
- AsyncBoundaryPlugin ([00227ca](https://github.com/module-federation/core/commit/00227cabf3a1e7286148e84d5714e020391771f7))
- checkInvalidContext as tapable hook ([a3eb553](https://github.com/module-federation/core/commit/a3eb5537ff462ead2230615f578569ec46199f50))
- **ContainerEntryModule:** fix TypeScript issue, enhance needBuild method [#398](https://github.com/module-federation/core/issues/398)a60e ([c561e11](https://github.com/module-federation/core/commit/c561e111a54b253fd194c3b75041577dda50ad4b)), closes [#398a60](https://github.com/module-federation/core/issues/398a60)
- create and expose AutomaticPublicPathPlugin.ts ([9d0fcdd](https://github.com/module-federation/core/commit/9d0fcdd2e36fae971f2eec3269980baedf276b35))
- Dynamic Filesystem ([#1274](https://github.com/module-federation/core/issues/1274)) ([2bec98a](https://github.com/module-federation/core/commit/2bec98a2472b44898a7f14ec6868a2368cfb6d82))
- **enhanced:** Fork Module Federation ([8682990](https://github.com/module-federation/core/commit/8682990e7fec6309ce20572958916f747737af90))
- **enhanced:** new async boundary plugin design ([a4ac1ac](https://github.com/module-federation/core/commit/a4ac1acff974f74db6395c31134de14d9c344b6f))
- **enhanced:** Refactor ContainerEntryDependency and ContainerEntryModule for better code readability and maintainability ([e93e7d2](https://github.com/module-federation/core/commit/e93e7d2fafe2e22f7d2c613095ce1900d7531f29))
- **enhanced:** Rewrite Async Boundary based on bytedance version ([fa05dd6](https://github.com/module-federation/core/commit/fa05dd6bce2dd577b1e3fd84533459a04dbe195a))
- **enhanced:** Support Async Mode and option ([3c33b8e](https://github.com/module-federation/core/commit/3c33b8ea3b483de5dcc3e5da9fb40c9826fdb7f7))
- FederationModuleInfo Runtime Module ([50a1a0c](https://github.com/module-federation/core/commit/50a1a0c7a37bbe42ab6f2f5559b411567fee0fe9))
- FederationModuleInfo Runtime Module ([7b09ef6](https://github.com/module-federation/core/commit/7b09ef6c0f4ee68a1b5caa5f021632059c522b8f))
- fork module federation ([0ad7430](https://github.com/module-federation/core/commit/0ad7430f6170458a47144be392133b7b2fa1ade0))
- implement Bytedance Infra Node Plugin ([82e6801](https://github.com/module-federation/core/commit/82e680157bbad68fa93800a69149c4c28652cfed))
- implement Bytedance Infra Node Plugin ([97f283e](https://github.com/module-federation/core/commit/97f283e4746bf6f048ee27584adde5249c8e577c))
- improve options logic in node federation plugin ([b69b70d](https://github.com/module-federation/core/commit/b69b70d200c63e3557089e8a0669fc43330c988c))
- improved async init ([17b1419](https://github.com/module-federation/core/commit/17b1419ef31ec5661fa06b9f0c297e2771e2a86c))
- improved async init ([bb19b07](https://github.com/module-federation/core/commit/bb19b07b5be1bbc28bd6b049ea7aea6510ad17a2))
- improved async init ([ae3a450](https://github.com/module-federation/core/commit/ae3a4503ff9de86492b13029d6334b281ddd9493))
- improved async init ([019694e](https://github.com/module-federation/core/commit/019694e55fe1f6bebfdab0701bf9087bf0034b8f))
- native self forming node federation ([#1291](https://github.com/module-federation/core/issues/1291)) ([1dd5ed1](https://github.com/module-federation/core/commit/1dd5ed17c981e036336925e807203e94b58c36d6))
- new actions, remove gpt integration ([370229e](https://github.com/module-federation/core/commit/370229e02cc352fcfaeaa0f3cf1f9f2d4966d1bb))
- **node-remote:** Improve module federation runtime compatibility ([5eb2092](https://github.com/module-federation/core/commit/5eb209249c44d525c12eff5739bf23a93db08e4f))
- **node:** auto set public path and improve chunk loading strategy #node_auto_public_path ([65989da](https://github.com/module-federation/core/commit/65989dab95ee2acee7ec9a5ab321921a278cd078))
- **node:** enhance error handling and remote container registry in RemotePublicPathRuntimeModule (#bytedance) ([061285e](https://github.com/module-federation/core/commit/061285e0b6210baa1dd502dc94fd57fd9a8af822))
- **NodeFederationPlugin:** assign remoteContainerRegistry to importMetaName ([ca33d98](https://github.com/module-federation/core/commit/ca33d98df63fdb8dac402b1cc0ec8bf95f9f1971))
- **node:** remove unused import from DynamicFilesystemRuntimeModule ([f9787a9](https://github.com/module-federation/core/commit/f9787a9a67da936679db388e5c66e012e7452d8a))
- remove old loadScript hack ([fbe19bc](https://github.com/module-federation/core/commit/fbe19bc76694c14b6a95c577669c2e8656ede1ba))
- Static fallback to non auto public path ([3c58780](https://github.com/module-federation/core/commit/3c587809f1e936fba291eab3d7c790115be5102c))
- support lazy compilation ([29c234c](https://github.com/module-federation/core/commit/29c234c14315e000acefc60d635ee486205ca83e))
- support vmok conventions ([0501da8](https://github.com/module-federation/core/commit/0501da86eaaab6ea79a3397c2c683086cc591309))
- support vmok conventions ([d53b586](https://github.com/module-federation/core/commit/d53b5867719eb7fff32bee2edd3255023d598f44))
- Use enhanced Federation Plugin ([e021d66](https://github.com/module-federation/core/commit/e021d6667996962f154137d164bed13f53a6a135))
- **utilities:** update DelegateModulesPlugin and tests (#node_auto_public_path) ([df8bb79](https://github.com/module-federation/core/commit/df8bb791c3fedef299cb15960546ff5ad9c665ef))

# Changelog

This file was generated using [@jscutlery/semver](https://github.com/jscutlery/semver).

## [2.0.2-beta.6](https://github.com/module-federation/nextjs-mf/compare/node-2.0.2-beta.5...node-2.0.2-beta.6) (2023-10-07)

## [2.0.2-beta.5](https://github.com/module-federation/nextjs-mf/compare/node-2.0.2-beta.4...node-2.0.2-beta.5) (2023-10-04)

### Bug Fixes

- remove logs from flush chunks ([b7d317c](https://github.com/module-federation/nextjs-mf/commit/b7d317c4b2b0eda2f3530315dbf471289fa6918b))

## [2.0.2-beta.4](https://github.com/module-federation/nextjs-mf/compare/node-2.0.2-beta.3...node-2.0.2-beta.4) (2023-10-03)

## [2.0.2-beta.3](https://github.com/module-federation/nextjs-mf/compare/node-2.0.2-beta.2...node-2.0.2-beta.3) (2023-10-03)

### Bug Fixes

- add exported file ([19b1afb](https://github.com/module-federation/nextjs-mf/commit/19b1afbd58572897f36b16926f841e35d154c712))
- bad impleentation during federation port ([cc2e53f](https://github.com/module-federation/nextjs-mf/commit/cc2e53f0351fb94c9068223ad6b8d990a913ab53))
- chunk flushing ([c9df545](https://github.com/module-federation/nextjs-mf/commit/c9df5451c84e6458b392884492bf669bf7383d5c))
- dont crash offline remotes ([f0d7671](https://github.com/module-federation/nextjs-mf/commit/f0d7671569ac34f64017a303739b54880f5220e6))
- export parseRemotes ([12ed54c](https://github.com/module-federation/nextjs-mf/commit/12ed54c87ba539bc2a79cdee86058f0a2776653e))
- hot reloading system ([99f733b](https://github.com/module-federation/nextjs-mf/commit/99f733bbdbd727a99fbaaeab3f92f4b65fa568dd))
- remove logger in filesystem ([c370ed5](https://github.com/module-federation/nextjs-mf/commit/c370ed5fdc5fe3423703f29daa40a4227ac51cf2))
- remove logging on DFS ([40b8c28](https://github.com/module-federation/nextjs-mf/commit/40b8c28fac9c39fec8623415a36e487152c2ef34))
- search registry for both ident and unique name ([f22dc25](https://github.com/module-federation/nextjs-mf/commit/f22dc25e5a6374273b1bc51b0e101b57226c5906))
- simplify template ([b4e633b](https://github.com/module-federation/nextjs-mf/commit/b4e633b6624264456800bc7351c6d815430d42b5))
- stats plugin updates ([c1db325](https://github.com/module-federation/nextjs-mf/commit/c1db325d3311b2126964f4ad2ddbfa9d82a50674))
- ts in template string ([0edbbea](https://github.com/module-federation/nextjs-mf/commit/0edbbeaa42503237b88132252e29a34a79bade51))
- ts in template string ([9b8f652](https://github.com/module-federation/nextjs-mf/commit/9b8f652f96bf6f29d5fc238bb616e19187158a57))

### Features

- create and expose AutomaticPublicPathPlugin.ts ([9d0fcdd](https://github.com/module-federation/nextjs-mf/commit/9d0fcdd2e36fae971f2eec3269980baedf276b35))
- improve options logic in node federation plugin ([b69b70d](https://github.com/module-federation/nextjs-mf/commit/b69b70d200c63e3557089e8a0669fc43330c988c))
- improved async init ([bb19b07](https://github.com/module-federation/nextjs-mf/commit/bb19b07b5be1bbc28bd6b049ea7aea6510ad17a2))
- improved async init ([019694e](https://github.com/module-federation/nextjs-mf/commit/019694e55fe1f6bebfdab0701bf9087bf0034b8f))
- Static fallback to non auto public path ([3c58780](https://github.com/module-federation/nextjs-mf/commit/3c587809f1e936fba291eab3d7c790115be5102c))
- support vmok conventions ([0501da8](https://github.com/module-federation/nextjs-mf/commit/0501da86eaaab6ea79a3397c2c683086cc591309))
- support vmok conventions ([d53b586](https://github.com/module-federation/nextjs-mf/commit/d53b5867719eb7fff32bee2edd3255023d598f44))
- Use enhanced Federation Plugin ([e021d66](https://github.com/module-federation/nextjs-mf/commit/e021d6667996962f154137d164bed13f53a6a135))

## [2.0.2-beta.2](https://github.com/module-federation/nextjs-mf/compare/node-2.0.2-beta.1...node-2.0.2-beta.2) (2023-09-15)

### Bug Fixes

- Auto Public Path, detect multiple output targets ([65f17b1](https://github.com/module-federation/nextjs-mf/commit/65f17b189f37e0ad9e72bb0bf04463e9c5455929))
- ensure custom FS works with target: node or async node preset ([a08fcab](https://github.com/module-federation/nextjs-mf/commit/a08fcab7dde903966d34be9dab0b34c8896948ca))

## [2.0.2-beta.1](https://github.com/module-federation/nextjs-mf/compare/node-2.0.2-beta.0...node-2.0.2-beta.1) (2023-09-14)

## [2.0.2-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-2.0.1...node-2.0.2-beta.0) (2023-09-14)

### Bug Fixes

- import utils manually ([2767191](https://github.com/module-federation/nextjs-mf/commit/2767191467d9d685704b747d42b5f170da233847))
- **node:** use ES6 imports and override method in FederationModuleInfoRuntimeModule (#bytedance) ([d420ad9](https://github.com/module-federation/nextjs-mf/commit/d420ad94b7515123254af45c61704abcc0971511))
- remove ensure remote runtime module ([d06c082](https://github.com/module-federation/nextjs-mf/commit/d06c0823435063dcd277897ab551cd3a9c996d3d))

### Features

- add auto public path support for remote modules (node_auto_public_path) ([b12c984](https://github.com/module-federation/nextjs-mf/commit/b12c9841aa55027cb7b77e768ff9c0b456120d51))
- Dynamic Filesystem ([#1274](https://github.com/module-federation/nextjs-mf/issues/1274)) ([2bec98a](https://github.com/module-federation/nextjs-mf/commit/2bec98a2472b44898a7f14ec6868a2368cfb6d82))
- FederationModuleInfo Runtime Module ([50a1a0c](https://github.com/module-federation/nextjs-mf/commit/50a1a0c7a37bbe42ab6f2f5559b411567fee0fe9))
- FederationModuleInfo Runtime Module ([7b09ef6](https://github.com/module-federation/nextjs-mf/commit/7b09ef6c0f4ee68a1b5caa5f021632059c522b8f))
- implement Bytedance Infra Node Plugin ([82e6801](https://github.com/module-federation/nextjs-mf/commit/82e680157bbad68fa93800a69149c4c28652cfed))
- implement Bytedance Infra Node Plugin ([97f283e](https://github.com/module-federation/nextjs-mf/commit/97f283e4746bf6f048ee27584adde5249c8e577c))
- native self forming node federation ([#1291](https://github.com/module-federation/nextjs-mf/issues/1291)) ([1dd5ed1](https://github.com/module-federation/nextjs-mf/commit/1dd5ed17c981e036336925e807203e94b58c36d6))
- **node-remote:** Improve module federation runtime compatibility ([5eb2092](https://github.com/module-federation/nextjs-mf/commit/5eb209249c44d525c12eff5739bf23a93db08e4f))
- **node:** auto set public path and improve chunk loading strategy #node_auto_public_path ([65989da](https://github.com/module-federation/nextjs-mf/commit/65989dab95ee2acee7ec9a5ab321921a278cd078))
- **node:** enhance error handling and remote container registry in RemotePublicPathRuntimeModule (#bytedance) ([061285e](https://github.com/module-federation/nextjs-mf/commit/061285e0b6210baa1dd502dc94fd57fd9a8af822))
- **NodeFederationPlugin:** assign remoteContainerRegistry to importMetaName ([ca33d98](https://github.com/module-federation/nextjs-mf/commit/ca33d98df63fdb8dac402b1cc0ec8bf95f9f1971))
- **node:** remove unused import from DynamicFilesystemRuntimeModule ([f9787a9](https://github.com/module-federation/nextjs-mf/commit/f9787a9a67da936679db388e5c66e012e7452d8a))
- remove old loadScript hack ([fbe19bc](https://github.com/module-federation/nextjs-mf/commit/fbe19bc76694c14b6a95c577669c2e8656ede1ba))
- **utilities:** update DelegateModulesPlugin and tests (#node_auto_public_path) ([df8bb79](https://github.com/module-federation/nextjs-mf/commit/df8bb791c3fedef299cb15960546ff5ad9c665ef))

## [2.0.1](https://github.com/module-federation/nextjs-mf/compare/node-2.0.0...node-2.0.1) (2023-09-13)

### Dependency Updates

- `utils` updated to version `3.0.1`
- `utils` updated to version `3.0.1`

# [2.0.0](https://github.com/module-federation/nextjs-mf/compare/node-1.0.6...node-2.0.0) (2023-09-09)

### Dependency Updates

- `utils` updated to version `3.0.0`
- `utils` updated to version `3.0.0`

### Bug Fixes

- workaround to self ref module error in prod ([#1205](https://github.com/module-federation/nextjs-mf/issues/1205)) ([1d88beb](https://github.com/module-federation/nextjs-mf/commit/1d88beb0da629f036e132573fee9f05494b1f540))

### Features

- core package for module federation ([#1093](https://github.com/module-federation/nextjs-mf/issues/1093)) ([d460400](https://github.com/module-federation/nextjs-mf/commit/d46040053e9b627321b5fe8e05556c5bb727c238)), closes [#851](https://github.com/module-federation/nextjs-mf/issues/851) [#864](https://github.com/module-federation/nextjs-mf/issues/864) [#835](https://github.com/module-federation/nextjs-mf/issues/835) [#851](https://github.com/module-federation/nextjs-mf/issues/851) [#864](https://github.com/module-federation/nextjs-mf/issues/864) [#871](https://github.com/module-federation/nextjs-mf/issues/871) [#851](https://github.com/module-federation/nextjs-mf/issues/851) [#864](https://github.com/module-federation/nextjs-mf/issues/864) [#872](https://github.com/module-federation/nextjs-mf/issues/872) [#875](https://github.com/module-federation/nextjs-mf/issues/875) [#884](https://github.com/module-federation/nextjs-mf/issues/884) [#887](https://github.com/module-federation/nextjs-mf/issues/887) [#893](https://github.com/module-federation/nextjs-mf/issues/893) [#885](https://github.com/module-federation/nextjs-mf/issues/885) [#899](https://github.com/module-federation/nextjs-mf/issues/899) [#904](https://github.com/module-federation/nextjs-mf/issues/904) [#932](https://github.com/module-federation/nextjs-mf/issues/932) [#936](https://github.com/module-federation/nextjs-mf/issues/936) [#959](https://github.com/module-federation/nextjs-mf/issues/959) [#960](https://github.com/module-federation/nextjs-mf/issues/960) [#969](https://github.com/module-federation/nextjs-mf/issues/969) [#971](https://github.com/module-federation/nextjs-mf/issues/971) [#1234](https://github.com/module-federation/nextjs-mf/issues/1234) [#1235](https://github.com/module-federation/nextjs-mf/issues/1235)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5

## [1.0.7](https://github.com/module-federation/nextjs-mf/compare/node-1.0.6...node-1.0.7) (2023-08-14)

### Dependency Updates

- `utils` updated to version `2.0.6`
- `utils` updated to version `2.0.6`

## [1.0.6](https://github.com/module-federation/nextjs-mf/compare/node-1.0.5...node-1.0.6) (2023-08-11)

### Dependency Updates

- `utils` updated to version `2.0.5`
- `utils` updated to version `2.0.5`

## [1.0.5](https://github.com/module-federation/nextjs-mf/compare/node-1.0.4...node-1.0.5) (2023-07-19)

### Dependency Updates

- `utils` updated to version `2.0.4`
- `utils` updated to version `2.0.4`

### Bug Fixes

- Fix call undefined delegate ([#1149](https://github.com/module-federation/nextjs-mf/issues/1149)) ([87a5896](https://github.com/module-federation/nextjs-mf/commit/87a5896221a726578c3433071755fba3465824f4)), closes [#1151](https://github.com/module-federation/nextjs-mf/issues/1151)
- thrown error during chunk correlation of empty graph connection ([#1146](https://github.com/module-federation/nextjs-mf/issues/1146)) ([508d754](https://github.com/module-federation/nextjs-mf/commit/508d754baa746b9d6575cd5d8b1faa22d24396c0))

## [1.0.4](https://github.com/module-federation/nextjs-mf/compare/node-1.0.3...node-1.0.4) (2023-07-18)

### Dependency Updates

- `utils` updated to version `2.0.2`
- `utils` updated to version `2.0.2`

## [1.0.3](https://github.com/module-federation/nextjs-mf/compare/node-1.0.2...node-1.0.3) (2023-07-17)

### Dependency Updates

- `utils` updated to version `2.0.1`
- `utils` updated to version `2.0.1`

## [1.0.2](https://github.com/module-federation/nextjs-mf/compare/node-1.0.1...node-1.0.2) (2023-07-05)

### Bug Fixes

- do not assign remotes to the registry from within chunk loading runtime modules ([#1111](https://github.com/module-federation/nextjs-mf/issues/1111)) ([e255c15](https://github.com/module-federation/nextjs-mf/commit/e255c15a05c8b691b6bed3a3653bc3fc92cd21d8))

## [1.0.1](https://github.com/module-federation/nextjs-mf/compare/node-1.0.0...node-1.0.1) (2023-07-05)

### Bug Fixes

- better automatic server build detection ([#1106](https://github.com/module-federation/nextjs-mf/issues/1106)) ([6763cd6](https://github.com/module-federation/nextjs-mf/commit/6763cd60549d77add4745629bf6855e370d1375f))

# [1.0.0](https://github.com/module-federation/nextjs-mf/compare/node-0.16.2...node-1.0.0) (2023-07-01)

### Dependency Updates

- `utils` updated to version `2.0.0`
- `utils` updated to version `2.0.0`

### Features

- Next Federation 7 ([#726](https://github.com/module-federation/nextjs-mf/issues/726)) ([d50ca1e](https://github.com/module-federation/nextjs-mf/commit/d50ca1e4636c4e0a402190f6e9c3f69ed9ec8eac)), closes [#851](https://github.com/module-federation/nextjs-mf/issues/851) [#864](https://github.com/module-federation/nextjs-mf/issues/864) [#835](https://github.com/module-federation/nextjs-mf/issues/835) [#851](https://github.com/module-federation/nextjs-mf/issues/851) [#864](https://github.com/module-federation/nextjs-mf/issues/864) [#871](https://github.com/module-federation/nextjs-mf/issues/871) [#851](https://github.com/module-federation/nextjs-mf/issues/851) [#864](https://github.com/module-federation/nextjs-mf/issues/864) [#872](https://github.com/module-federation/nextjs-mf/issues/872) [#875](https://github.com/module-federation/nextjs-mf/issues/875) [#884](https://github.com/module-federation/nextjs-mf/issues/884) [#887](https://github.com/module-federation/nextjs-mf/issues/887) [#893](https://github.com/module-federation/nextjs-mf/issues/893) [#885](https://github.com/module-federation/nextjs-mf/issues/885) [#899](https://github.com/module-federation/nextjs-mf/issues/899) [#904](https://github.com/module-federation/nextjs-mf/issues/904) [#932](https://github.com/module-federation/nextjs-mf/issues/932) [#936](https://github.com/module-federation/nextjs-mf/issues/936) [#959](https://github.com/module-federation/nextjs-mf/issues/959) [#960](https://github.com/module-federation/nextjs-mf/issues/960) [#969](https://github.com/module-federation/nextjs-mf/issues/969) [#971](https://github.com/module-federation/nextjs-mf/issues/971) [#974](https://github.com/module-federation/nextjs-mf/issues/974) [#984](https://github.com/module-federation/nextjs-mf/issues/984) [#986](https://github.com/module-federation/nextjs-mf/issues/986) [#1015](https://github.com/module-federation/nextjs-mf/issues/1015) [#1086](https://github.com/module-federation/nextjs-mf/issues/1086) [#1084](https://github.com/module-federation/nextjs-mf/issues/1084)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5

## [0.16.3-rc.1](https://github.com/module-federation/nextjs-mf/compare/node-0.16.3-rc.0...node-0.16.3-rc.1) (2023-07-01)

### Features

- support edge workers ([4c43729](https://github.com/module-federation/nextjs-mf/commit/4c43729153a4130d84f92ea2e56f771f2e63abc8))
- support edge workers ([#1084](https://github.com/module-federation/nextjs-mf/issues/1084)) ([3f5df94](https://github.com/module-federation/nextjs-mf/commit/3f5df944ea787cf958fd4cf7fabed84432a50a10))

## [0.16.3-rc.0](https://github.com/module-federation/nextjs-mf/compare/node-0.16.2...node-0.16.3-rc.0) (2023-06-30)

## [0.15.2-rc8.1](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc8.0...node-0.15.2-rc8.1) (2023-06-28)

## [0.15.2-rc8.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc7.0...node-0.15.2-rc8.0) (2023-06-27)

### Bug Fixes

- disable flushing remotes to ssr for now ([2495582](https://github.com/module-federation/nextjs-mf/commit/249558248682896ccb05a9517d8540b97379b1bc))

## [0.15.2-rc7.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc6.0...node-0.15.2-rc7.0) (2023-06-27)

## [0.15.2-rc6.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc5.0...node-0.15.2-rc6.0) (2023-06-23)

## [0.15.2-rc5.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc4.0...node-0.15.2-rc5.0) (2023-06-23)

## [0.15.2-rc4.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc3.1...node-0.15.2-rc4.0) (2023-06-21)

### Bug Fixes

- Resolve condition names ([#974](https://github.com/module-federation/nextjs-mf/issues/974)) ([5e8b49c](https://github.com/module-federation/nextjs-mf/commit/5e8b49cf60f19dae6be4818a1c0ff783c7689393))
- Runtime module checking ([#969](https://github.com/module-federation/nextjs-mf/issues/969)) ([b5c7af1](https://github.com/module-federation/nextjs-mf/commit/b5c7af1697a63d9e19f901238a4c0382ea0c3f50))

## [0.15.2-rc3.1](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc3.0...node-0.15.2-rc3.1) (2023-06-09)

### Bug Fixes

- Path loader patches ([#960](https://github.com/module-federation/nextjs-mf/issues/960)) ([d362a77](https://github.com/module-federation/nextjs-mf/commit/d362a7752c4364cc499a27f2b6eeb5399543cb29))

## [0.15.2-rc3.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-beta.0...node-0.15.2-rc3.0) (2023-06-09)

## [0.15.2-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc1.0...node-0.15.2-beta.0) (2023-05-26)

### Bug Fixes

- Improve chunk correlation ([#936](https://github.com/module-federation/nextjs-mf/issues/936)) ([4dad1eb](https://github.com/module-federation/nextjs-mf/commit/4dad1eb370feacd6ecb4c1726c435d5c579f424d))

## [0.15.2-rc1.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.2-rc.0...node-0.15.2-rc1.0) (2023-05-25)

## [0.15.2-rc.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.1...node-0.15.2-rc.0) (2023-05-23)

### Bug Fixes

- chunk and module duplications ([#885](https://github.com/module-federation/nextjs-mf/issues/885)) ([199e6b9](https://github.com/module-federation/nextjs-mf/commit/199e6b9937f4a2ca6caedb3ae4767342de463cb6))
- client prod build issues ([#899](https://github.com/module-federation/nextjs-mf/issues/899)) ([470d7ad](https://github.com/module-federation/nextjs-mf/commit/470d7ad408ae8d64dbccc5a9528eaa2ed60fa2ca))
- externalization and missing runtime chunks ([#887](https://github.com/module-federation/nextjs-mf/issues/887)) ([c79cd62](https://github.com/module-federation/nextjs-mf/commit/c79cd6226d3134f1d6294cd8eba40c8c33af5cb5))
- missing chunk hashes on exposed modules ([#893](https://github.com/module-federation/nextjs-mf/issues/893)) ([cfa43f5](https://github.com/module-federation/nextjs-mf/commit/cfa43f506999d5ce3ab6afeea513d50d85f7886e))

## [0.14.7-rc.2](https://github.com/module-federation/nextjs-mf/compare/node-0.14.7-rc.1...node-0.14.7-rc.2) (2023-05-17)

## [0.14.7-rc.1](https://github.com/module-federation/nextjs-mf/compare/node-0.14.7-rc.0...node-0.14.7-rc.1) (2023-05-17)

### Bug Fixes

- **chunk-module-duplication:** prevent runtime reset and share scope loss ([14bfc38](https://github.com/module-federation/nextjs-mf/commit/14bfc38515a4da3be7321d4b6d876905d45ad20b))

## [0.14.7-rc.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.7-beta.3...node-0.14.7-rc.0) (2023-05-16)

## [0.14.7-beta.3](https://github.com/module-federation/nextjs-mf/compare/node-0.14.7-beta.2...node-0.14.7-beta.3) (2023-05-16)

## [0.14.7-beta.2](https://github.com/module-federation/nextjs-mf/compare/node-0.14.7-beta.1...node-0.14.7-beta.2) (2023-05-16)

## [0.14.7-beta.1](https://github.com/module-federation/nextjs-mf/compare/node-0.14.7-beta.0...node-0.14.7-beta.1) (2023-05-16)

## [0.14.7-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.6...node-0.14.7-beta.0) (2023-05-16)

## [0.14.6](https://github.com/module-federation/nextjs-mf/compare/node-0.14.5...node-0.14.6) (2023-05-16)

## [0.14.5](https://github.com/module-federation/nextjs-mf/compare/node-0.14.5-beta.0...node-0.14.5) (2023-05-15)

## [0.14.5-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.4...node-0.14.5-beta.0) (2023-05-15)

### Features

- Quantum Modules ([#872](https://github.com/module-federation/nextjs-mf/issues/872)) ([2991039](https://github.com/module-federation/nextjs-mf/commit/299103932b4e0aa6d8017be588ffa5272f519260))

## [0.14.4](https://github.com/module-federation/nextjs-mf/compare/node-0.14.4-beta.0...node-0.14.4) (2023-05-13)

## [0.14.4-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.3...node-0.14.4-beta.0) (2023-05-13)

### Bug Fixes

- remove container proxy code ([6123d98](https://github.com/module-federation/nextjs-mf/commit/6123d9846606d76be949492ca04474f5c8164bc7))

### Features

- [7] Async boundary runtime server ([#851](https://github.com/module-federation/nextjs-mf/issues/851)) ([7fa792a](https://github.com/module-federation/nextjs-mf/commit/7fa792a4b518cd007b5ac41db225e20521063e73)), closes [#864](https://github.com/module-federation/nextjs-mf/issues/864)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

## [0.14.3](https://github.com/module-federation/nextjs-mf/compare/node-0.14.3-beta.0...node-0.14.3) (2023-05-03)

## [0.14.3-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.2...node-0.14.3-beta.0) (2023-05-03)

## [0.14.2](https://github.com/module-federation/nextjs-mf/compare/node-0.14.2-beta.1...node-0.14.2) (2023-04-28)

## [0.14.2-beta.1](https://github.com/module-federation/nextjs-mf/compare/node-0.14.2-beta.0...node-0.14.2-beta.1) (2023-04-28)

## [0.14.2-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.1...node-0.14.2-beta.0) (2023-04-28)

### Bug Fixes

- use [fullhash] if no hash exists / in development mode. ([dfa7fb3](https://github.com/module-federation/nextjs-mf/commit/dfa7fb3a49b81b87dae43ec57ff2f86f5c2b7501))

## [0.14.1](https://github.com/module-federation/nextjs-mf/compare/node-0.14.1-beta.0...node-0.14.1) (2023-04-28)

## [0.14.1-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.0...node-0.14.1-beta.0) (2023-04-28)

### Features

- Improve module chunk connections ([#802](https://github.com/module-federation/nextjs-mf/issues/802)) ([ce0bd7b](https://github.com/module-federation/nextjs-mf/commit/ce0bd7b16e080f712e6db0bdcd3955a8167c274f)), closes [#803](https://github.com/module-federation/nextjs-mf/issues/803) [#808](https://github.com/module-federation/nextjs-mf/issues/808) [#811](https://github.com/module-federation/nextjs-mf/issues/811)

## [0.13.1](https://github.com/module-federation/nextjs-mf/compare/node-0.13.1-beta.0...node-0.13.1) (2023-04-19)

## [0.13.1-beta.0](https://github.com/module-federation/nextjs-mf/compare/node-0.13.0...node-0.13.1-beta.0) (2023-04-19)

### Bug Fixes

- use container proxy on script VM instead of host resolver point ([2929d0f](https://github.com/module-federation/nextjs-mf/commit/2929d0f64d4b8edf268af5ca83f807a02b121861))
- get delegates working ([#527](https://github.com/module-federation/nextjs-mf/issues/527)) ([7655568](https://github.com/module-federation/nextjs-mf/commit/7655568fcef8dbfda40573deb5d3d029c101074c))
- improved asset pipeline ([63928b2](https://github.com/module-federation/nextjs-mf/commit/63928b28150c2c4e3adb9e14fb7aa54f5cf1578d))
- peer dependencies metadata ([d3a2ed0](https://github.com/module-federation/nextjs-mf/commit/d3a2ed0e378b59afdeb632d1e2e0290f05cbca19))
- solve externalization ([49f52e5](https://github.com/module-federation/nextjs-mf/commit/49f52e53ddddc990d31e6aa510d67dc0552a9d9a))
- use EntryPlugin for injection of remotes ([e522c5a](https://github.com/module-federation/nextjs-mf/commit/e522c5ad2b7adcbd6c39f9c5fdb7a3e418277b7a))

### Features

- delegate module support ([5061d3d](https://github.com/module-federation/nextjs-mf/commit/5061d3d64d7d83dbb25b4ef2378d434545186cb1))
- chunk flushing in delegates ([5e2375f](https://github.com/module-federation/nextjs-mf/commit/5e2375f598437803105ac4bc2237f6b652554d00))
- delegate module support ([8dd154c](https://github.com/module-federation/nextjs-mf/commit/8dd154c261b34183b12250ce204904cd3e085658))
- delegate module support ([d242163](https://github.com/module-federation/nextjs-mf/commit/d24216324183bfec5c7ba672ba6da05679f67809))
- delegates part two ([1be2686](https://github.com/module-federation/nextjs-mf/commit/1be2686624798a7df9f447b48279294985b3f592))
- improve chunk correlation ([22d8afc](https://github.com/module-federation/nextjs-mf/commit/22d8afccff101044fcdeba390656950dbc6eafed))
- new chunk flushing system for exposed modules ([97a75d8](https://github.com/module-federation/nextjs-mf/commit/97a75d8702f2ddc5e12cff2ac4d24aca1df6f990))
- prepare for v7 ([7bc4b3b](https://github.com/module-federation/nextjs-mf/commit/7bc4b3bd44e0926a52d6a9cbe56f0c4d7bb700ae))

### BREAKING CHANGES

- safety breaking change note
  BREAKING_CHANGE: safety breaking change note

## [0.16.2](https://github.com/module-federation/nextjs-mf/compare/node-0.16.1...node-0.16.2) (2023-06-30)

### Dependency Updates

- `utils` updated to version `1.9.1`
- `utils` updated to version `1.9.1`

## [0.16.1](https://github.com/module-federation/nextjs-mf/compare/node-0.16.0...node-0.16.1) (2023-06-29)

# [0.16.0](https://github.com/module-federation/nextjs-mf/compare/node-0.15.1...node-0.16.0) (2023-06-29)

## [0.15.1](https://github.com/module-federation/nextjs-mf/compare/node-0.15.0...node-0.15.1) (2023-05-22)

### Bug Fixes

- Add ./src/ export to package.json ([#898](https://github.com/module-federation/nextjs-mf/issues/898)) ([acbdda6](https://github.com/module-federation/nextjs-mf/commit/acbdda6c5dd499828f9e65ed3b774b50048f9021))

# [0.15.0](https://github.com/module-federation/nextjs-mf/compare/node-0.14.0...node-0.15.0) (2023-05-22)

### Dependency Updates

- `utils` updated to version `1.8.0`
- `utils` updated to version `1.8.0`

### Features

- release to npm with next tag to not ruine latest one ([#763](https://github.com/module-federation/nextjs-mf/issues/763)) ([f2d199b](https://github.com/module-federation/nextjs-mf/commit/f2d199b3b3fbbd428514b1ce1f139efc82f7fff0))

# [0.14.0](https://github.com/module-federation/nextjs-mf/compare/node-0.13.0...node-0.14.0) (2023-04-19)

# [0.13.0](https://github.com/module-federation/nextjs-mf/compare/node-0.12.3...node-0.13.0) (2023-04-09)

### Dependency Updates

- `utils` updated to version `1.5.0`
- `utils` updated to version `1.5.0`

### Features

- Allow Container Utils to work Server Side ([#723](https://github.com/module-federation/nextjs-mf/issues/723)) ([232ba24](https://github.com/module-federation/nextjs-mf/commit/232ba24072f19bd32d1f745d4edf1518e548df50))

## [0.12.3](https://github.com/module-federation/nextjs-mf/compare/node-0.12.2...node-0.12.3) (2023-04-09)

### Dependency Updates

- `utils` updated to version `1.4.1`
- `utils` updated to version `1.4.1`

## [0.12.2](https://github.com/module-federation/nextjs-mf/compare/node-0.12.1...node-0.12.2) (2023-03-24)

### Bug Fixes

- Medusa hot reloading ([#685](https://github.com/module-federation/nextjs-mf/issues/685)) ([6f14306](https://github.com/module-federation/nextjs-mf/commit/6f143068252eefec7a717ea0b8fef51a709ba539))

## [0.12.1](https://github.com/module-federation/nextjs-mf/compare/node-0.12.0...node-0.12.1) (2023-03-24)

### Bug Fixes

- enable chunk hashing all the time ([#669](https://github.com/module-federation/nextjs-mf/issues/669)) ([7417bc2](https://github.com/module-federation/nextjs-mf/commit/7417bc2acead56aa066a6b14ddb57a2474ea72e0))

# [0.12.0](https://github.com/module-federation/nextjs-mf/compare/node-0.11.1...node-0.12.0) (2023-03-14)

### Dependency Updates

- `utils` updated to version `1.4.0`

### Features

- Medusa Support in NextFederationPlugin ([#609](https://github.com/module-federation/nextjs-mf/issues/609)) ([0bbba38](https://github.com/module-federation/nextjs-mf/commit/0bbba384c45b7d149b7a6be2dfbe9851b541b528)), closes [#606](https://github.com/module-federation/nextjs-mf/issues/606)

## [0.11.1](https://github.com/module-federation/nextjs-mf/compare/node-0.11.0...node-0.11.1) (2023-02-09)

### Bug Fixes

- backward compatability with older versions pre 6.1.x ([f27b57a](https://github.com/module-federation/nextjs-mf/commit/f27b57a36a61280124bab4a309edaa1c3fd04ced))

# [0.11.0](https://github.com/module-federation/nextjs-mf/compare/node-0.10.5...node-0.11.0) (2023-02-09)

### Dependency Updates

- `utils` updated to version `1.3.0`

### Features

- Delegate Modules ([#509](https://github.com/module-federation/nextjs-mf/issues/509)) ([1a085e7](https://github.com/module-federation/nextjs-mf/commit/1a085e7e03ca0afd5c64389b4b169f3db3382f6b))

## [0.10.5](https://github.com/module-federation/nextjs-mf/compare/node-0.10.4...node-0.10.5) (2023-02-09)

### Dependency Updates

- `utils` updated to version `1.2.1`

## [0.10.4](https://github.com/module-federation/nextjs-mf/compare/node-0.10.3...node-0.10.4) (2023-02-02)

## [0.10.5](https://github.com/module-federation/nextjs-mf/compare/node-0.10.4...node-0.10.5) (2023-02-02)

## [0.10.4](https://github.com/module-federation/nextjs-mf/compare/node-0.10.3...node-0.10.4) (2023-02-02)

## [0.10.4](https://github.com/module-federation/nextjs-mf/compare/node-0.10.3...node-0.10.4) (2023-02-02)

## [0.10.4](https://github.com/module-federation/nextjs-mf/compare/node-0.10.3...node-0.10.4) (2023-02-02)

## [0.10.4](https://github.com/module-federation/nextjs-mf/compare/node-0.10.3...node-0.10.4) (2023-02-02)

## [0.10.4](https://github.com/module-federation/nextjs-mf/compare/node-0.10.3...node-0.10.4) (2023-02-02)

## [0.10.3](https://github.com/module-federation/nextjs-mf/compare/node-0.10.2...node-0.10.3) (2023-01-31)

### Dependency Updates

- `utils` updated to version `1.2.0`

## [0.10.2](https://github.com/module-federation/nextjs-mf/compare/node-0.10.1...node-0.10.2) (2023-01-21)

### Dependency Updates

- `utils` updated to version `1.1.2`

## [0.10.1](https://github.com/module-federation/nextjs-mf/compare/node-0.10.0...node-0.10.1) (2023-01-11)

### Dependency Updates

- `utils` updated to version `1.1.1`

# [0.10.0](https://github.com/module-federation/nextjs-mf/compare/node-0.9.11...node-0.10.0) (2023-01-11)

### Bug Fixes

- [node] build error when no remotes are used ([#500](https://github.com/module-federation/nextjs-mf/issues/500)) ([189f3f9](https://github.com/module-federation/nextjs-mf/commit/189f3f95091684ac73a772d9bfd17a1e06ec1d65))

### Features

- [node] build error when no remotes are used ([dc73262](https://github.com/module-federation/nextjs-mf/commit/dc732621b1ede2bd761abaa766c6384ba041b502))

## [0.9.11](https://github.com/module-federation/nextjs-mf/compare/node-0.9.10...node-0.9.11) (2022-12-30)

### Dependency Updates

- `utils` updated to version `1.1.0`

## [0.9.10](https://github.com/module-federation/nextjs-mf/compare/node-0.9.9...node-0.9.10) (2022-12-29)

### Dependency Updates

- `utils` updated to version `1.0.4`

## [0.9.9](https://github.com/module-federation/nextjs-mf/compare/node-0.9.8...node-0.9.9) (2022-12-27)

### Dependency Updates

- `utils` updated to version `1.0.3`

## [0.9.8](https://github.com/module-federation/nextjs-mf/compare/node-0.9.7...node-0.9.8) (2022-12-27)

### Dependency Updates

- `utils` updated to version `1.0.2`

## [0.9.7](https://github.com/module-federation/nextjs-mf/compare/node-0.9.6...node-0.9.7) (2022-12-18)

### Bug Fixes

- **node:** verbose false should not log ([#400](https://github.com/module-federation/nextjs-mf/issues/400)) ([55e8962](https://github.com/module-federation/nextjs-mf/commit/55e89624a557135aaf87a373136da71d00750534))

## [0.9.6](https://github.com/module-federation/nextjs-mf/compare/node-0.9.5...node-0.9.6) (2022-11-22)

### Bug Fixes

- normalize options private variable on plugin constructors ([#390](https://github.com/module-federation/nextjs-mf/issues/390)) ([5654acd](https://github.com/module-federation/nextjs-mf/commit/5654acdf8e79f0b10f34bb58c6eb09c1b83675cb))

## [0.9.5](https://github.com/module-federation/nextjs-mf/compare/node-0.9.4...node-0.9.5) (2022-11-22)

### Bug Fixes

- increase chunk corrolation plugin scope ([#386](https://github.com/module-federation/nextjs-mf/issues/386)) ([ba567c3](https://github.com/module-federation/nextjs-mf/commit/ba567c37ec9d1b1aa9f457f8e9b4152ed5747e81))
- try catch on chunk flushing ([#388](https://github.com/module-federation/nextjs-mf/issues/388)) ([71cc898](https://github.com/module-federation/nextjs-mf/commit/71cc8984a2e6e0b26957d782dcb517d0c7fdc566))
- Improve logic ([#387](https://github.com/module-federation/nextjs-mf/issues/387)) ([0eb7f1b](https://github.com/module-federation/nextjs-mf/commit/0eb7f1bb77ef0a72ad26adeea1b508fbae60656f))

## [0.9.4](https://github.com/module-federation/nextjs-mf/compare/node-0.9.3...node-0.9.4) (2022-11-20)

## [0.9.3](https://github.com/module-federation/nextjs-mf/compare/node-0.9.2...node-0.9.3) (2022-11-20)

### Bug Fixes

- verbose types ([8f21b2a](https://github.com/module-federation/nextjs-mf/commit/8f21b2a4724c64da551fa11e2aad99dcbab75b28))

## [0.9.2](https://github.com/module-federation/nextjs-mf/compare/node-0.9.1...node-0.9.2) (2022-11-20)

## [0.9.1](https://github.com/module-federation/nextjs-mf/compare/node-0.9.0...node-0.9.1) (2022-11-20)

# [0.9.0](https://github.com/module-federation/nextjs-mf/compare/node-0.8.4...node-0.9.0) (2022-11-20)

### Dependency Updates

- `utils` updated to version `1.0.1`

### Bug Fixes

- stringify error ([a7c20f9](https://github.com/module-federation/nextjs-mf/commit/a7c20f9d989c1f27a0b72b9157fc3243020fd252))

### Features

- **node:** add flag to control logging ([eebab83](https://github.com/module-federation/nextjs-mf/commit/eebab83762a08d82393f04ed03c0af026356653a))
- support ssr remote entry images ([9ab2afa](https://github.com/module-federation/nextjs-mf/commit/9ab2afaef5115ae6677641cb9d021273dafebf86))

## [0.9.1](https://github.com/module-federation/nextjs-mf/compare/node-0.9.0...node-0.9.1) (2022-11-20)

### Dependency Updates

- `utils` updated to version `1.0.1`

### Bug Fixes

- stringify error ([a7c20f9](https://github.com/module-federation/nextjs-mf/commit/a7c20f9d989c1f27a0b72b9157fc3243020fd252))

# [0.9.0](https://github.com/module-federation/nextjs-mf/compare/node-0.8.4...node-0.9.0) (2022-11-20)

### Dependency Updates

- `utils` updated to version `1.0.0`

### Features

- **node:** add flag to control logging ([eebab83](https://github.com/module-federation/nextjs-mf/commit/eebab83762a08d82393f04ed03c0af026356653a))
- support ssr remote entry images ([9ab2afa](https://github.com/module-federation/nextjs-mf/commit/9ab2afaef5115ae6677641cb9d021273dafebf86))

## [0.8.4](https://github.com/module-federation/nextjs-mf/compare/node-0.8.3...node-0.8.4) (2022-11-02)

### Bug Fixes

- hot-reload not working when node-fetch is imported from require() ([#352](https://github.com/module-federation/nextjs-mf/issues/352)) ([74c35e6](https://github.com/module-federation/nextjs-mf/commit/74c35e6cf41fe69af6c17c44885663d46e9a1fbf))

## [0.8.3](https://github.com/module-federation/nextjs-mf/compare/node-0.8.2...node-0.8.3) (2022-10-31)

### Dependency Updates

- `utils` updated to version `0.5.0`

## [0.8.2](https://github.com/module-federation/nextjs-mf/compare/node-0.8.1...node-0.8.2) (2022-10-26)

### Bug Fixes

- Fix peer deps ([#342](https://github.com/module-federation/nextjs-mf/issues/342)) ([aa4ad00](https://github.com/module-federation/nextjs-mf/commit/aa4ad00615f4121bca4c2b2011bb6f0acc811919))

## [0.8.1](https://github.com/module-federation/nextjs-mf/compare/node-0.8.0...node-0.8.1) (2022-10-26)

### Dependency Updates

- `utils` updated to version `0.4.1`

# [0.8.0](https://github.com/module-federation/nextjs-mf/compare/node-0.7.0...node-0.8.0) (2022-10-26)

### Dependency Updates

- `utils` updated to version `0.4.0`

### Features

- Automatic Async boundary loader ([#330](https://github.com/module-federation/nextjs-mf/issues/330)) ([7e3c08c](https://github.com/module-federation/nextjs-mf/commit/7e3c08cf7835c0407bdce7ed6865b864153074a4))

# [0.7.0](https://github.com/module-federation/nextjs-mf/compare/node-0.6.7...node-0.7.0) (2022-10-19)

### Features

- consolidate promise factories in server ([#297](https://github.com/module-federation/nextjs-mf/issues/297)) ([55387ee](https://github.com/module-federation/nextjs-mf/commit/55387eeb952fb3164900d73ddcb0007f644c766f))

## [0.6.7](https://github.com/module-federation/nextjs-mf/compare/node-0.6.6...node-0.6.7) (2022-10-18)

### Bug Fixes

- reduce stats serialization ([#322](https://github.com/module-federation/nextjs-mf/issues/322)) ([c7ab66d](https://github.com/module-federation/nextjs-mf/commit/c7ab66dce01ac4509f16b0e8f20b43134376f841))

## [0.6.6](https://github.com/module-federation/nextjs-mf/compare/node-0.6.5...node-0.6.6) (2022-10-17)

### Bug Fixes

- add missing reject to promise new promise ([#319](https://github.com/module-federation/nextjs-mf/issues/319)) ([550a71a](https://github.com/module-federation/nextjs-mf/commit/550a71a2043f97fb5aae0e9fed5a63023db17b11))

## [0.6.5](https://github.com/module-federation/nextjs-mf/compare/node-0.6.4...node-0.6.5) (2022-10-17)

### Dependency Updates

- `utils` updated to version `0.3.4`

## [0.6.4](https://github.com/module-federation/nextjs-mf/compare/node-0.6.3...node-0.6.4) (2022-10-13)

### Dependency Updates

- `utils` updated to version `0.3.3`

## [0.6.3](https://github.com/module-federation/nextjs-mf/compare/node-0.6.2...node-0.6.3) (2022-10-12)

### Dependency Updates

- `utils` updated to version `0.3.2`

## [0.6.3](https://github.com/module-federation/nextjs-mf/compare/node-0.6.2...node-0.6.3) (2022-10-12)

### Dependency Updates

- `utils` updated to version `0.3.2`

## [0.6.2](https://github.com/module-federation/nextjs-mf/compare/node-0.6.1...node-0.6.2) (2022-10-11)

### Dependency Updates

- `utils` updated to version `0.3.1`

## [0.6.1](https://github.com/module-federation/nextjs-mf/compare/node-0.6.0...node-0.6.1) (2022-10-10)

### Bug Fixes

- support dynamic import of esm modules ([#296](https://github.com/module-federation/nextjs-mf/issues/296)) ([cf28356](https://github.com/module-federation/nextjs-mf/commit/cf28356728354e1f63c0d588035dd115398f8641))

# [0.6.0](https://github.com/module-federation/nextjs-mf/compare/node-0.5.7...node-0.6.0) (2022-10-07)

### Features

- implement **webpack_require**.l functionality in server builds ([99d1231](https://github.com/module-federation/nextjs-mf/commit/99d12314f68ac526000fa5410a14072a11b260a4))

# [0.6.0](https://github.com/module-federation/nextjs-mf/compare/node-0.5.7...node-0.6.0) (2022-10-07)

### Features

- implement **webpack_require**.l functionality in server builds ([99d1231](https://github.com/module-federation/nextjs-mf/commit/99d12314f68ac526000fa5410a14072a11b260a4))

## [0.5.7](https://github.com/module-federation/nextjs-mf/compare/node-0.5.6...node-0.5.7) (2022-10-06)

### Bug Fixes

- fix node plugin fs augments when outside next child compiler ([#284](https://github.com/module-federation/nextjs-mf/issues/284)) ([dfa99c8](https://github.com/module-federation/nextjs-mf/commit/dfa99c86fdd8d73091764532d52be5f81b89a508))

## [0.5.6](https://github.com/module-federation/nextjs-mf/compare/node-0.5.5...node-0.5.6) (2022-10-06)

## [0.5.5](https://github.com/module-federation/nextjs-mf/compare/node-0.5.4...node-0.5.5) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.4](https://github.com/module-federation/nextjs-mf/compare/node-0.5.3...node-0.5.4) (2022-10-06)

## [0.5.3](https://github.com/module-federation/nextjs-mf/compare/node-0.5.2...node-0.5.3) (2022-10-06)

## [0.5.2](https://github.com/module-federation/nextjs-mf/compare/node-0.5.1...node-0.5.2) (2022-10-06)

## [0.5.1](https://github.com/module-federation/nextjs-mf/compare/node-0.5.0...node-0.5.1) (2022-10-06)

# [0.5.0](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.5.0) (2022-10-06)

### Bug Fixes

- improve handling of offline remotes ([#263](https://github.com/module-federation/nextjs-mf/issues/263)) ([e0eb437](https://github.com/module-federation/nextjs-mf/commit/e0eb437bbc0259a8f263ededa505a397fa59b97b))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

# [0.5.0](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.5.0) (2022-10-06)

### Bug Fixes

- improve handling of offline remotes ([#263](https://github.com/module-federation/nextjs-mf/issues/263)) ([e0eb437](https://github.com/module-federation/nextjs-mf/commit/e0eb437bbc0259a8f263ededa505a397fa59b97b))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-06)

### Bug Fixes

- improve handling of offline remotes ([#263](https://github.com/module-federation/nextjs-mf/issues/263)) ([e0eb437](https://github.com/module-federation/nextjs-mf/commit/e0eb437bbc0259a8f263ededa505a397fa59b97b))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

# [0.5.0](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.5.0) (2022-10-05)

### Bug Fixes

- improve handling of offline remotes ([3ae596e](https://github.com/module-federation/nextjs-mf/commit/3ae596ee82d2ccf0d828d7928cbdc4fbec509d55))
- improve handling of offline remotes ([#263](https://github.com/module-federation/nextjs-mf/issues/263)) ([e0eb437](https://github.com/module-federation/nextjs-mf/commit/e0eb437bbc0259a8f263ededa505a397fa59b97b))
- patch share scope on client server ([272c110](https://github.com/module-federation/nextjs-mf/commit/272c110a9cd3a194d2fdeaf1d620b14b29330b30))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-04)

### Bug Fixes

- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-04)

### Bug Fixes

- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.2](https://github.com/module-federation/nextjs-mf/compare/node-0.4.1...node-0.4.2) (2022-10-04)

### Bug Fixes

- removing loggers from flush chunks ([cde40ab](https://github.com/module-federation/nextjs-mf/commit/cde40ab3cccc8635cfca5fa37f07388b698e6de6))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-04)

### Bug Fixes

- improve hot reloading, fix hung promises ([30918fe](https://github.com/module-federation/nextjs-mf/commit/30918fe61a6850b20271f8b72f786fd8a610de2a))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-04)

### Bug Fixes

- improve hot reloading, fix hung promises ([30918fe](https://github.com/module-federation/nextjs-mf/commit/30918fe61a6850b20271f8b72f786fd8a610de2a))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-04)

### Bug Fixes

- improve hot reloading, fix hung promises ([30918fe](https://github.com/module-federation/nextjs-mf/commit/30918fe61a6850b20271f8b72f786fd8a610de2a))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

## [0.4.1](https://github.com/module-federation/nextjs-mf/compare/node-0.4.0...node-0.4.1) (2022-10-04)

### Bug Fixes

- **fix hot reload:** prod reload fails due to old chunk flushing ([d552afa](https://github.com/module-federation/nextjs-mf/commit/d552afa4c254da1e3c43b9e8c70e945880eee897))
- **update versions:** bumping versions ([f72209a](https://github.com/module-federation/nextjs-mf/commit/f72209ae070fb50c9d317e764caf872facd4b887))

# 0.1.0 (2022-10-04)

### Bug Fixes

- **node:** add node-fetch fallback in node hot-reload util ([4817463](https://github.com/module-federation/nextjs-mf/commit/4817463452221ca4835726a6a52f3292175a53b6))
- **node:** fix path to webpack hmr runtime ([#231](https://github.com/module-federation/nextjs-mf/issues/231)) ([78e5f3c](https://github.com/module-federation/nextjs-mf/commit/78e5f3cefc1d67a6ec5d66b72b8b35408e19cfc2))

### Features

- **chunk flushing:** enable Chunk Flushing for SSR, includes both plugin utils and React utils ([4e99290](https://github.com/module-federation/nextjs-mf/commit/4e99290d365cb46873eda052fb006172e99e4b24)), closes [#133](https://github.com/module-federation/nextjs-mf/issues/133)
- Move Repo to NX ([#154](https://github.com/module-federation/nextjs-mf/issues/154)) ([d2a4dfa](https://github.com/module-federation/nextjs-mf/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/nextjs-mf/issues/199) [#205](https://github.com/module-federation/nextjs-mf/issues/205) [#144](https://github.com/module-federation/nextjs-mf/issues/144) [#212](https://github.com/module-federation/nextjs-mf/issues/212)

# 0.1.0 (2022-10-04)

### Bug Fixes

- **node:** add node-fetch fallback in node hot-reload util ([4817463](https://github.com/module-federation/nextjs-mf/commit/4817463452221ca4835726a6a52f3292175a53b6))
- **node:** fix path to webpack hmr runtime ([#231](https://github.com/module-federation/nextjs-mf/issues/231)) ([78e5f3c](https://github.com/module-federation/nextjs-mf/commit/78e5f3cefc1d67a6ec5d66b72b8b35408e19cfc2))

### Features

- **chunk flushing:** enable Chunk Flushing for SSR, includes both plugin utils and React utils ([4e99290](https://github.com/module-federation/nextjs-mf/commit/4e99290d365cb46873eda052fb006172e99e4b24)), closes [#133](https://github.com/module-federation/nextjs-mf/issues/133)
- Move Repo to NX ([#154](https://github.com/module-federation/nextjs-mf/issues/154)) ([d2a4dfa](https://github.com/module-federation/nextjs-mf/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/nextjs-mf/issues/199) [#205](https://github.com/module-federation/nextjs-mf/issues/205) [#144](https://github.com/module-federation/nextjs-mf/issues/144) [#212](https://github.com/module-federation/nextjs-mf/issues/212)

# [0.3.0](https://github.com/module-federation/nextjs-mf/compare/node-0.2.0...node-0.3.0) (2022-09-29)

# [0.2.0](https://github.com/module-federation/nextjs-mf/compare/node-0.1.0...node-0.2.0) (2022-09-29)

# 0.1.0 (2022-09-29)

### Bug Fixes

- **node:** fix path to webpack hmr runtime ([#231](https://github.com/module-federation/nextjs-mf/issues/231)) ([78e5f3c](https://github.com/module-federation/nextjs-mf/commit/78e5f3cefc1d67a6ec5d66b72b8b35408e19cfc2))

### Features

- Move Repo to NX ([#154](https://github.com/module-federation/nextjs-mf/issues/154)) ([d2a4dfa](https://github.com/module-federation/nextjs-mf/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/nextjs-mf/issues/199) [#205](https://github.com/module-federation/nextjs-mf/issues/205) [#144](https://github.com/module-federation/nextjs-mf/issues/144) [#212](https://github.com/module-federation/nextjs-mf/issues/212)
