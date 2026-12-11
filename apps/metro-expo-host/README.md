# Expo native development regression fixture

This host and `../metro-expo-remote` exercise Federation Core against an exact Expo SDK 58 development baseline. Native acceptance runs Android and iOS simulator **Debug** apps and a separate **iOS Expo Go** lane against two real Metro servers. Every lane requires a remote component edit to preserve the host and remote counters.

The fixture provides regression coverage for native entry routing, shared-module initialization, host/remote container isolation, Fast Refresh, and recovery from failed remote split requests, including the scenarios reported in [Core #5301](https://github.com/module-federation/core/issues/5301). Native compatibility must be validated on the tested commit in both sharing configurations against the pinned SDK and upstream Expo patch below. Successful bundle compilation alone cannot establish that the native behavior or state preservation works.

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

Before invoking a package command, the harness checks PATH's pnpm version against the root `packageManager` pin. A matching binary is reused for the build, native commands, Metro servers, and Expo Go provisioning, so CI does not download a second pnpm copy through Corepack after `pnpm/action-setup` has already installed it. If pnpm is absent or reports another version, the harness invokes and verifies the exact pinned version through Corepack. A failed build or server command remains a failure; this fallback only selects the package manager before those commands begin.

Core's own declaration build remains on Metro 0.82.5. That release of `metro-config` imports `metro-resolver` types without declaring the dependency. The root pnpm package extension supplies its exact matching resolver, keeping the declaration build consistent when the fixture also installs Metro 0.87.1. This leaves both apps' injected 0.87.1 peer context intact.

This baseline requires the Expo origin-filter fix from [expo/expo#54315](https://github.com/expo/expo/pull/54315), pinned to [commit cbccce666e5afaa76ffdc516b78d395100881b30](https://github.com/expo/expo/commit/cbccce666e5afaa76ffdc516b78d395100881b30). The committed pnpm patch applies that predicate to **both** the source and published JavaScript in `expo@58.1.0`. It compares normalized bundle origins with the host development server origin. This is the upstream PR implementation; the earlier public reproduction used a different host-string comparison.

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

This starts actual Expo development servers and first requests the selected platform's native `/.expo/.virtual-metro-entry.bundle` URL. That bundle must include Federation host initialization; a direct `/index.bundle` request cannot substitute for the native path. The harness then requests the explicit host bundle, remote entry, exposed component, host split, and nested remote split, and checks that each is valid JavaScript. Android is the default platform. It then changes `Remote revision A` to `Remote revision B` and waits for the **same component URL** to return the changed source. This catches disabled watching and stale transforms. The original source is restored when the harness exits.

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

CI uses the standard AOSP Android 35 x86_64 system image (`system-images;android-35;default;x86_64`) with a Pixel 6 profile, matching the image in Expo's [documented Maestro emulator example](https://docs.expo.dev/eas/workflows/pre-packaged-jobs/). This fixture does not require Google Play services. The standard image retains the full Android UI and screenshot support needed by the native acceptance flows.

The CI launcher creates its own temporary AVD with four CPU cores, 2048 MiB RAM, a 512 MiB heap, and a 4096 MiB data partition. It waits at most 900 seconds for boot and initial setup completion, then for Android's input dispatcher to report an enabled, unfrozen default display with the actual launcher window focused. Android's [no-focused-window ANR documentation](https://developer.android.com/topic/performance/anrs/diagnose-and-fix-anrs#no-focused-window) explains why injecting a key immediately after the boot property becomes true can raise a launcher ANR before any test starts. The standard image's [initial setup disables the lock screen before publishing its completion markers](https://android.googlesource.com/device/generic/goldfish/+/bf456f45b33733b943cbd32bc8f8967240232963/provision/EmulatorProvisonLib/src/com/android/sdksetup/ProvisionActivity.java), so readiness uses only property, settings, service, and `dumpsys input` reads. Only after readiness does the same native harness run against that emulator. Startup failure and the last observed input state remain in the uploaded diagnostics; teardown stops only the emulator and temporary AVD created by this run.

If Android fails to resolve React Native's pinned Foojay plugin marker, the Linux harness retains that build failure and collects a separate diagnostic on the same runner. [Gradle 9.4.1's plugin resolver](https://github.com/gradle/gradle/blob/v9.4.1/platforms/extensibility/plugin-use/src/main/java/org/gradle/plugin/use/resolve/internal/ArtifactRepositoriesPluginResolver.java) uses a lenient artifact view that hides the underlying transport failure. The diagnostic resolves only that marker through a strict configuration, using the generated wrapper and Gradle properties, current Java environment, and installed React Native repository declarations. The wrapper configuration, repository declarations, and resolution result are saved beside the original build log. A successful diagnostic still leaves the native run failed.

The harness waits at most one second for the failed native command's output to drain and records an incomplete capture explicitly. The diagnostic process deadline is 40 seconds, followed by at most one second for output drainage; only the final 256 KiB is retained. [Gradle detaches even single-use daemons](https://github.com/gradle/gradle/blob/v9.4.1/platforms/core-runtime/daemon-server/src/main/java/org/gradle/launcher/daemon/bootstrap/DaemonMain.java), so cleanup also checks daemon-log PID candidates against both the Gradle main class and a unique inherited owner tag in Linux's process registry. It leaves other builds' daemons alone and records any incomplete cleanup. Other operating systems record an unsupported diagnostic without spawning Gradle. The diagnostic does not rebuild the app, override dependencies, delete caches, or retry acceptance steps.

For iOS, use macOS with Xcode, an available iPhone simulator runtime, CocoaPods 1.16.2, Java 17, and Maestro 2.13.0. CI selects Xcode 26.4.1 on `macos-26`. The runner reuses a single booted iPhone; if none is booted, it boots an available iPhone on the newest installed iOS runtime. If several iPhones are booted, select an exact UDID from `xcrun simctl list devices available`:

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --device=<simulator-UDID>
```

The iOS build runs `expo prebuild --platform ios --no-install`, explicitly installs CocoaPods, then uses the pinned CLI's documented simulator build-only command: `expo run:ios --no-install --no-bundler --device generic --output <temporary-directory>`. Expo still chooses the generated workspace and app scheme. The native configuration defaults to **Debug**; the command omits it because CLI 58.1.22's explicit `--configuration Debug` overrides `--no-bundler`. The explicit CocoaPods step is necessary because Expo's `--no-install` skips native dependencies as well as JavaScript dependencies.

The harness requires exactly one `.app` in that fresh output directory and validates its bundle identifier and iOS Simulator platform from `Info.plist`. It installs that binary onto the selected UDID with `xcrun simctl install`, records `native-ios-install.json`, and removes its temporary output even when building or installation fails. This avoids Expo's preliminary post-install URL launch, which can time out before acceptance begins. The existing Maestro launch remains the first app launch against the fresh host and remote Metro processes; all cold-start, state, retry, and restart assertions still run. The generated native projects stay ignored; no signing account or physical device is used.

Before either iOS lane starts, the harness creates Expo's user directory if necessary, respecting the pinned CLI's existing shell settings. On a fresh machine the CLI's first `devicectl` check otherwise attempts to write into a missing `~/.expo` directory. The harness creates only the parent directory; Expo still performs the real device-tool probe and owns its cache files.

The default configuration shares React and React Native between containers, matching that aspect of the public reproduction. The host also shares the already installed `@babel/runtime/helpers/identity` helper, which the remote does not declare. This exercises [#5327](https://github.com/module-federation/core/issues/5327): the remote must not try to load unrelated host shares while initializing. A separate run also shares Expo and Expo modules core, matching that aspect of the private application discussed in the issue:

```sh
MF_EXPO_SHARE_EXPO=1 node tools/scripts/run-metro-expo-e2e.mjs --platform=android
```

Both sharing cases work with either native platform. These commands use a locally built Debug app. The original public report used Expo Go on iOS; its separate acceptance lane is described below.

The workflow **Expo Metro development regression** compiles both platforms in both sharing configurations. After those bundle jobs pass, its Android and iOS native matrices run on `workflow_dispatch`, or on a pull request with the `expo-native-e2e` label. The label allows a maintainer to run the gates on a draft PR before this workflow reaches the default branch. Each job tests the checked-out PR code and does not merge prerequisite branches automatically. Both platforms execute the same Maestro flows, source edits, request counters, and acceptance checks. The flows scroll to each control or assertion so smaller simulator viewports do not hide a required gate. No release binary, EAS account, or signing secret is needed.

## Run the iOS Expo Go gate

This lane executes the installed **Expo Go** app (`host.exp.Exponent`) to cover the original iOS reproduction. It uses the same package pins, upstream Expo patch, source edits, counter assertions, Refresh identity checks, retry fault, and container-isolation checks as the development-build lanes. A successful development build or bundle-only run does not satisfy this gate.

Use macOS, Xcode, an available iPhone simulator, Java 17, and Maestro 2.13.0. CocoaPods and a locally compiled native app are unnecessary. Ports 8081, 8082, and 8083 must be free. The selected iPhone must be the **only booted iOS simulator**, including iPads: the public `expo start --ios` command chooses a booted simulator and has no UDID option. The harness refuses ambiguous selection and never shuts down another simulator automatically.

```sh
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --runtime=expo-go
MF_EXPO_SHARE_EXPO=1 node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --runtime=expo-go

# Select an exact simulator, or run both sharing configurations through local CI.
node tools/scripts/run-metro-expo-e2e.mjs --platform=ios --runtime=expo-go --device=<simulator-UDID>
corepack pnpm run ci:local --only=e2e-metro-expo-go
```

The runner first downloads the SDK 58 simulator app using Expo's [documented standalone downloader](https://docs.expo.dev/workflow/ios-simulator/), pinned to `expo-go@0.2.0`, through `pnpm --reporter=silent dlx expo-go@0.2.0 download ios 58 --json`. This setup tool does not change the frozen workspace dependency graph. Its JSON result must identify an actual `.app` directory inside an owned temporary directory, outside the uploaded artifacts. The runner verifies the downloaded and installed app's bundle identifier and exact version/build **58.0.7**, installs it on the selected simulator with public `simctl install`, and removes its temporary copy during cleanup. A future SDK download that resolves a different Go build fails this check until the fixture's baseline is deliberately updated.

A public Maestro `launchApp` flow then waits for the native Home screen before pinned Expo CLI 58.1.22 runs `expo start --ios --go --localhost --port 8083`. This ordering matters: real CI hit an initial URL timeout before Go's scene became active. SDK 58 simulator builds skip onboarding and local-network permission UI by default, independently of a project URL; the visible `DEVELOPMENT SERVERS` assertion still has to pass. The public CLI phase is retained for its first-open scheme approval, without reproducing private simulator preference changes. The runner waits for the CLI's final ready messages after project opening, rechecks the installed metadata, and records the downloader, SDK, app version, and build. An existing container or the earlier `Opening` message cannot satisfy provisioning. This phase is saved separately and explicitly records `acceptanceExecuted: false`.

The provisioning CLI and Expo Go process then stop. Only afterward does the runner start fresh host and remote Metro processes on 8081 and 8082. A public Maestro `launchApp` flow starts Go without clearing its data and waits for the SDK 58 native home screen's `DEVELOPMENT SERVERS` heading. The runner then records the already foreground process's PID with `simctl launch` and requires both fixture transport maps to remain empty before delivering the host's `exp://127.0.0.1:8081` link once with `simctl openurl`. A PID alone was insufficient in real CI: the simulator returned it before Go's UIKit scene became active, and URL delivery timed out. Startup and restart both require visible shell readiness; no project import or failed application assertion is automatically retried. After the app renders, transport evidence must show new requests for the host entry, host split, remote manifest, remote entry, remote component, and nested remote split. Provisioning traffic cannot satisfy these counters. The read-only request endpoint has no reset operation.

The launch URL uses the [public SDK 58 development-menu options](https://docs.expo.dev/develop/development-builds/development-workflows/) to suppress onboarding, the floating button, and automatic menu opening. The pinned CLI applies the same options to its provisioning launch. The runner uses public CLI and `simctl` commands; it does not import Expo CLI internals or edit simulator preferences.

The separate workflow **Expo Go iOS development regression** runs both sharing configurations on `workflow_dispatch` or a pull request labeled `expo-go-e2e`. It has its own concurrency group and does not cancel the development-build workflow. `result.json` reports `kind: "native-expo-go"`, the installed Expo Go version, and `nativeRuntimeExecuted: true` only after all acceptance gates pass. Native compatibility remains unverified until this job succeeds on the tested commit.

### Native assertions

| Gate                      | Required observation                                                                                                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cold graph startup        | Fresh Metro servers serve the first tested native app launch; host and remote render.                                                                                                                                                                                |
| Nested import             | The remote's `import('./chunk')` resolves and renders `Remote split loaded`.                                                                                                                                                                                         |
| Host-only share           | The host renders `Host-only share loaded` and the remote initializes successfully without declaring that shared helper.                                                                                                                                              |
| Host import after remote  | Only after `import('expo_e2e_remote/Card')` resolves, the host imports its own `HostChunk` and renders `Host split loaded`. This catches the remote entry changing the host's bundle-loader prefix ([#5328](https://github.com/module-federation/core/issues/5328)). |
| Refresh adapter           | The host has its installed Refresh adapter and the remote selects that exact adapter. Diagnostics observe existing globals without installing an adapter.                                                                                                            |
| Component edit            | The harness edits the actual remote component source. Revision B appears while **both counters remain 1**. A reload or remount fails this gate.                                                                                                                      |
| Failed remote split retry | The remote's HTTP middleware rejects the first armed `Retry.bundle` request with 503. The host observes the failure, retries the same remote import, and renders it without restarting. Request counters prove the failure occurred once.                            |
| Syntax recovery           | The harness inserts invalid remote JavaScript, waits for Metro to report the syntax failure, repairs it to revision C, and requires the new code with both counters still 1.                                                                                         |
| Native restart            | An explicit native stop/start renders revision C with both counters reset to 0 and the split loaded again.                                                                                                                                                           |

Syntax recovery requires a new **revision C**, with both counters still 1. Previously mounted revision B cannot satisfy that gate. The final native restart then requires revision C with both counters reset to 0. JavaScript's full-refresh fallback, remote replacement during an active download, and asynchronous shared-provider retries require additional coverage.

Expo disables watching when `CI` is set. The harness removes that variable only from the two development-server child processes and closes their stdin; the outer CI job remains noninteractive. Servers are started with `--clear`. The native build runs with `--no-install` so Expo does not resolve a second dependency graph. Source edits and Expo's generated package-manifest edits are restored in `finally`; generated native projects remain ignored.

## Diagnostics and scope

Android CI also writes `e2e/artifacts/android-emulator/`: `emulator.log` captures startup output, `readiness.json` records the last bounded boot/setup/input samples and actual focused window, and `lifecycle.json` records the selected image/resources, readiness and harness phases, original failure, emulator shutdown, and temporary AVD cleanup.

Artifacts are written under `e2e/artifacts/<timestamp>-<platform>-<runtime>-<sharing-mode>/`:

- `versions.json` records the exact package versions, injected Core location, Metro peer resolution, fallback runtime version, and upstream patch commit.
- Host and remote Metro logs, Android logcat or iOS simulator logs, native build logs, Maestro JUnit files, and per-flow debug output support native failures.
- Retry handler logs include a per-component attempt number and start/resolved/rejected phase around the existing import. After an acceptance failure, `failure-requests.json` records bounded, read-only snapshots of the retry control and both servers' request counts before teardown. Each endpoint reports its own result, including unavailable servers or timed-out responses; diagnostic failures do not replace the original acceptance error.
- Expo Go adds download/install logs, `expo-go-provision.log`, `expo-go-provision.json`, and `expo-go-cold-start.json` to distinguish app provisioning from fresh acceptance traffic. The metadata records the installed executable name as well as version/build; separate provisioning/startup/restart shell XML reports and debug directories record visible home readiness, and acceptance launch logs record the subsequent Go PID and deep-link result.
- A failed Go run collects the simulator's recent system logs, process list, and screenshot before cleanup. The system-log predicate includes the verified Go executable, SpringBoard, RunningBoard, BackBoard, testmanagerd, and crash reporting. BackBoard and testmanagerd records capture synthetic-touch registration and cancellation even when their messages omit the app's bundle identifier. These logs help distinguish native launch or input failures from app crashes and bundle failures. Diagnostic errors are recorded separately and never replace the failed acceptance result.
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

This is an explicit-entry, native, localhost fixture. The harness and both app `start` scripts set Expo's public `EXPO_NO_METRO_WORKSPACE_ROOT=1` option **before the CLI starts**. Expo's native virtual-entry rewrite and Metro therefore both use each app's project root. Overriding only `server.unstable_serverRoot` leaves Expo rewriting relative to the workspace root and makes native requests resolve a duplicated `apps/metro-expo-host` path. To run the servers manually in separate terminals, use `corepack pnpm --filter metro-expo-host start` and `corepack pnpm --filter metro-expo-remote start` on the supported macOS/Linux shells. Web, Expo Router, production export, EAS Update, HTTPS/tunnels, and different server/project roots need their own integration cases. The test-only `/__mf_e2e__/retry` middleware is part of the remote fixture and is covered by `tools/scripts/metro-expo-fixture.test.mjs`.

The shared Maestro flows receive `APP_ID` from the harness. The harness owns application launch/restart: development builds use their native bundle identifier, while Expo Go is opened with the selected simulator's project deep link. The fixture-only `/__mf_e2e__/requests` endpoint records real bundle/manifest requests for the lifetime of each server and is covered by `tools/scripts/metro-expo-go.test.mjs`.

The runner reuses `e2e-process-utils.mjs` for child processes, unexpected-server-exit guards, and process-group cleanup. The existing Rock release runner remains useful for its release-app tests; this fixture uses a separate orchestration path because it must keep Metro watching while it edits source and drives a Debug app.
