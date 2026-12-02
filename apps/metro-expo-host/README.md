# Expo native development regression fixture

This host and `../metro-expo-remote` exercise Federation Core against an exact Expo SDK 58 development baseline. The native acceptance gates use Android and iOS simulator **Debug** apps connected to two real Metro servers. Both require a remote component edit to preserve the host and remote counters.

SDK 58 development support remains gated on a passing native run. The fixture is intended to make the outstanding Refresh failure in [Core #5301](https://github.com/module-federation/core/issues/5301) reproducible and reviewable. The integration work includes [#5302](https://github.com/module-federation/core/pull/5302), [#5303](https://github.com/module-federation/core/pull/5303), and [#5304](https://github.com/module-federation/core/pull/5304); a successful bundle compilation alone cannot establish state-preserving Refresh.

## Pinned baseline and upstream dependency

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

Both apps use workspace dependencies for `@module-federation/metro` and the Federation runtime. The harness builds the checkout with the repository's Turbo pipeline before starting Expo. The Metro dependency is injected by pnpm so that its serializer resolves the app's Metro 0.87.1 peer context. The harness verifies that resolution and compares the installed Core runtime files against the files built from the checkout. A stale injected copy fails preflight. `syncInjectedDepsAfterScripts` in the workspace configuration keeps injected files current after builds.

This baseline requires the pending Expo origin-filter fix from [expo/expo#54315](https://github.com/expo/expo/pull/54315), pinned to [commit cbccce666e5afaa76ffdc516b78d395100881b30](https://github.com/expo/expo/commit/cbccce666e5afaa76ffdc516b78d395100881b30). The committed pnpm patch applies that predicate to **both** the source and published JavaScript in `expo@58.1.0`. It compares normalized bundle origins with the host development server origin. This is the upstream PR implementation; the earlier public reproduction used a different host-string comparison.

`patches/metadata.json` records the expected patched file hashes and upstream commit. Every test mode fails preflight if either installed Expo file differs. Remove the patch only when a newly pinned published Expo baseline contains the fix, and update that verification at the same time. The patch is scoped to this workspace fixture; Core does not modify an application's Expo installation.

## Run the bundle contract

Use Node 24 and the repository's pnpm 10.28.0. Install from the repository root:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run ci:local --only=e2e-metro-expo
```

The local CI job uses the existing affected-suite selector. To run the fixture directly regardless of the affected calculation:

```sh
node tools/scripts/run-metro-expo-e2e.mjs --bundles
node tools/scripts/run-metro-expo-e2e.mjs --bundles --platform=ios
```

This starts actual Expo development servers, requests the selected platform's host bundle, remote entry, exposed component, host split, and nested remote split, and checks that each is valid JavaScript. Android is the default platform. It then changes `Remote revision A` to `Remote revision B` and waits for the **same component URL** to return the changed source. This catches disabled watching and stale transforms. The original source is restored when the harness exits.

The bundle contract runs on relevant pull requests. Its `result.json` explicitly records `nativeRuntimeExecuted: false`. It does not execute Hermes, mount React components, or verify a WebSocket update on a device.

## Run the native development gate

Install Android SDK tooling, Java 17, and Maestro 2.13.0, and start one Android emulator. Both ports 8081 and 8082 must be free. The harness refuses to take over occupied ports or automatically select a physical device.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=android
```

If several emulators are online, select one explicitly:

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=android --device=emulator-5554
```

For iOS, use macOS with Xcode, an available iPhone simulator runtime, CocoaPods 1.16.2, Java 17, and Maestro 2.13.0. CI selects Xcode 26.4.1 on `macos-26`. The runner reuses a single booted iPhone; if none is booted, it boots an available iPhone on the newest installed iOS runtime. If several iPhones are booted, select an exact UDID from `xcrun simctl list devices available`:

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --device=<simulator-UDID>
```

The iOS build runs `expo prebuild --platform ios --no-install`, explicitly installs CocoaPods, then runs `expo run:ios --no-install --no-bundler --configuration Debug`. The explicit CocoaPods step is necessary because Expo's `--no-install` skips native dependencies as well as JavaScript dependencies. The generated native projects stay ignored; no signing account or physical device is used.

The default configuration shares React and React Native between containers, matching that aspect of the public reproduction. The host also shares the already installed `@babel/runtime/helpers/identity` helper, which the remote does not declare. This exercises [#5327](https://github.com/module-federation/core/issues/5327): the remote must not try to load unrelated host shares while initializing. A separate run also shares Expo and Expo modules core, matching that aspect of the private application discussed in the issue:

```sh
MF_EXPO_SHARE_EXPO=1 node tools/scripts/run-metro-expo-e2e.mjs --platform=android
```

Both sharing cases work with either native platform. They use a locally built Debug app. The original public report used Expo Go on iOS; an iOS simulator development build does not establish Expo Go compatibility.

The workflow **Expo Metro development regression** compiles both platforms in both sharing configurations. After those bundle jobs pass, its Android and iOS native matrices run on `workflow_dispatch`, or on a pull request with the `expo-native-e2e` label. The label allows a maintainer to run the gates on a draft PR before this workflow reaches the default branch. Each job tests the checked-out PR code and does not merge prerequisite branches automatically. Both platforms execute the same Maestro flows, source edits, request counters, and acceptance checks. The flows scroll to each control or assertion so smaller simulator viewports do not hide a required gate. No release binary, EAS account, or signing secret is needed.

### Native assertions

| Gate                      | Required observation                                                                                                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cold graph startup        | After the native build's automatic launch is stopped, fresh Metro servers serve the first tested app launch; host and remote render.                                                                                                                                 |
| Nested import             | The remote's `import('./chunk')` resolves and renders `Remote split loaded`.                                                                                                                                                                                         |
| Host-only share           | The host renders `Host-only share loaded` and the remote initializes successfully without declaring that shared helper.                                                                                                                                              |
| Host import after remote  | Only after `import('expo_e2e_remote/Card')` resolves, the host imports its own `HostChunk` and renders `Host split loaded`. This catches the remote entry changing the host's bundle-loader prefix ([#5328](https://github.com/module-federation/core/issues/5328)). |
| Refresh adapter           | The host has its installed Refresh adapter and the remote selects that exact adapter. Diagnostics observe existing globals without installing an adapter.                                                                                                            |
| Component edit            | The harness edits the actual remote component source. Revision B appears while **both counters remain 1**. A reload or remount fails this gate.                                                                                                                      |
| Failed remote split retry | The remote's HTTP middleware rejects the first armed `Retry.bundle` request with 503. The host observes the failure, retries the same remote import, and renders it without restarting. Request counters prove the failure occurred once.                            |
| Syntax recovery           | The harness inserts invalid remote JavaScript, waits for Metro to report the syntax failure, repairs it to revision C, and requires the new code with both counters still 1.                                                                                         |
| Native restart            | An explicit native stop/start renders revision C with both counters reset to 0 and the split loaded again.                                                                                                                                                           |

Syntax recovery requires a new **revision C**, with both counters still 1. Previously mounted revision B cannot satisfy that gate. The final native restart then requires revision C with both counters reset to 0. JavaScript's full-refresh fallback, remote replacement during an active download, asynchronous shared-provider retries, and Expo Go require additional coverage.

Expo disables watching when `CI` is set. The harness removes that variable only from the two development-server child processes and closes their stdin; the outer CI job remains noninteractive. Servers are started with `--clear`. The native build runs with `--no-install` so Expo does not resolve a second dependency graph. Source edits and Expo's generated package-manifest edits are restored in `finally`; generated native projects remain ignored.

## Diagnostics and scope

Artifacts are written under `e2e/artifacts/<timestamp>-<platform>-<sharing-mode>/`:

- `versions.json` records the exact package versions, injected Core location, Metro peer resolution, fallback runtime version, and upstream patch commit.
- Host and remote Metro logs, Android logcat or iOS simulator logs, native build logs, Maestro JUnit files, and per-flow debug output support native failures.
- Bundle mode saves the emitted JavaScript and remote manifest for source inspection.
- `result.json` is written only after the requested gates pass; a failed run writes `failure.json` and exits nonzero.

The UI and log markers report the host prefix, remote/global prefixes, the remote's recorded Refresh provider, and Refresh adapter identity. They are development fixture observations. The fixture contains no code that repairs the production Refresh runtime.

Two additional modes help investigation:

```sh
# Verify the installed packages and existing built files, without rebuilding.
node tools/scripts/run-metro-expo-e2e.mjs --check

# Build the checkout and leave the real development servers running.
node tools/scripts/run-metro-expo-e2e.mjs --serve
```

This is an explicit-entry, native, localhost fixture with each app's server root set to its project root. Web, Expo Router, production export, EAS Update, HTTPS/tunnels, and different server/project roots need their own integration cases. The test-only `/__mf_e2e__/retry` middleware is part of the remote fixture and is covered by `tools/scripts/metro-expo-fixture.test.mjs`.

The runner reuses `e2e-process-utils.mjs` for child processes, unexpected-server-exit guards, and process-group cleanup. The existing Rock release runner remains useful for its release-app tests; this fixture uses a separate orchestration path because it must keep Metro watching while it edits source and drives a Debug app.
