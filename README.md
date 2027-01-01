# Starter Kitty

Starter Kitty is a set of safe-by-default packages for Node.js and TypeScript apps.
Each package handles a task that is easy to get subtly wrong, such as validating user-supplied URLs and paths, rate limiting, and structured audit logging.

## Packages

- [`@opengovsg/validators`](./packages/validators/): zod validators that block path traversal, open redirects, XSS and SSRF.
- [`@opengovsg/logging`](./packages/logging/): structured pino logging with a Datadog-aligned wire schema and typed audit events.
- [`@opengovsg/rate-limit`](./packages/rate-limit/): Redis-backed rate limiting with an in-memory fallback.
- [`@opengovsg/cache`](./packages/cache/): typed Redis caching that refreshes entries early to avoid cache stampedes.
- [`@opengovsg/testcontainers`](./packages/testcontainers/): Postgres and Redis test containers with Vitest wiring.

Each package's README covers installation and usage.
Examples and the generated API reference are on the [documentation site](https://kit.open.gov.sg/).

## Development

This repo is a pnpm and Turborepo monorepo that needs Node.js 20.19 or later.

```bash
pnpm install
pnpm build
pnpm test
pnpm lint
```

The `testcontainers`, `rate-limit` and `cache` test suites start Docker containers, so they need a running Docker daemon.

## Releasing

Releases use [Changesets](https://github.com/changesets/changesets).
Only public packages are published.
The private shared config packages (`eslint-config`, `prettier-config`) are skipped.

### Day-to-day flow

1. In any PR that changes a publishable package, add a changeset:

   ```bash
   pnpm changeset
   ```

   Pick the affected packages and the bump type (patch, minor or major), then commit the generated `.changeset/*.md` file with your code.

2. When the PR merges into `develop`, the Release workflow opens or updates a "Version Packages" PR.
   That PR applies the pending changesets, which bumps versions and updates each `CHANGELOG.md`.

3. Merging the "Version Packages" PR publishes the new versions to npm.
   Publishing uses npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) over OIDC, so the repo stores no npm token.

### Prerelease (beta) mode

Changesets [pre mode](https://github.com/changesets/changesets/blob/main/docs/prereleases.md) cuts prerelease versions such as `1.4.0-beta.0` instead of stable ones.
A committed `.changeset/pre.json` file turns pre mode on for the whole repo.
If that file exists with `"mode": "pre"`, the repo is in pre mode.

To enter pre mode, so that later releases become `-beta.N`:

```bash
pnpm changeset pre enter beta
git add .changeset/pre.json
git commit -m "chore: enter changesets pre mode"
```

To exit pre mode and return to stable releases:

```bash
pnpm changeset pre exit   # sets .changeset/pre.json to "exit" mode
git add .changeset/pre.json
git commit -m "chore: exit changesets pre mode"
```

Once the commit lands on `develop`, the next "Version Packages" PR picks up the change.
In pre mode it produces `-beta.N` versions published under the `beta` dist-tag.
After exiting it produces stable versions, for example `1.3.0-beta.3` becomes `1.4.0`, published under `latest`.

> [!NOTE]
> Use `pnpm changeset pre enter` and `pnpm changeset pre exit` rather than editing `pre.json` by hand.
> The switch affects every package, so agree on it with the team before flipping it.

### Snapshot releases

To publish a throwaway version for testing, run the Release workflow from the Actions tab with "Create snapshot release" checked.
Fill in "Packages to snapshot" to limit the release to specific packages.
Leave it empty to snapshot every package that has a pending changeset.

Snapshots are published as `0.0.0-snapshot-<timestamp>` under the `snapshot` dist-tag, never `latest`:

```bash
pnpm add @opengovsg/validators@snapshot
```

If the consuming repo sets a pnpm `minimumReleaseAge`, add `@opengovsg/*` to `minimumReleaseAgeExclude`.
A fresh snapshot is younger than any age threshold and will not resolve otherwise.
