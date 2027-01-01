# 13. Cache package design

Date: 2027-01-01
Status: Accepted

## Context

Several OGP products have written their own Redis cache helpers. Two
approaches among them shaped this package.

The first keeps a registry that maps each cache entity to an ordered tuple
of attribute names. A key is built from a record of those attributes, and a
partial record becomes a wildcard pattern for invalidation. Keys are typed,
but values are plain strings that callers parse themselves.

The second defines entities with a phantom ID type and a read-through helper
that takes a key and a loader, with an optional callback that validates
entries whose shape has changed. Keys and values are typed separately, so
nothing ties an entity's key to the type stored under it.

Both fail open on Redis errors. Neither protects against a cache stampede:
when a popular entry expires, every request that arrives before the first
reload finishes runs the loader.

`@opengovsg/cache` combines the two approaches and adds stampede protection.
This ADR records the design decisions behind its API.

## Decision

### An entity fixes the key attributes and the value type together

`cache.define({ name, key, value, ttl })` returns an entity whose methods
take an ID with exactly the declared attributes and a value of the declared
type. `key` is an ordered tuple of attribute names, as in the first
approach, because an ordered tuple gives a deterministic key layout and lets
a partial ID map to a `MATCH` pattern. Methods live on the entity, not on
the cache, so a call site cannot pair one entity's key with another
entity's value.

A cache rejects a second entity with the same name. Two definitions that
shared a name would share keys while possibly disagreeing on the value type.

### `value` is a Standard Schema or an explicit `unchecked<T>()`

A type parameter alone would be a promise the compiler cannot check, since
Redis may hold entries written by an older release. `value` therefore takes
either a [Standard Schema](https://standardschema.dev), against which every
value read from Redis is validated, or `unchecked<T>()`, which declares the
type and makes the absence of validation visible at the definition.

The Standard Schema interface is declared inline, which the specification
encourages, so the package has no runtime dependency and works with zod,
Valibot and ArkType. A value that fails validation is logged and treated as
a miss, so it is reloaded and overwritten.

Using one field for both also sidesteps a TypeScript limitation: `K` must be
inferred from `key` while `V` is given explicitly, and TypeScript cannot
infer some type arguments while accepting others.

### Probabilistic early expiration, computed by the caller

`wrap` implements XFetch (Vattani, Chierichetti and Lowenstein, 2015).
Each entry is stored in an envelope with its expiry time and the duration of
its last load. A read refreshes early when
`now - loadDuration * beta * ln(random()) >= expiresAt`.

The alternatives considered were:

- **A lock in Redis**, where one caller reloads and the rest wait or serve
  stale data. It needs extra round trips, a lock timeout to tune, and a
  policy for callers that lose the race.
- **Stale-while-revalidate with a background refresh**. It needs a second,
  longer TTL, and leaves a promise running after the request that started
  it has returned, which is unreliable on serverless platforms.

XFetch needs neither coordination nor extra Redis commands, and is optimal
among strategies that do not coordinate. The refreshing caller waits for the
loader, as in the paper. If that loader fails, the entry has not expired
yet, so `wrap` logs a warning and returns it.

`beta` defaults to `1`, is configurable per entity, and `0` disables early
refresh.

### Concurrent loads in one process are shared

XFetch spreads refreshes of an entry that exists. It does nothing for a cold
miss, where every concurrent caller finds nothing. `wrap` keeps a map of
loads in progress by key, so callers in one process share one load. Cold
misses across replicas still load once per replica, which is bounded by the
number of replicas.

A load that is in progress when the entry is deleted still writes its result
afterwards. Closing that race needs versioned entries or a lock, and is left
to a future ADR. The README tells callers to commit before invalidating.

### Reads and writes fail open, deletions fail loudly

A cache must not take the app down with Redis. `get` returns `undefined`,
`set` does nothing and `wrap` calls the loader when Redis fails, each
with a warning. When a read fails, `wrap` does not attempt the write.

`delete` and `invalidate` log an error and rethrow, unlike both approaches
above. A deletion that silently fails leaves a stale entry being
served for the rest of its TTL, and only the caller knows whether that is
acceptable.

While the client is connecting or reconnecting, ioredis queues commands
until the connection returns. Reads would then stall for the length of an
outage, so the cache checks `client.status` and skips Redis unless it is
`ready`, or `wait` for a `lazyConnect` client that connects on first use.

When no client is configured, the cache logs once at creation and caches
nothing, matching how `@opengovsg/rate-limit` treats a missing client.

### Keys are encoded and never logged

Keys are `<prefix>:<entity>:<values>`. The characters `:`, `*`, `?`, `[`,
`]`, `\` and `%` in an attribute value are percent-encoded. Without this,
`{ a: 'x:y', b: 'z' }` and `{ a: 'x', b: 'y:z' }` would collide, and a value
of `*` passed to `invalidate` would delete other callers' entries.

Log lines carry the prefix and entity name but not the key, which often
holds a user ID. This follows [ADR 0012](./0012-log-fallback-limiter-invocations.md).

### Partial invalidation uses `SCAN`

`invalidate` with a partial ID iterates `SCAN ... MATCH` and deletes each
page. The `KEYS` command would be simpler, but it blocks Redis for the whole
keyspace.
`SCAN` still takes time proportional to the size of the database, and covers
a single node, so Redis Cluster is not supported. Tag-based invalidation,
which would make this proportional to the number of matching entries, is
left to a future ADR.

### JSON by default, with a pluggable serializer

Entries are serialised with `JSON` so the package has no dependencies.
`serializer` accepts any `{ stringify, parse }` pair, such as superjson, for
values JSON cannot represent. `undefined` is never stored, because JSON
cannot distinguish it from a missing field. `null` is stored, so callers can
cache a negative result.

### Every entry expires, with an optional cache-wide default

An entry's `ttl` comes from the call, then the entity, then the cache's
default `ttl`. The package has no built-in default, because no single
duration suits both a feature-flag snapshot and a user profile, and a silent
default hides the decision. Defining an entity with no `ttl` on a cache with
no default throws at definition time, which is normally at startup. There
is no way to store an entry that never expires.

## Consequences

- A call site cannot read or write an entity with the wrong key shape or
  value type, and with a schema this also holds for data already in Redis.
- Early refresh adds no Redis commands. Each entry is a few dozen bytes
  larger for its envelope.
- Entries written before a change to the envelope format are treated as
  misses, so the format can change without a migration.
- The refreshing caller pays the loader's latency. Apps that need every
  read to be fast need background refresh, which this package does not
  provide.
- During a Redis outage every read reaches the loader. The package logs a
  warning per read and leaves alerting to the log platform.
- Apps on Redis Cluster cannot use the package.
