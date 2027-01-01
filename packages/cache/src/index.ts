/**
 * A typed cache for Node.js services, stored in a Redis (`ioredis`) client
 * that you pass in.
 *
 * {@link createCache} returns a cache. {@link Cache.define} declares an
 * entity: the key attributes and value type of one kind of cached value, so
 * reads, writes and invalidation are checked by the compiler.
 *
 * {@link CacheEntity.getOrSet} reads through the cache and refreshes entries
 * probabilistically before they expire, so an expiring entry does not send
 * every caller to the source at once.
 *
 * @packageDocumentation
 */

export { createCache, unchecked } from './cache.js'
export type { StandardSchemaV1, StandardSchemaV1Result } from './standard-schema.js'
export type {
  Cache,
  CacheEntity,
  CacheEntityOptions,
  CacheId,
  CacheKeyValue,
  CacheValue,
  CacheWriteOptions,
  CreateCacheOptions,
  LiteralKey,
  Logger,
  RedisClient,
  Serializer,
  UncheckedValue,
} from './types.js'
