import type { Redis } from 'ioredis'

import type { StandardSchemaV1 } from './standard-schema.js'

/**
 * The subset of a structured logger this package needs.
 *
 * Any logger whose `warn`/`error` accept `{ message, context?, error? }`
 * satisfies it, including the logger from `@opengovsg/logging`.
 *
 * @public
 */
export interface Logger {
  warn(input: { message: string; context?: Record<string, unknown>; error?: unknown }): void
  error(input: { message: string; context?: Record<string, unknown>; error?: unknown }): void
}

/**
 * The `ioredis` client that stores cached values.
 *
 * @public
 */
export type RedisClient = Redis

/**
 * Converts cached entries to and from the string stored in Redis.
 *
 * The default is `JSON`. Pass a serializer such as `superjson` to round-trip
 * values JSON cannot represent, such as `Date`, `Map`, `Set` and `bigint`.
 *
 * @public
 */
export interface Serializer {
  stringify(value: unknown): string
  parse(text: string): unknown
}

/**
 * Options for creating a cache.
 *
 * @public
 */
export interface CreateCacheOptions {
  /**
   * The Redis client that stores cached values. When absent or `null`,
   * nothing is cached: reads miss, writes are skipped and
   * {@link CacheEntity.wrap | wrap} calls its loader every time.
   */
  client?: RedisClient | null
  /**
   * Logger receiving configuration problems and runtime failures, such as a
   * Redis error or a cached value that fails validation. Log lines name the
   * entity but never the key, which may hold personal data.
   */
  logger: Logger
  /**
   * Namespace that every key of this cache starts with. Letters, digits,
   * `_`, `.`, `-` and `:` only.
   *
   * @defaultValue `'cache'`
   */
  prefix?: string
  /**
   * Converts entries to and from the string stored in Redis.
   *
   * @defaultValue `JSON`
   */
  serializer?: Serializer
  /**
   * Seconds an entry lives for, for entities that do not set their own
   * `ttl`. At least 1; fractions are rounded down. There is no built-in
   * default: without this, every entity must set a `ttl`.
   */
  ttl?: number
}

/**
 * A value an entity's key attribute can take.
 *
 * @public
 */
export type CacheKeyValue = string | number

/**
 * The identifier of one cached entry: a value for every key attribute of its
 * entity.
 *
 * @public
 */
export type CacheId<K extends string> = { readonly [P in K]: CacheKeyValue }

declare const uncheckedBrand: unique symbol

/**
 * Declares an entity's value type without validating what is read from Redis.
 * Created with {@link unchecked}.
 *
 * @public
 */
export interface UncheckedValue<V> {
  readonly [uncheckedBrand]: V
}

/**
 * How an entity declares the type of its values: a
 * {@link StandardSchemaV1 | Standard Schema} that every value read from Redis
 * is validated against, or {@link unchecked} to trust what is stored.
 *
 * @public
 */
export type CacheValue<V> = StandardSchemaV1<V> | UncheckedValue<V>

/**
 * Resolves to `K` when every key attribute is a distinct string literal, and
 * to an error message otherwise.
 *
 * @public
 */
export type LiteralKey<K extends readonly string[]> = string extends K[number]
  ? 'key attributes must be string literals, for example ["orgId", "userId"]'
  : K

/**
 * The definition of a cache entity.
 *
 * @public
 */
export interface CacheEntityOptions<K extends readonly string[], V> {
  /**
   * The entity's name, unique within its cache. It becomes part of every key.
   * Letters, digits, `_`, `.` and `-` only.
   */
  name: string
  /**
   * The ordered attribute names that identify one entry, such as
   * `['orgId', 'userId']`. Use `[]` for an entity with a single entry.
   *
   * The order fixes the key layout, so changing it orphans existing entries.
   */
  key: LiteralKey<K>
  /**
   * The type of the entity's values: a Standard Schema, such as a zod
   * schema, or {@link unchecked}.
   */
  value: CacheValue<V>
  /**
   * Seconds an entry lives for. At least 1; fractions are rounded down.
   *
   * Optional when the cache has a default {@link CreateCacheOptions.ttl | ttl}.
   * Defining an entity with neither throws.
   */
  ttl?: number
  /**
   * How eagerly {@link CacheEntity.wrap | wrap} refreshes an entry
   * before it expires. `1` is the standard setting. Higher values refresh
   * earlier, and `0` turns early refresh off.
   *
   * @defaultValue `1`
   */
  beta?: number
}

/**
 * Per-call options for writing an entry.
 *
 * @public
 */
export interface CacheWriteOptions {
  /** Seconds this entry lives for, in place of the entity's `ttl`. */
  ttl?: number
}

/**
 * A group of cached entries that share a key layout and a value type.
 *
 * @public
 */
export interface CacheEntity<K extends string, V> {
  /** The entity's name. */
  readonly name: string
  /**
   * Reads an entry. Resolves with `undefined` on a miss, when the stored
   * value fails validation, and when Redis cannot be reached.
   */
  get(id: CacheId<K>): Promise<V | undefined>
  /**
   * Writes an entry. A Redis failure is logged and does not throw.
   * `undefined` is never stored.
   */
  set(id: CacheId<K>, value: V, options?: CacheWriteOptions): Promise<void>
  /**
   * Reads an entry, calling `load` and storing its result on a miss.
   *
   * Shortly before an entry expires, a call may refresh it early, with a
   * probability that rises as expiry nears and with how long `load` took
   * last time. This spreads refreshes out so that an expiring entry does not
   * send every caller to `load` at once. If an early refresh fails, the
   * entry that is still cached is returned.
   *
   * Concurrent calls for the same entry in one process share one `load`.
   * When Redis cannot be reached, `load` runs on every call.
   */
  wrap(id: CacheId<K>, load: () => V | Promise<V>, options?: CacheWriteOptions): Promise<V>
  /**
   * Deletes one entry. Throws if Redis fails, because a missed deletion
   * leaves a stale entry being served.
   */
  delete(id: CacheId<K>): Promise<void>
  /**
   * Deletes every entry that matches the given attributes, or every entry of
   * the entity when called with none. Throws if Redis fails.
   *
   * With every attribute given this deletes one key. Otherwise it scans the
   * keyspace, which takes time proportional to the size of the database.
   */
  invalidate(id?: Partial<CacheId<K>>): Promise<void>
  /** The Redis key an entry is stored under. */
  key(id: CacheId<K>): string
}

/**
 * A cache: a factory for typed {@link CacheEntity | entities} that share a
 * Redis client and a key prefix.
 *
 * @public
 */
export interface Cache {
  /**
   * Defines an entity. Throws if the definition is invalid or the name is
   * already taken in this cache.
   */
  define<const K extends readonly string[], V>(options: CacheEntityOptions<K, V>): CacheEntity<K[number], V>
}
