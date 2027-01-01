# @opengovsg/cache

A typed cache stored in an injected Redis ([ioredis](https://github.com/redis/ioredis))
client. Each kind of cached value is declared once as an entity, so its keys
and values are checked by the compiler. Entries are refreshed probabilistically
before they expire, so an expiring entry does not send every request to the
source at once.

## Installation

```bash
npm i --save @opengovsg/cache ioredis
```

## Setup

Create one cache, injecting your app's Redis client, and define an entity for
each kind of value:

```javascript
// src/cache.ts
import { createCache, unchecked } from '@opengovsg/cache'
import { z } from 'zod'

// Recommended to use `@opengovsg/logging`.
import { logger } from '~/logger' // a base/system logger
import { redis } from '~/redis' // your ioredis client

const cache = createCache({ client: redis, logger })

// Values read from Redis are validated against the schema.
export const userCache = cache.define({
  name: 'user',
  key: ['orgId', 'userId'],
  value: z.object({ id: z.string(), name: z.string() }),
  ttl: 300, // seconds
})

// Without a schema, declare the type with `unchecked`.
export const flagsCache = cache.define({
  name: 'feature-flags',
  key: [],
  value: unchecked<Record<string, boolean>>(),
  ttl: 60,
})
```

Pass `ttl` to `createCache` to set a default for entities that do not set
their own:

```javascript
const cache = createCache({ client: redis, logger, ttl: 300 })

// Expires after the cache default of 300 seconds.
export const teamCache = cache.define({ name: 'team', key: ['teamId'], value: teamSchema })
```

An entity must get a `ttl` from one of the two. Defining one with neither
throws.

When `client` is omitted, nothing is cached and every loader runs. This is
suitable for tests and local development.

## Reading through the cache

```javascript
const user = await userCache.wrap({ orgId, userId }, () => db.user.findUniqueOrThrow({ where: { id: userId } }))

const flags = await flagsCache.wrap({}, () => loadFlags())
```

`wrap` returns the cached value, or calls the loader and caches its result.
Shortly before an entry expires, a call may refresh it early. The chance rises
as expiry nears and with how long the loader took last time, which spreads
refreshes out instead of letting every caller reload at the moment of expiry.
Tune this per entity with `beta`, or pass `beta: 0` to turn it off.

A missing attribute, an unknown attribute, or a loader that returns the wrong
type is a compile error:

```javascript
await userCache.wrap({ orgId }, loadUser) // error: userId is missing
await userCache.set({ orgId, userId }, { id: 1 }) // error: not a user
```

## Reading and writing directly

```javascript
const cached = await userCache.get({ orgId, userId }) // undefined on a miss
await userCache.set({ orgId, userId }, user)
await userCache.set({ orgId, userId }, user, { ttl: 30 })
```

## Invalidating

```javascript
await userCache.delete({ orgId, userId }) // one entry
await userCache.invalidate({ orgId }) // every user in the organisation
await userCache.invalidate() // every user
```

Invalidating by a subset of the key attributes scans the Redis keyspace, so
keep it off hot paths.

`delete` and `invalidate` throw when Redis fails, because a missed deletion
leaves a stale entry being served. Reads and writes never throw for a Redis
failure: they log a warning and fall back to the loader.
