# Test Module Federation with Expo SDK 58

The host loads a remote component from a second Metro server. The tests cover
startup, shared modules, Fast Refresh and recovery after a failed import.
See [#5301](https://github.com/module-federation/core/issues/5301) for the original report.

## Run the bundle tests

Use Node 24 and pnpm 10.28.0. Run these commands at the repository root.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run ci:local --only=e2e-metro-expo
```

To bypass the affected package check, run the test directly. It defaults to Android.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --bundles
node tools/scripts/run-metro-expo-e2e.mjs --bundles --platform=ios
```

The runner requests Expo's native `/.expo/.virtual-metro-entry.bundle` and
checks that it initializes the host. It also checks the host entry, remote
entry, component and split bundles for valid JavaScript. It edits the remote
component and requests the same URL until Metro serves revision B. The runner
restores the source on exit.

These checks run without Hermes or a mounted React tree. Use the native tests
to check state preservation on a device.

## Run the native tests

Install Java 17 and Maestro 2.13.0. Leave ports 8081 and 8082 free.
The runner uses emulators and simulators only.

By default, both apps share React and React Native. Set `MF_EXPO_SHARE_EXPO=1`
to share Expo and Expo modules core as well. Run both configurations for each
of Android Debug, iOS Debug and iOS Expo Go.

### Android Debug

Install the Android SDK and start an emulator.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=android
```

Select a device if several emulators are online.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=android --device=emulator-5554
```

To include Expo in the share scope, run the following command.

```sh
MF_EXPO_SHARE_EXPO=1 node tools/scripts/run-metro-expo-e2e.mjs --platform=android
```

CI uses the [AOSP Android 35 image](https://docs.expo.dev/eas/workflows/pre-packaged-jobs/)
with a Pixel 6 profile, four cores, 2048 MiB of RAM, a 512 MiB heap and a
4096 MiB data partition. The launcher creates a temporary virtual device.
It waits up to 900 seconds for setup to finish and for the launcher window
to receive input focus. Sending a key as soon as Android reports boot completion
can cause a [no-focused-window error](https://developer.android.com/topic/performance/anrs/diagnose-and-fix-anrs#no-focused-window).
Cleanup stops and removes only the device the job created.

### iOS Debug

Use macOS, Xcode, an iPhone simulator runtime and CocoaPods 1.16.2.
CI uses Xcode 26.4.1 on `macos-26`. The runner reuses a booted iPhone or
boots one on the newest installed iOS runtime. If several are running, choose
a UDID from `xcrun simctl list devices available`.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --device=<simulator-UDID>
```

The runner calls Expo prebuild, installs pods and builds the simulator app
with `expo run:ios --no-install --no-bundler --device generic --output <temporary-directory>`.
Debug is the default. Passing `--configuration Debug` to Expo CLI 58.1.22
overrides `--no-bundler`.

The runner checks the bundle identifier and simulator platform of the single
`.app` in the output directory. It installs the app with `simctl install`
so Maestro controls the first launch. The runner saves `native-ios-install.json`
and removes the temporary directory even if installation fails.

### iOS Expo Go

Use macOS and Xcode. This test needs no local native build or CocoaPods.
Leave port 8083 free as well. The selected iPhone must be the only booted
simulator because `expo start --ios` cannot select a UDID.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --runtime=expo-go
MF_EXPO_SHARE_EXPO=1 node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --runtime=expo-go

# Select an exact simulator, or run both sharing configurations through local CI.
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --runtime=expo-go --device=<simulator-UDID>
corepack pnpm run ci:local --only=e2e-metro-expo-go
```

The runner uses [Expo's downloader](https://docs.expo.dev/workflow/ios-simulator/)
via `expo-go@0.2.0`. It verifies that the downloaded and installed copies of
`host.exp.Exponent` both match the pinned Expo Go version and build, 58.0.7. If Expo publishes another
build for SDK 58, verify it before changing the pin.

Maestro waits for the Expo Go home screen before the CLI opens the project
on port 8083 for scheme approval. The runner then stops Expo Go and the CLI.
That traffic does not count toward startup.

For the test, the runner starts fresh Metro servers on ports 8081 and 8082.
Maestro waits for `DEVELOPMENT SERVERS` on each launch. A process ID alone
does not tell us whether the app can receive a URL. The runner checks that
both request logs are empty before it opens `exp://127.0.0.1:8081` once.
A runnable host entry, host split, remote manifest, remote entry, remote
component and nested split must all appear in the new logs.

## What the native tests check

1. The host and remote render. The remote loads its nested split. The host
   loads `HostChunk` after the remote without losing its bundle prefix.
   See [#5328](https://github.com/module-federation/core/issues/5328).
2. The host loads its own `@babel/runtime/helpers/identity` share. The remote
   initializes without declaring it. See [#5327](https://github.com/module-federation/core/issues/5327).
3. Both apps use the same Refresh adapter. Editing the remote displays
   revision B with both counters still at 1.
4. The remote returns HTTP 503 for the first armed `Retry.bundle` request.
   The host displays the failure and retries the same import without a restart.
   The retry renders the component. The logs must show exactly one rejection.
5. Metro reports a syntax error after the runner inserts invalid JavaScript.
   Repairing it displays revision C with both counters still at 1.
6. Restarting the app displays revision C, loads the split again and resets
   both counters to 0.

## Run in CI

The Expo Metro development regression workflow builds both platforms in both
sharing configurations. Add `expo-native-e2e` to run the Debug apps after
the bundle checks pass. Add `expo-go-e2e` for the separate iOS Expo Go
workflow. Both workflows also accept `workflow_dispatch` and test the
checked-out branch.

## Dependencies and patches

| Dependency                         | Version |
| ---------------------------------- | ------- |
| Expo                               | 58.1.0  |
| Expo CLI                           | 58.1.22 |
| Expo Metro config                  | 58.0.24 |
| Expo modules core                  | 58.2.0  |
| Babel types                        | 7.29.15 |
| React                              | 19.3.0  |
| React Native                       | 0.88.1  |
| Metro and its direct peer packages | 0.87.1  |
| Maestro in the native workflow     | 2.13.0  |

Turbo builds Metro's dependencies. The runner calls Metro's build script
through pnpm so `syncInjectedDepsAfterScripts` refreshes the apps' injected
copies even on a Turbo cache hit. Preflight checks their contents and Metro
peer version. The runner uses the pinned pnpm on PATH or selects it through
Corepack.

Core builds declarations with Metro 0.82.5. The workspace supplies the
matching `metro-resolver` because that version of `metro-config` imports its
types without declaring the dependency.

The fixture applies [Expo's origin filter fix](https://github.com/expo/expo/pull/54315)
to the source and published JavaScript in Expo 58.1.0. Preflight compares
both installed files with `patches/metadata.json`. Remove the patch and
update the checks together once the pinned Expo release includes the fix.

## Troubleshooting

```sh
# Verify the installed packages and existing built files, without rebuilding.
node tools/scripts/run-metro-expo-e2e.mjs --check

# Build the checkout and leave the real development servers running.
node tools/scripts/run-metro-expo-e2e.mjs --serve
```

Both apps set `EXPO_NO_METRO_WORKSPACE_ROOT=1` before Expo starts. Changing
only `server.unstable_serverRoot` can duplicate the app path in native
requests. To start the servers in separate terminals, run
`corepack pnpm --filter metro-expo-host start` and
`corepack pnpm --filter metro-expo-remote start`.

The runner clears Metro's cache and unsets `CI` only for the development
servers so Metro watches edits. It restores source and package files on exit.

Look in `e2e/artifacts/<timestamp>-<platform>-<runtime>-<sharing-mode>/` for
`versions.json`, build and Metro logs, Maestro reports and simulator logs.
Successful runs write `result.json`. Bundle tests record
`nativeRuntimeExecuted: false`. Failures write `failure.json`.

- For import failures, compare the attempt logs with `failure-requests.json`.
  The remote's `/__mf_e2e__/retry` endpoint controls the fault. Each server's
  read-only `/__mf_e2e__/requests` endpoint counts requests until shutdown.
- For Expo Go, compare `expo-go-provision.json` and `expo-go-cold-start.json`
  with the shell reports and deep link logs. Simulator screenshots and
  BackBoard logs help identify missed taps.
- For Android startup, inspect `emulator.log`, `readiness.json` and
  `lifecycle.json` under `e2e/artifacts/android-emulator/`.
- If Gradle cannot resolve the Foojay plugin marker, the Linux runner checks
  the marker separately with the same wrapper and repositories. It keeps the
  last 256 KiB of output and stops the check after 40 seconds. The original
  build failure still fails the job.

These tests use explicit native entries on localhost. They do not cover web,
Expo Router, production exports, EAS Update, tunnels or separate project and
server roots.
