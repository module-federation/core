# @module-federation/esbuild

## 0.0.121

### Patch Changes

- Updated dependencies [3365035]
  - @module-federation/webpack-bundler-runtime@2.9.7
  - @module-federation/runtime@2.9.7
  - @module-federation/sdk@2.9.7

## 0.0.120

### Patch Changes

- @module-federation/runtime@2.9.6
- @module-federation/webpack-bundler-runtime@2.9.6
- @module-federation/sdk@2.9.6

## 0.0.119

### Patch Changes

- Updated dependencies [d6cd24b]
- Updated dependencies [394619a]
- Updated dependencies [394619a]
- Updated dependencies [5c54699]
- Updated dependencies [394619a]
  - @module-federation/webpack-bundler-runtime@2.9.5
  - @module-federation/sdk@2.9.5
  - @module-federation/runtime@2.9.5

## 0.0.118

### Patch Changes

- Updated dependencies [28187fb]
  - @module-federation/sdk@2.9.4
  - @module-federation/runtime@2.9.4
  - @module-federation/webpack-bundler-runtime@2.9.4

## 0.0.117

### Patch Changes

- Updated dependencies [9135b23]
  - @module-federation/runtime@2.9.3
  - @module-federation/webpack-bundler-runtime@2.9.3
  - @module-federation/sdk@2.9.3

## 0.0.116

### Patch Changes

- 1b4ff2e: Resolve the remote entry, the `mf-manifest.json` output path, and the manifest's shared package versions from esbuild's `absWorkingDir` instead of `process.cwd()`.
  - @module-federation/runtime@2.9.2
  - @module-federation/webpack-bundler-runtime@2.9.2
  - @module-federation/sdk@2.9.2

## 0.0.115

### Patch Changes

- @module-federation/runtime@2.9.1
- @module-federation/webpack-bundler-runtime@2.9.1
- @module-federation/sdk@2.9.1

## 0.0.114

### Patch Changes

- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
  - @module-federation/runtime@2.9.0
  - @module-federation/webpack-bundler-runtime@2.9.0
  - @module-federation/sdk@2.9.0

## 0.0.113

### Patch Changes

- @module-federation/runtime@2.8.2
- @module-federation/webpack-bundler-runtime@2.8.2
- @module-federation/sdk@2.8.2

## 0.0.112

### Patch Changes

- Updated dependencies [d901e2c]
  - @module-federation/sdk@2.8.1
  - @module-federation/runtime@2.8.1
  - @module-federation/webpack-bundler-runtime@2.8.1

## 0.0.111

### Patch Changes

- Updated dependencies [ea490ae]
  - @module-federation/sdk@2.8.0
  - @module-federation/webpack-bundler-runtime@2.8.0
  - @module-federation/runtime@2.8.0

## 0.0.110

### Patch Changes

- 61fe85d: chore(deps): upgrade `@rslib/core` to 0.23.2, `@rsbuild/core` to 2.1.4, and `@rsbuild/plugin-react`/`plugin-vue`/`plugin-sass` to their 2.x latest across dev dependencies. `create-module-federation` templates are updated so newly scaffolded projects pick up the same versions. `@module-federation/modern-js-v3` is realigned to `@modern-js/* 3.5.0` (which uses `@rsbuild/core 2.1.0`) to resolve a `Rspack` type mismatch between the upgraded `@module-federation/rsbuild-plugin` and modern-js's own rsbuild embedding. Peer dependency ranges are untouched.
- Updated dependencies [dcc640b]
- Updated dependencies [9958086]
  - @module-federation/sdk@2.7.0
  - @module-federation/runtime@2.7.0
  - @module-federation/webpack-bundler-runtime@2.7.0

## 0.0.109

### Patch Changes

- @module-federation/runtime@2.6.0
- @module-federation/webpack-bundler-runtime@2.6.0
- @module-federation/sdk@2.6.0

## 0.0.108

### Patch Changes

- Updated dependencies [b9b3b8c]
  - @module-federation/sdk@2.5.1
  - @module-federation/runtime@2.5.1
  - @module-federation/webpack-bundler-runtime@2.5.1

## 0.0.107

### Patch Changes

- Updated dependencies [5d4095d]
- Updated dependencies [d433ec9]
- Updated dependencies [0716c11]
- Updated dependencies [41281f4]
  - @module-federation/sdk@2.5.0
  - @module-federation/runtime@2.5.0
  - @module-federation/webpack-bundler-runtime@2.5.0

## 0.0.106

### Patch Changes

- Updated dependencies [5eba770]
- Updated dependencies [3a3414c]
- Updated dependencies [13b1e84]
  - @module-federation/sdk@2.4.0
  - @module-federation/runtime@2.4.0
  - @module-federation/webpack-bundler-runtime@2.4.0

## 0.0.105

### Patch Changes

- @module-federation/runtime@2.3.3
- @module-federation/webpack-bundler-runtime@2.3.3
- @module-federation/sdk@2.3.3

## 0.0.104

### Patch Changes

- 1c02710: chore: lock deps
  - @module-federation/runtime@2.3.2
  - @module-federation/webpack-bundler-runtime@2.3.2
  - @module-federation/sdk@2.3.2

## 0.0.103

### Patch Changes

- @module-federation/runtime@2.3.1
- @module-federation/webpack-bundler-runtime@2.3.1
- @module-federation/sdk@2.3.1

## 0.0.102

### Patch Changes

- Updated dependencies [eb26065]
- Updated dependencies [f1d79b2]
- Updated dependencies [8f2ec9b]
  - @module-federation/sdk@2.3.0
  - @module-federation/webpack-bundler-runtime@2.3.0
  - @module-federation/runtime@2.3.0

## 0.0.101

### Patch Changes

- @module-federation/runtime@2.2.3
- @module-federation/webpack-bundler-runtime@2.2.3
- @module-federation/sdk@2.2.3

## 0.0.100

### Patch Changes

- Updated dependencies [f81bbea]
  - @module-federation/webpack-bundler-runtime@2.2.2
  - @module-federation/runtime@2.2.2
  - @module-federation/sdk@2.2.2

## 0.0.99

### Patch Changes

- @module-federation/runtime@2.2.1
- @module-federation/webpack-bundler-runtime@2.2.1
- @module-federation/sdk@2.2.1

## 0.0.98

### Patch Changes

- a944c2d: fix: fix import map registration for ESM remote modules

  The import map registration was failing because the runtimePlugin was looking for moduleMap in the host scope instead of fetching it from the remote module exports. This fix adds explicit synchronous import map registration in the host initialization code that runs after initializeSharing but before any code that imports from remotes.

- Updated dependencies [c856ec1]
- Updated dependencies [12240bb]
- Updated dependencies [e5dd6ef]
  - @module-federation/sdk@2.2.0

## 0.0.97

### Patch Changes

- Updated dependencies [918294f]
  - @module-federation/sdk@2.1.0

## 0.0.96

### Patch Changes

- @module-federation/sdk@2.0.1

## 0.0.95

### Patch Changes

- @module-federation/sdk@2.0.0

## 0.0.94

### Patch Changes

- @module-federation/sdk@0.24.1

## 0.0.93

### Patch Changes

- @module-federation/sdk@0.24.0

## 0.0.92

### Patch Changes

- @module-federation/sdk@0.23.0

## 0.0.91

### Patch Changes

- @module-federation/sdk@0.22.1

## 0.0.90

### Patch Changes

- @module-federation/sdk@0.22.0

## 0.0.89

### Patch Changes

- @module-federation/sdk@0.21.6

## 0.0.88

### Patch Changes

- Updated dependencies [94d8868]
  - @module-federation/sdk@0.21.5

## 0.0.87

### Patch Changes

- Updated dependencies [a50e068]
  - @module-federation/sdk@0.21.4

## 0.0.86

### Patch Changes

- @module-federation/sdk@0.21.3

## 0.0.85

### Patch Changes

- @module-federation/sdk@0.21.2

## 0.0.84

### Patch Changes

- @module-federation/sdk@0.21.1

## 0.0.83

### Patch Changes

- Updated dependencies [d1e90a4]
  - @module-federation/sdk@0.21.0

## 0.0.82

### Patch Changes

- c9a015b: build(esbuild): migrate from rollup to rslib
- Updated dependencies [37346d4]
- Updated dependencies [639a83b]
  - @module-federation/sdk@0.20.0

## 0.0.81

### Patch Changes

- Updated dependencies
  - @module-federation/sdk@0.19.1

## 0.0.80

### Patch Changes

- @module-federation/sdk@0.19.0

## 0.0.79

### Patch Changes

- 8061f8c: add sourcemaps to fix builds
- Updated dependencies [8061f8c]
  - @module-federation/sdk@0.18.4

## 0.0.78

### Patch Changes

- @module-federation/sdk@0.18.3

## 0.0.77

### Patch Changes

- @module-federation/sdk@0.18.2

## 0.0.76

### Patch Changes

- Updated dependencies [0bf3a3a]
  - @module-federation/sdk@0.18.1

## 0.0.75

### Patch Changes

- Updated dependencies [f6381e6]
  - @module-federation/sdk@0.18.0

## 0.0.74

### Patch Changes

- 2428be0: Enable modern TypeScript plugin for rollup packages

  Add `useLegacyTypescriptPlugin: false` to all rollup-based packages to use the official `@rollup/plugin-typescript` instead of the deprecated `rollup-plugin-typescript2`. This resolves TypeScript compilation errors during build and modernizes the build toolchain.

- Updated dependencies [a7cf276]
  - @module-federation/sdk@0.17.1

## 0.0.73

### Patch Changes

- @module-federation/sdk@0.17.0

## 0.0.72

### Patch Changes

- Updated dependencies [1485fcf]
  - @module-federation/sdk@0.16.0

## 0.0.71

### Patch Changes

- @module-federation/sdk@0.15.0

## 0.0.70

### Patch Changes

- @module-federation/sdk@0.14.3

## 0.0.69

### Patch Changes

- @module-federation/sdk@0.14.2

## 0.0.68

### Patch Changes

- @module-federation/sdk@0.14.1

## 0.0.67

### Patch Changes

- Updated dependencies [82b8cac]
  - @module-federation/sdk@0.14.0

## 0.0.66

### Patch Changes

- @module-federation/sdk@0.13.1

## 0.0.65

### Patch Changes

- 38f324f: Disable live bindings on cjs builds of the runtime packages
- Updated dependencies [38f324f]
  - @module-federation/sdk@0.13.0

## 0.0.64

### Patch Changes

- c399b9a: Switch to esm modules by default
- Updated dependencies [c399b9a]
- Updated dependencies [ef96c4d]
- Updated dependencies [f4fb242]
  - @module-federation/sdk@0.12.0

## 0.0.63

### Patch Changes

- Updated dependencies [64a2bc1]
- Updated dependencies [c14842f]
  - @module-federation/sdk@0.11.4

## 0.0.62

### Patch Changes

- @module-federation/sdk@0.11.3

## 0.0.61

### Patch Changes

- Updated dependencies [047857b]
  - @module-federation/sdk@0.11.2

## 0.0.60

### Patch Changes

- @module-federation/sdk@0.11.1

## 0.0.59

### Patch Changes

- Updated dependencies [fce107e]
  - @module-federation/sdk@0.11.0

## 0.0.58

### Patch Changes

- Updated dependencies [0f71cbc]
- Updated dependencies [22fcccd]
  - @module-federation/sdk@0.10.0

## 0.0.57

### Patch Changes

- Updated dependencies [35d925b]
- Updated dependencies [35d925b]
- Updated dependencies [8acd217]
  - @module-federation/sdk@0.9.1

## 0.0.56

### Patch Changes

- @module-federation/sdk@0.9.0

## 0.0.55

### Patch Changes

- @module-federation/sdk@0.8.12

## 0.0.54

### Patch Changes

- @module-federation/sdk@0.8.11

## 0.0.53

### Patch Changes

- @module-federation/sdk@0.8.10

## 0.0.52

### Patch Changes

- @module-federation/sdk@0.8.9

## 0.0.51

### Patch Changes

- @module-federation/sdk@0.8.8

## 0.0.50

### Patch Changes

- Updated dependencies [835b09c]
- Updated dependencies [336f3d8]
- Updated dependencies [4fd33fb]
  - @module-federation/sdk@0.8.7

## 0.0.49

### Patch Changes

- @module-federation/sdk@0.8.6

## 0.0.48

### Patch Changes

- @module-federation/sdk@0.8.5

## 0.0.47

### Patch Changes

- @module-federation/sdk@0.8.4

## 0.0.46

### Patch Changes

- Updated dependencies [8e172c8]
  - @module-federation/sdk@0.8.3

## 0.0.45

### Patch Changes

- @module-federation/sdk@0.8.2

## 0.0.44

### Patch Changes

- @module-federation/sdk@0.8.1

## 0.0.43

### Patch Changes

- @module-federation/sdk@0.8.0

## 0.0.42

### Patch Changes

- @module-federation/sdk@0.7.7

## 0.0.41

### Patch Changes

- @module-federation/sdk@0.7.6

## 0.0.40

### Patch Changes

- @module-federation/sdk@0.7.5

## 0.0.39

### Patch Changes

- @module-federation/sdk@0.7.4

## 0.0.38

### Patch Changes

- 4ab9295: disable package json generation during build
- Updated dependencies [4ab9295]
  - @module-federation/sdk@0.7.3

## 0.0.37

### Patch Changes

- @module-federation/sdk@0.7.2

## 0.0.36

### Patch Changes

- Updated dependencies [6db4c5f]
  - @module-federation/sdk@0.7.1

## 0.0.35

### Patch Changes

- Updated dependencies [879ad87]
- Updated dependencies [4eb09e7]
- Updated dependencies [206b56d]
  - @module-federation/sdk@0.7.0

## 0.0.34

### Patch Changes

- Updated dependencies [f779188]
- Updated dependencies [024df60]
  - @module-federation/sdk@0.6.16

## 0.0.33

### Patch Changes

- @module-federation/sdk@0.6.15

## 0.0.32

### Patch Changes

- Updated dependencies [ad605d2]
  - @module-federation/sdk@0.6.14

## 0.0.31

### Patch Changes

- @module-federation/sdk@0.6.13

## 0.0.30

### Patch Changes

- @module-federation/sdk@0.6.12

## 0.0.29

### Patch Changes

- Updated dependencies [d5a3072]
  - @module-federation/sdk@0.6.11

## 0.0.28

### Patch Changes

- Updated dependencies [22a3b83]
  - @module-federation/sdk@0.6.10

## 0.0.27

### Patch Changes

- @module-federation/sdk@0.6.9

## 0.0.26

### Patch Changes

- Updated dependencies [32db0ac]
  - @module-federation/sdk@0.6.8

## 0.0.25

### Patch Changes

- Updated dependencies [9e32644]
  - @module-federation/sdk@0.6.7

## 0.0.24

### Patch Changes

- @module-federation/sdk@0.6.6

## 0.0.23

### Patch Changes

- @module-federation/sdk@0.6.5

## 0.0.22

### Patch Changes

- @module-federation/sdk@0.6.4

## 0.0.21

### Patch Changes

- @module-federation/sdk@0.6.3

## 0.0.20

### Patch Changes

- @module-federation/sdk@0.6.2

## 0.0.19

### Patch Changes

- Updated dependencies [2855583]
- Updated dependencies [813680f]
  - @module-federation/sdk@0.6.1

## 0.0.18

### Patch Changes

- Updated dependencies [1d9bb77]
  - @module-federation/sdk@0.6.0

## 0.0.17

### Patch Changes

- Updated dependencies [b90fa7d]
  - @module-federation/sdk@0.5.2

## 0.0.16

### Patch Changes

- @module-federation/sdk@0.5.1

## 0.0.15

### Patch Changes

- Updated dependencies [8378a77]
  - @module-federation/sdk@0.5.0

## 0.0.14

### Patch Changes

- Updated dependencies [a6e2bed]
- Updated dependencies [a6e2bed]
  - @module-federation/sdk@0.4.0

## 0.0.13

### Patch Changes

- @module-federation/sdk@0.3.5

## 0.0.12

### Patch Changes

- @module-federation/sdk@0.3.4

## 0.0.11

### Patch Changes

- @module-federation/sdk@0.3.3

## 0.0.10

### Patch Changes

- @module-federation/sdk@0.3.2

## 0.0.9

### Patch Changes

- @module-federation/sdk@0.3.1

## 0.0.8

### Patch Changes

- Updated dependencies [fa37cc4]
  - @module-federation/sdk@0.3.0

## 0.0.7

### Patch Changes

- @module-federation/sdk@0.2.8

## 0.0.6

### Patch Changes

- Updated dependencies [b00ef13]
  - @module-federation/sdk@0.2.7

## 0.0.5

### Patch Changes

- Updated dependencies [91bf689]
  - @module-federation/sdk@0.2.6

## 0.0.4

### Patch Changes

- Updated dependencies [8cce571]
  - @module-federation/sdk@0.2.5

## 0.0.3

### Patch Changes

- Updated dependencies [09b792d]
- Updated dependencies [09b792d]
  - @module-federation/sdk@0.2.4

## 0.0.2

### Patch Changes

- 99ecb31: Esbuild federation plugin
- 99ecb31: update skip share of internals
