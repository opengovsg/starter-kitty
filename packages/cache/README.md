# `@opengovsg/cache`

A typed cache for Node.js services.
Values live in a Redis client that you pass in ([ioredis](https://github.com/redis/ioredis)), so every replica shares them.
You declare each kind of cached value once, and the compiler then checks its keys and values wherever you read, write or invalidate it.
Entries are refreshed probabilistically before they expire, so an expiring entry does not send every request to your database at once.

The package reads no environment variables and has no runtime dependencies.

## Install

```sh
pnpm add @opengovsg/cache ioredis
```

`ioredis` (5 or 6) is an optional peer dependency.

## Setup

Create one cache with your app's Redis client, then define an entity for each kind of value you cache:

```ts
// src/cache.ts
import { createCache, unchecked } from '@opengovsg/cache'
import { z } from 'zod'

import { logger } from '~/logger' // a system logger, for example from @opengovsg/logging
import { redis } from '~/redis' // your ioredis client

const cache = createCache({ client: redis, logger })

export const userCache = cache.define({
  name: 'user',
  key: ['orgId', 'userId'],
  value: z.object({ id: z.string(), name: z.string() }),
  ttl: 300,
})

export const flagsCache = cache.define({
  name: 'feature-flags',
  key: [],
  value: unchecked<Record<string, boolean>>(),
  ttl: 60,
})
```

An entity has these fields:

| Field   | Meaning                                                                                                         |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| `name`  | Unique within the cache, and part of every key. Letters, digits, `_`, `.` and `-`.                              |
| `key`   | The ordered attribute names that identify one entry. Use `[]` for an entity with a single entry.                |
| `value` | The value type: a schema, or `unchecked<T>()`. See [Value types](#value-types).                                 |
| `ttl`   | Seconds an entry lives for. At least 1. Optional if the cache has a default. See [Expiry](#expiry).             |
| `beta`  | Optional. How eagerly entries are refreshed before they expire. See [Early refresh](#early-refresh). Default 1. |

### Expiry

Every entry expires. The `ttl` that applies is the first of these that is set:

1. The `ttl` passed to a single `set` or `wrap` call.
2. The entity's `ttl`.
3. The cache's default `ttl`, passed to `createCache`.

```ts
const cache = createCache({ client: redis, logger, ttl: 300 })

const userCache = cache.define({ name: 'user', key: ['userId'], value: userSchema }) // 300 seconds
const otpCache = cache.define({ name: 'otp', key: ['userId'], value: otpSchema, ttl: 60 }) // 60 seconds
```

The package has no built-in default.
Defining an entity without a `ttl` on a cache that has no default throws, so a forgotten `ttl` fails at startup and never produces an entry that lives forever.

### Logging

`logger` is any object with `warn` and `error` methods that take `{ message, context?, error? }`.
An `@opengovsg/logging` logger fits.
Log lines name the entity but never the key, because keys often hold user IDs.

## Reading and writing

Most code only needs `wrap`.
It returns the cached value, or calls your loader and caches the result:

```ts
const user = await userCache.wrap({ orgId, userId }, () => db.user.findUniqueOrThrow({ where: { id: userId } }))
```

The compiler rejects an ID with a missing or unknown attribute, and a loader that returns the wrong type.

The other methods:

```ts
await userCache.get({ orgId, userId }) // the value, or undefined on a miss
await userCache.set({ orgId, userId }, user)
await userCache.set({ orgId, userId }, user, { ttl: 30 }) // a ttl for this entry only
await userCache.delete({ orgId, userId })
userCache.key({ orgId, userId }) // 'cache:user:<orgId>:<userId>'
```

`null` is cached like any other value, so you can cache "not found".
`undefined` is never stored: a loader that returns `undefined` runs again on the next call.

Concurrent `wrap` calls for the same entry in one process share a single loader call.

## Invalidating

`invalidate` takes any subset of the key attributes and deletes every entry that matches:

```ts
await userCache.invalidate({ orgId, userId }) // one entry
await userCache.invalidate({ orgId }) // every user in the organisation
await userCache.invalidate() // every user
```

With every attribute given, it deletes one key.
Otherwise it walks the keyspace with `SCAN`, which takes time proportional to the number of keys in the Redis database.
Use partial invalidation for occasional events such as an admin action, not on a hot path.

`SCAN` covers one Redis node, and the client type is a single-node `Redis` client.
Redis Cluster is not supported.

A loader that is already running when you invalidate still writes its result afterwards.
If you invalidate after a write to your database, commit the write first, then invalidate.

## Value types

`value` decides what type the entity's values have, and whether values read from Redis are checked.

**A schema** validates every value read from Redis.
Any [Standard Schema](https://standardschema.dev) works, which includes zod, Valibot and ArkType.
A stored value that fails validation is logged and treated as a miss, then reloaded.
This matters when you deploy a release that changes a value's shape while entries written by the old release are still in Redis.

**`unchecked<T>()`** declares the type and trusts what is stored.
Use it when you have no schema.
When the shape of such a value changes, rename the entity (for example `user` to `user-v2`) so that the new release does not read old entries.

Values are stored as JSON by default, so a `Date` comes back as a string and a `Map` as `{}`.
A schema that converts on read, such as `z.coerce.date()`, restores them.
You can instead pass a serializer that preserves them:

```ts
import superjson from 'superjson'

const cache = createCache({ client: redis, logger, serializer: superjson })
```

## Early refresh

Without early refresh, a popular entry expires and every request that arrives before the first reload finishes runs the loader.
This is the thundering herd, or cache stampede.

`wrap` avoids it with probabilistic early expiration ([XFetch](https://cseweb.ucsd.edu/~avattani/papers/cache_stampede.pdf)).
Each entry records how long its loader took.
On each read of a cached entry, `wrap` refreshes it early if

```
now - loadDuration * beta * ln(random()) >= expiresAt
```

The chance is close to zero for most of an entry's life and rises steeply just before expiry.
Entries that are slow to load start refreshing earlier.
Because each call draws its own random number, one call usually refreshes the entry and restarts its TTL while the rest keep using the cached value.

The call that refreshes waits for the loader.
If the loader fails during an early refresh, `wrap` logs a warning and returns the value that is still cached.

`beta` tunes this per entity.
The default of `1` suits most cases, a higher value refreshes earlier, and `0` turns early refresh off.
Only `wrap` refreshes early.
An entry written with `set` records no load duration, so it is not refreshed early until a `wrap` reloads it.

## When Redis is unavailable

The cache never takes your app down with Redis.

- `get` returns `undefined`, `set` does nothing, and `wrap` calls the loader on every call.
  Each failure logs a warning.
  Your database then takes the full load, so alert on these warnings.
- While the client is connecting or reconnecting, the cache skips Redis instead of queueing commands behind the outage, and logs `"Cache bypassed because Redis is not ready"`.
- `delete` and `invalidate` log an error and throw.
  A deletion that silently fails leaves a stale entry being served until it expires, so your app decides what to do.

A Redis server that accepts connections but stops answering still blocks reads until ioredis gives up.
Set [`commandTimeout`](https://redis.github.io/ioredis/interfaces/CommonRedisOptions.html#commandTimeout) on your client to bound that wait.

If you omit `client`, nothing is cached and every `wrap` calls its loader.
The cache logs one error at creation.
That works for tests and local development.

## Keys

Keys have the form `<prefix>:<entity>:<attribute values in declared order>`.
The prefix defaults to `cache`.
Pass `prefix` to `createCache` to change it, for example when several apps share one Redis database.

Attribute values are strings or numbers.
The characters `:`, `*`, `?`, `[`, `]`, `\` and `%` in a value are percent-encoded, so a value can never spill into the next attribute or act as a wildcard during invalidation.

The order of `key` is part of the key layout.
Changing it, or renaming the entity, leaves the old entries to expire on their own.

## API reference

The generated API reference is on the [documentation site](https://kit.open.gov.sg/api/).
