# `@opengovsg/testcontainers`

Start Docker containers for integration and e2e tests from plain config objects, on top of [testcontainers](https://node.testcontainers.org/).
The package has Postgres and Redis presets, connection-string helpers, and a Vitest `globalSetup` that passes container details to your test files.

The package starts real containers, so every machine that runs the tests, including CI, needs a running Docker daemon.
If your Docker socket is in a non-standard location, set `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE` and any other testcontainers daemon variables before the containers start, for example at the top of your `globalSetup` module.
testcontainers reads them when it first creates its Docker client.

## Install

```sh
pnpm add -D @opengovsg/testcontainers testcontainers zod
```

`testcontainers` (10, 11 or 12) and `zod` (`^3.25.0 || ^4.0.0`) are peer dependencies, so the package uses your app's copies.
`vitest` (`^4.1.0 || ^5.0.0`) is an optional peer dependency, needed only for the `/vitest` subpath.
The package is ESM-only.
Import it from ESM code or an ESM-aware bundler or test runner such as Vitest or Next.js.

## Quickstart with presets

Start Postgres and Redis, then build connection strings from the started containers.

```ts
import { getPostgresConnectionString, getRedisUrl, postgres, redis, setup, teardown } from '@opengovsg/testcontainers'

const containers = await setup([postgres(), redis()])
const [pg, cache] = containers

const databaseUrl = getPostgresConnectionString(pg) // postgresql://root:root@host:port/test?sslmode=disable
const redisUrl = getRedisUrl(cache) // redis://host:port

// ... run your tests against those URLs ...

await teardown(containers)
```

The `postgres()` preset is `postgres:latest` on container port 5432 with `POSTGRES_DB=test` / `POSTGRES_USER=root` / `POSTGRES_PASSWORD=root`.
The `redis()` preset is `redis` on container port 6379.
Both wait on their port before `setup` resolves.
By default each container gets a random host port.
Read the mapped port with `getMappedPort(container, 5432)`, or use the connection-string helpers, which read it for you.

Presets take overrides.
`environment` merges key by key, so overriding one variable keeps the preset's other variables.
Every other key replaces the preset's value.

```ts
postgres({ image: 'postgres:16-alpine', environment: { POSTGRES_DB: 'app' } })
```

## Custom image config

For an image with no preset, write a `ContainerConfiguration` yourself.

```ts
import { setup, type ContainerConfiguration } from '@opengovsg/testcontainers'

const mockpass: ContainerConfiguration = {
  name: 'mockpass',
  image: 'opengovsg/mockpass:4.6.8',
  ports: [5156],
  environment: { SHOW_LOGIN_PAGE: 'true', MOCKPASS_NRIC: 'S8979373D' },
  wait: { type: 'LOG', message: 'MockPass listening on' },
}

await setup([mockpass])
```

A configuration takes these keys:

- `name`, which keys the container in the Vitest context and is its network alias when you pass `setup` a network.
- `image`.
- `ports`, as container port numbers or `{ container, host }` pairs that pin a host port.
- `environment`, `command` and `extraHosts`.
- `reuse`, which reuses a running container with the same configuration.
- `wait`, which sets how `setup` decides the container is ready.

`wait` is one of three strategies:

- `{ type: 'PORT', timeout? }` waits until the exposed ports accept connections.
- `{ type: 'LOG', message, times?, timeout? }` waits until a log line containing `message` appears `times` times (default 1).
- `{ type: 'HEALTHCHECK', timeout? }` waits until the image's Docker healthcheck passes.

`timeout` is the startup timeout in milliseconds (default 60000).
If you build configuration at runtime, validate it with the exported `containerConfigurationSchema`.
The schema drops unknown keys without an error, so a testcontainers option this package does not support is ignored.

## Vitest globalSetup wiring

Start the containers once per test run in a Vitest `globalSetup` file.
`createGlobalSetup` passes their connection details to test files through Vitest's provided context.

```ts
// tests/global-setup.ts
import { postgres, redis } from '@opengovsg/testcontainers'
import { createGlobalSetup } from '@opengovsg/testcontainers/vitest'

export default createGlobalSetup([postgres(), redis()])
```

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: ['./tests/global-setup.ts'],
  },
})
```

`createGlobalSetup` starts the containers, calls `project.provide('testcontainers', ...)`, and returns a teardown function that Vitest runs after the suite.
In a test file, read the container details, keyed by container name, with Vitest's `inject`:

```ts
// tests/db.test.ts
import { getPostgresConnectionString } from '@opengovsg/testcontainers'
import { inject } from 'vitest'

const { postgres } = inject('testcontainers')
const databaseUrl = getPostgresConnectionString(postgres)
```

Importing `/vitest` adds the `testcontainers` key to Vitest's `ProvidedContext` type, so `inject('testcontainers')` is typed.
The value holds each container's host, mapped ports and configuration, but not the live `StartedTestContainer`.
That is enough to connect, and your app still creates its own Prisma or Redis client.

## Redis worker isolation

Vitest runs test files in parallel workers.
To keep workers from overwriting each other's Redis data, give each worker its own Redis logical database.
Start Redis with enough databases, then have each worker `select` its own index.

```ts
// tests/global-setup.ts
export default createGlobalSetup([redis({ databases: 256 })])
```

```ts
// tests/setup.ts (per-file setup, e.g. via test.setupFiles)
import { getRedisUrl } from '@opengovsg/testcontainers'
import { getWorkerDatabaseIndex } from '@opengovsg/testcontainers/vitest'
import { createClient } from 'redis'
import { inject } from 'vitest'

const { redis } = inject('testcontainers')
const client = createClient({ url: getRedisUrl(redis) })
await client.connect()
await client.select(getWorkerDatabaseIndex(256)) // VITEST_POOL_ID % 256

beforeEach(() => client.flushDb()) // clean slate per test, scoped to this worker's DB
```

`getWorkerDatabaseIndex(databases = 16)` returns `VITEST_POOL_ID % databases`.
It only computes the index, and your app makes the `select` and `flushDb` calls, so it works with any Redis client.
Nothing checks that its `databases` argument matches the `redis({ databases })` you started, so define the count once as a shared constant.

## E2E fixed-port pattern

In Playwright e2e suites, the app under test must reach the containers at a known URL, so random host ports do not work.
Pin fixed host ports and set `reuse: true`, so reruns reuse the running containers instead of failing to bind the same port.

```ts
// tests/e2e/setup/containers.ts
import { postgres, redis, setup } from '@opengovsg/testcontainers'

const PG_HOST_PORT = 64322
const REDIS_HOST_PORT = 63800

export const startContainers = () =>
  setup([
    postgres({ ports: [{ container: 5432, host: PG_HOST_PORT }], reuse: true }),
    redis({ ports: [{ container: 6379, host: REDIS_HOST_PORT }], reuse: true }),
  ])
```

Point the app's `DATABASE_URL` and cache config at those ports.
Don't call `teardown` here.
Ryuk, the testcontainers cleanup container, removes them when the process exits.
Give each suite that runs at the same time its own host ports.

### Running commands inside a container

`setup()` returns the started containers, each with its live `StartedTestContainer` on `.container`.
Keep that return value.
You need the live container for e2e teardown and for commands run inside the container with its `exec` method, such as `pg_dump` and `pg_restore` for database snapshots.
`inject('testcontainers')` does not include it.

A command inside the container must connect to Postgres or Redis on the container's own port, not the mapped host port.
Pass `internal: true` to the connection-string helpers to get that address:

```ts
import { getPostgresConnectionString } from '@opengovsg/testcontainers'

const [pg] = await startContainers()
const internalUrl = getPostgresConnectionString(pg, { internal: true }) // postgresql://root:root@localhost:5432/test?sslmode=disable
// then run pg_dump inside the container via pg.container's argv-array exec, e.g. ['pg_dump', internalUrl, '-f', '/tmp/snapshot.sql']
```

`getRedisUrl(container, { internal: true })` does the same for Redis (`redis://localhost:6379`).

## Extending `createGlobalSetup` with your own global setup

Most suites need their own global setup as well, such as running migrations, seeding data, or providing more test context.
There are three ways to add it.
In all three, code that reads the provided context must run after the containers have started.

### 1. Separate globalSetup entry (recommended)

Vitest accepts an array of `globalSetup` files.
Put the container setup first and yours after it.
Vitest runs setup in array order and teardown in reverse, so the containers start first and stop last.

```ts
// vitest.config.ts
export default defineConfig({
  test: {
    globalSetup: [
      './tests/global-setup.ts', // starts the containers
      './tests/migrate.ts', // reads the provided context and runs migrations
    ],
  },
})
```

Later entries receive the same project, so they can read the context directly:

```ts
// tests/migrate.ts
import type {} from '@opengovsg/testcontainers/vitest'
import type { TestProject } from 'vitest/node'

export default async (project: TestProject) => {
  const { postgres } = project.getProvidedContext().testcontainers
  await runMigrations(postgres)
}
```

### 2. Wrap it

`createGlobalSetup(...)` returns an ordinary setup function, so you can call it from your own setup in one file.

```ts
// tests/global-setup.ts
import { postgres } from '@opengovsg/testcontainers'
import { createGlobalSetup } from '@opengovsg/testcontainers/vitest'
import type { TestProject } from 'vitest/node'

const setupContainers = createGlobalSetup([postgres()])

export default async (project: TestProject) => {
  const stopContainers = await setupContainers(project) // start the containers first
  const { postgres } = project.getProvidedContext().testcontainers
  await runMigrations(postgres)
  return async () => {
    // undo your own setup here, then stop the containers last
    await stopContainers()
  }
}
```

### 3. Call the building blocks directly

`createGlobalSetup` only calls `setup`, `project.provide` and `teardown`.
Call them yourself to control the whole function.

```ts
import { postgres, setup, teardown } from '@opengovsg/testcontainers'
import type { ProvidedContainers } from '@opengovsg/testcontainers/vitest'
import type { TestProject } from 'vitest/node'

export default async (project: TestProject) => {
  const containers = await setup([postgres()])
  const [{ container: _handle, ...postgresInfo }] = containers
  project.provide('testcontainers', { postgres: postgresInfo } satisfies ProvidedContainers)
  // ... your own setup here ...
  return () => teardown(containers)
}
```

## API reference

The generated API reference is on the [documentation site](https://kit.open.gov.sg/api/).
It covers only the main entry.
The `/vitest` exports (`createGlobalSetup`, `ProvidedContainers`, `TESTCONTAINERS_CONTEXT_KEY` and `getWorkerDatabaseIndex`) are documented in this README and in their source comments.
