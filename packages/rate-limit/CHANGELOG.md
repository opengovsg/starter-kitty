# @opengovsg/rate-limit

## 0.1.2

### Patch Changes

- [#113](https://github.com/opengovsg/starter-kitty/pull/113) [`a5196cd`](https://github.com/opengovsg/starter-kitty/commit/a5196cddb87788b386208750b79c2ced06bae283) Thanks [@karrui](https://github.com/karrui)! - fix(rate-limit): isolate limiter windows sharing a prefix

  - Redis keys now include the window: `rate-limit:<prefix>:<points>:<duration>:` and `rate-limit-burst:<prefix>:<points>:<duration>:<burstPoints>:<burstDuration>:`. Before this, two limiters from the same factory with no explicit `prefix` shared one counter, so the shorter window kept resetting the stricter one. Existing counters start fresh after the upgrade.
  - The docs now say to pass a client IP actor through `normalizeIp` before calling the local limiter, so IPv6 clients cannot rotate through their /64 to get a fresh allowance per address.

## 0.1.1

### Patch Changes

- [#112](https://github.com/opengovsg/starter-kitty/pull/112) [`5375292`](https://github.com/opengovsg/starter-kitty/commit/53752923d9a66b444154c93f4db8eeb6f0c84a65) Thanks [@dextertanyj](https://github.com/dextertanyj)! - feat(rate-limit): accept ioredis 6 as a peer dependency

  The optional `ioredis` peer range is now `^5.0.0 || ^6.0.0`, so apps on ioredis 6 no longer get a peer dependency warning. ioredis 5 clients keep working as before.

  ioredis 6 needs Node.js 20 or newer and speaks RESP3 by default. The limiter's counters behave the same on either protocol.

- [#106](https://github.com/opengovsg/starter-kitty/pull/106) [`db5d177`](https://github.com/opengovsg/starter-kitty/commit/db5d177d37c7000abb72090719e29807e80991ad) Thanks [@dextertanyj](https://github.com/dextertanyj)! - feat(rate-limit): log every insurance-limiter invocation

  The in-memory fallback limiter now logs a warn line, `"Fallback rate limiter triggered"`, on every call when it acts as insurance behind a Redis-backed window. Those calls only happen during a Redis outage, so you can alert on them.

  When no `client` is configured, the fallback is the sole limiter and runs on every request in normal operation, for example in local development or tests without Redis. It keeps the single `logger.error` at creation and does not log per call. See [ADR 0012](https://github.com/opengovsg/starter-kitty/blob/develop/docs/adr/0012-log-fallback-limiter-invocations.md) for the rationale.

## 0.1.0

### Minor Changes

- [#98](https://github.com/opengovsg/starter-kitty/pull/98) [`33d6390`](https://github.com/opengovsg/starter-kitty/commit/33d6390ffca8d84cb6ded756883dba5065378736) Thanks [@dextertanyj](https://github.com/dextertanyj)! - feat(rate-limit): allow custom rate limiter fallback values

  The in-memory limiter used as insurance during a Redis outage, and as the sole limiter when no `client` is configured, now enforces a fixed fallback allowance (5 points/second, 10 for `createGlobalRateLimiter`) instead of the primary `points`/`duration`, and grants nothing extra from burst while running off memory.

  A new `overrides.fallback` setting overrides the default. See [ADR 0010](https://github.com/opengovsg/starter-kitty/blob/develop/docs/adr/0010-clamp-insurance-limiter-fallback.md) for the rationale.

  Creating a limiter with no Redis client is now reported to `logger.error` instead of `logger.warn`, since enforcement in that mode is degraded. This makes it alertable distinctly from routine configuration warnings such as a clamped rate-limit value, which still go to `warn`.

- [#88](https://github.com/opengovsg/starter-kitty/pull/88) [`cd6847e`](https://github.com/opengovsg/starter-kitty/commit/cd6847e66eb62f559286fc265ddbc6628a43fc27) Thanks [@dextertanyj](https://github.com/dextertanyj)! - Initial release: a framework-agnostic rate-limiting core built on rate-limiter-flexible.

  - `createGlobalRateLimiter`: pre-authentication limiter keyed purely by client IP, shielding the infrastructure that authentication itself hits.
  - `createLocalRateLimiter`: per-actor, per-resource quotas for identified traffic.
  - `createRateLimiter`: the underlying core, an injected ioredis client with in-memory insurance/fallback and a steady window composed with an optional burst allowance.
  - `RateLimitExceededError`, with a `toHttpHeaders()` method for the `Retry-After` header.
