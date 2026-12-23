# Module Federation Contributing Guide

Thank you for your interest in contributing to Module Federation! Before starting your contribution, please take a moment to read the following guidelines.

## Sending a Pull Request

1. [Fork](https://help.github.com/articles/fork-a-repo/) the Module Federation repository into your own GitHub account.
2. [Clone](https://help.github.com/articles/cloning-a-repository/) the repository to your local machine.
3. Check out a new branch from `main`.
4. Set up the development environment. Refer to the "Setup Development Environment" section below for guidance.
5. If you've fixed a bug or added code that should be tested, add some tests.
6. Ensure all tests pass. See the "Testing" section below for more information.
7. Run `pnpm exec prettier --write .` and `pnpm exec turbo run lint` to check and fix code style.
8. If you've changed Node.js packages, run `npm run commit` for semantic versioning and commit.
9. Submit the Pull Request, ensuring all CI runs pass.
10. Your Pull Request will be reviewed by the maintainers soon.

**Note:** 
- Keep your PRs concise, addressing a single issue or feature.
- Include a detailed description in your PR and link to related issues.

## Setup Development Environment

### Install Node.js

We recommend using Node.js 24 LTS. Check your Node.js version with `node -v`.

To install Node.js, use [nvm](https://github.com/nvm-sh/nvm) or [fnm](https://github.com/Schniz/fnm):

```bash
# Install Node.js 24 LTS
nvm install 24 --lts
nvm alias default 24
nvm use 24
```

### Install Dependencies

```sh
# Enable pnpm with corepack, only available on Node.js >= `v14.19.0`
corepack enable
```

```sh
pnpm install
```

What this will do:

- Install all dependencies
- Create symlinks between packages in the monorepo


## Testing

Testing is a crucial part of the development process in Module Federation. Here's how you can run tests:

### Running All Tests

To execute all test suites in the project, use:

```sh
pnpm exec turbo run test
```

This command runs every test across all projects in the repository.

### Running Tests for Specific Projects

If you need to run tests for a specific project, use:

```sh
pnpm --filter PROJECT-NAME run test
```

Replace `PROJECT-NAME` with the actual package name (for example `@module-federation/runtime-core`).

### Running Impacted Tests

To run tests only for the projects affected by recent changes, use:

```sh
pnpm run ci:local --only=build-and-test
```

This command ensures that only relevant tests are executed, saving time and resources.

### Cypress End-to-End Tests

Install Chrome locally. Cypress projects use `defaultBrowser: 'chrome'`, matching CI; an explicit `--browser` argument can select another installed [supported browser](https://docs.cypress.io/app/references/launching-browsers). After installing dependencies, install the binary with the repository's pinned Cypress CLI:

```sh
pnpm exec cypress install
```

Run the existing local CI jobs from the repository root to build the required packages, start the demo apps, and execute their tests:

```sh
pnpm run ci:local --only=e2e-runtime
pnpm run ci:local --only=e2e-router
```

Cypress uses its default origin isolation. Each test's first `cy.visit()` establishes its origin, so standalone remote tests can start on their own localhost port. Use [`cy.origin()`](https://docs.cypress.io/app/guides/cross-origin-testing) when the same test navigates to another origin and interacts with that page. Loading federated scripts from another port does not require it.

For optional [Cypress Cloud recording](https://docs.cypress.io/app/continuous-integration/overview#Record-Key), provide `CYPRESS_RECORD_KEY` through the shell environment or CI secrets and pass `--record` to `cypress run`. Keep the key out of package scripts and Cypress configuration files.

### Enhanced (packages/enhanced) Test Suites

The enhanced package uses Vitest with a custom runner that compiles webpack config cases and then executes their bundles in an isolated VM context.

- Run all enhanced tests

```sh
pnpm --filter @module-federation/enhanced run test
```

- Run a single enhanced case (by directory name)

```sh
# Example: only run the container/0-container-full case
npx vitest -c packages/enhanced/vitest.config.ts -t "0-container-full should compile"

# Or target a specific test file and group
npx vitest -c packages/enhanced/vitest.config.ts packages/enhanced/test/ConfigTestCases.basictest.vitest.ts -t "0-container-full should compile"
npx vitest -c packages/enhanced/vitest.config.ts packages/enhanced/test/ConfigTestCases.embedruntime.vitest.ts -t "0-container-full should compile"
```

- Notes
  - Filters match the top-level test names created by the runner (e.g., `<case-name> should compile`).
  - Case-internal exported tests (the `it(...)` inside a case’s `index.js`) are aggregated and executed within that top-level test. Use the `-t` filter on the top-level name to run only that case.


## Submitting Changes

### Add a Changeset

Universe is using [Changesets](https://github.com/changesets/changesets) to manage the versioning and changelogs.

If you've changed some packages, you need add a new changeset for the changes. Please run `changeset` command to select the changed packages and add the changeset info.

```sh
pnpm run changeset
```

![image](https://github.com/module-federation/core/assets/27547179/15505abf-8b0b-450f-b2d0-ffdc52e710a4)


### Committing your Changes

Commit your changes to your forked repo, and [create a pull request](https://help.github.com/articles/creating-a-pull-request/).

### Format of PR titles

The format of PR titles follow Conventional Commits.

An example:

```
feat(plugin-swc): Add `xxx` config
^    ^    ^
|    |    |__ Subject
|    |_______ Scope
|____________ Type
```

## Releasing

Maintainers publish through the [Release workflow](https://github.com/module-federation/core/actions/workflows/release.yml). The npm environment requires reviewer approval for both channels. Before dispatching, check the workflow history and npm versions for the intended source so you do not duplicate a release.

### Stable release (`latest`)

1. Start from current `main` and record the source commit.

   ```sh
   git switch main
   git pull --ff-only origin main
   git rev-parse HEAD
   ```

2. Run the [Release Pull Request workflow](https://github.com/module-federation/core/actions/workflows/release-pull-request.yml) on `main` with `version: latest`. It uses Changesets to consume pending changesets, update package versions and changelogs, and open a release PR against `main`.

   If the workflow cannot create the branch or PR, first check whether it already created either. To generate the same version changes locally, use Node.js 24 and the pnpm version pinned in `package.json`. From the repository root, create a release branch and run:

   ```sh
   git switch -c release-vX.Y.Z
   pnpm install --frozen-lockfile --ignore-scripts
   pnpm exec turbo run build --filter=@changesets/assemble-release-plan
   pnpm changeset version
   ```

   Replace `X.Y.Z` with the planned release version. Review the generated manifests, changelogs, and consumed changesets. Confirm the runtime version in `packages/runtime/package.json`, then commit the generated changes, push the branch, and open the release PR against `main`.

3. Once the release PR is ready, dispatch **Release** with `version: latest`, `package: all`, and the release PR's branch in the **branch** input. This input determines which commit gets published. Leave `previous_tag` empty for GitHub's automatic release-note baseline. Keep the release branch at the reviewed commit while the run awaits approval. The workflow builds the packages, prepares the browser extension ZIP, and publishes the versions already committed to the branch.
4. After the run succeeds, compare the version and commit in its summary with the release PR head and check npm:

   ```sh
   npm view @module-federation/runtime@latest version
   npm view @module-federation/runtime@X.Y.Z dist.integrity
   ```

   Check the other packages listed in the publish logs the same way, then merge the release PR.
5. Open the GitHub Release draft linked in the workflow summary. Confirm that its target is the published commit, review the generated notes, and verify that `module-federation-devtools-browser.zip` is attached. Publish the draft and verify that `vX.Y.Z` points to the commit recorded in the workflow summary.

If npm publication succeeds and the **Prepare GitHub Release draft** job fails, rerun **failed jobs only** within the artifact's 30-day retention period. Matching drafts and attachments are reused. Investigate any conflicting draft, tag, or asset before retrying.

Merge workflow changes to `main` before cutting the release branch. The draft job uses `GITHUB_TOKEN` with `contents: write`. If a release target must change workflow files relative to the default branch, GitHub may require a GitHub App installation token with `Workflows: write`. See [GitHub's release API permissions](https://docs.github.com/en/rest/releases/releases#create-a-release).

### Canary release (`next`)

1. Push the source branch with its pending changesets. Dispatch **Release** with `version: next`, `package: all`, and that branch in the **branch** input.
2. After npm environment approval, Actions runs Changesets in snapshot mode using the sanitized branch name and publishes the resulting packages under npm's `next` dist-tag. Snapshot versions are generated inside the run. A preview needs no local version commit, release PR, GitHub Release draft, or browser extension ZIP.
3. Compare the version and source commit in the workflow summary with the intended source. Check the npm dist-tag and the exact version from the summary:

   ```sh
   npm view @module-federation/runtime@next version
   npm view @module-federation/runtime@SNAPSHOT_VERSION dist.integrity
   ```

   Replace `SNAPSHOT_VERSION` with the version from the run. A later preview can move `next`, so use the exact version to verify a specific run.
