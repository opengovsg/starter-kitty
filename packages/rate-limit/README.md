# `@opengovsg/rate-limit`

Rate limiting for Node.js services, built on [rate-limiter-flexible](https://github.com/animir/node-rate-limiter-flexible).
Counters live in a Redis client that you pass in ([ioredis](https://github.com/redis/ioredis)), so every replica shares the same limits.
If Redis goes down, an in-memory limiter keeps enforcing a smaller fallback allowance.
Without a Redis client, the limiter runs in memory only.

The package reads no environment variables and does not depend on an HTTP framework.

## Install

```sh
pnpm add @opengovsg/rate-limit ioredis
```

`ioredis` (5 or 6) is an optional peer dependency.
Skip it if you only use the in-memory limiter.

## The two limiters

Most apps use both, in this order:

1. `createGlobalRateLimiter`, checked before authentication.
   It protects session, API key and OTP verification from unauthenticated floods.
   It is keyed by client IP and defaults to 100 points per second.
2. `createLocalRateLimiter`, checked once you know who the caller is.
   It is keyed by `actor` and `resource`, so one caller cannot use up an endpoint's capacity.
   It defaults to 50 points per 10 seconds, plus a burst of 20 points per 30 seconds.

For anything else, such as custom keys or throttling non-HTTP work like database writes, use `createRateLimiter` directly.

## Setup

Create the limiters once with your app's Redis client and export them:

```ts
// src/rate-limiters.ts
import { createGlobalRateLimiter, createLocalRateLimiter } from '@opengovsg/rate-limit'

import { logger } from '~/logger' // a system logger, for example from @opengovsg/logging
import { redis } from '~/redis' // your ioredis client

export const globalRateLimiter = createGlobalRateLimiter({ client: redis, logger })
export const localRateLimiter = createLocalRateLimiter({ client: redis, logger })
```

`logger` is any object with `warn` and `error` methods that take `{ message, context?, error? }`.
An `@opengovsg/logging` logger fits.

If you omit `client`, the limiter keeps counters in memory and allows only the `fallback` allowance, not the normal limits.
That works for tests and local development.
Don't use it in production, because each instance keeps its own counters and replicas don't share limits.

## Checking limits

```ts
// Before auth: per-IP protection.
await globalRateLimiter.check({ ip: req.ip })

// After auth: per-actor, per-resource quotas.
await localRateLimiter.check({
  actor: session.userId,
  // Use a route template or procedure name, never the raw URL.
  // Raw URLs give every parameter value its own counter.
  resource: 'bookings.create',
  // Optional. Errors logged during this check carry the request's identity.
  logger: req.log,
})
```

Your app must work out the client IP, because the right source depends on your trusted proxy setup.
Pass the same trusted value your app uses for request logging, and never read forwarding headers from untrusted clients.

`actor` is any ID you choose, such as a user ID or an API key ID.
The local limiter uses `actor` as given.
If you key anonymous traffic by client IP, pass it through `normalizeIp` first (see [How IPs are keyed](#how-ips-are-keyed)), or an IPv6 client can rotate through its /64 to get a fresh allowance per address.

`check` resolves with a `RateLimitInfo` when the request is allowed and throws `RateLimitExceededError` when the allowance is used up.
For any other error, such as an unexpected store failure, it calls `error` on the per-call `logger` (or the factory `logger` if none was passed) and rethrows.
Your app decides whether to fail open or closed.

### How IPs are keyed

The global limiter normalises IPs before using them as keys:

- IPv4 addresses and IPv4-mapped IPv6 addresses share one counter per IPv4 address.
- IPv6 addresses share one counter per /64 prefix, because one subscriber usually holds a whole /64 and could otherwise rotate through addresses.
- A value that is not a valid IP, including `null` and `undefined`, goes into a shared `unknown` counter, and the limiter logs an error so a broken IP lookup shows up in logs.

Pass `skipKeyNormalization: true` to `createGlobalRateLimiter` to use each IP string as given.
Do this only if your app already produces a trusted, canonical key.
`normalizeIp` is exported if you need the same keys elsewhere.

## Handling rejections

```ts
import { RateLimitExceededError } from '@opengovsg/rate-limit'

try {
  await localRateLimiter.check({ actor, resource })
} catch (error) {
  if (error instanceof RateLimitExceededError) {
    const headers = error.toHttpHeaders() // { 'Retry-After': '3' }
    return res.status(429).set(headers).json({ message: error.message })
  }
  throw error
}
```

`instanceof` only works when one copy of the package is loaded.
If a mixed ESM and CommonJS dependency tree loads two copies, check for `name`, `info` and `toHttpHeaders` on the error instead.

## Monitoring the fallback

While Redis is unavailable, the in-memory limiter handles every check at the `fallback` allowance.
Each of those checks calls `warn` on the factory `logger` with the message `"Fallback rate limiter triggered"` and the limiter's `prefix` in `context`.
Alert on the rate of this message to find services running on their fallback.

The warning always goes to the factory `logger`, even when a check passes its own `logger`.
It never includes the key, which may be an IP or a user ID.

If you omit `client`, the limiter logs one `error` at creation and does not log this warning on each check.

## Configuration

Every limiter accepts `overrides` with these fields.
The defaults below are for `createRateLimiter`:

| Field      | Default                        | Meaning                                                           |
| ---------- | ------------------------------ | ----------------------------------------------------------------- |
| `points`   | `50`                           | Points allowed per window                                         |
| `duration` | `10`                           | Window length in seconds                                          |
| `burst`    | `{ points: 20, duration: 30 }` | Extra short-term allowance, or `null` to turn bursting off        |
| `fallback` | `{ points: 5, duration: 1 }`   | In-memory allowance used while Redis is unavailable               |
| `prefix`   | `'api'`                        | Key prefix that separates this limiter's counters from the others |

`createGlobalRateLimiter` uses different defaults for every field:

| Field      | Default                       |
| ---------- | ----------------------------- |
| `points`   | `100`                         |
| `duration` | `1`                           |
| `burst`    | `null`                        |
| `fallback` | `{ points: 10, duration: 1 }` |
| `prefix`   | `'global'`                    |

`createLocalRateLimiter` changes only `prefix`, to `'local'`.

Configuration is fixed when you create a limiter.
A route that needs different limits gets its own limiter:

```ts
const reportRateLimiter = createLocalRateLimiter({
  client: redis,
  logger,
  overrides: {
    points: 5,
    duration: 60,
    burst: { points: 10, duration: 15 },
    fallback: { points: 5, duration: 60 },
  },
})
```

The fallback allowance is separate from the normal window.
Omit `fallback` to keep the factory's default, or pass both `points` and `duration`.

Every number is rounded down to an integer, and any value below 1 (or not a finite number) becomes 1.
The limiter logs a warning when it changes a value.

Redis keys start with `rate-limit:<prefix>:<points>:<duration>:` for the normal window and `rate-limit-burst:<prefix>:<points>:<duration>:<burstPoints>:<burstDuration>:` for bursts.
Because the window is part of the key, limiters with different windows never share a counter, even with the same prefix.
Changing a limiter's window starts its counters from zero.

## API reference

The generated API reference is on the [documentation site](https://kit.open.gov.sg/api/).
