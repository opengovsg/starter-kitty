import { buildKey, buildPattern } from './key.js'
import type { StandardSchemaV1 } from './standard-schema.js'
import type {
  Cache,
  CacheEntity,
  CacheEntityOptions,
  CacheId,
  CacheValue,
  CacheWriteOptions,
  CreateCacheOptions,
  RedisClient,
  Serializer,
  UncheckedValue,
} from './types.js'

const DEFAULT_PREFIX = 'cache'
const DEFAULT_BETA = 1
const SCAN_COUNT = 100

const PREFIX_PATTERN = /^[\w.:-]+$/
const NAME_PATTERN = /^[\w.-]+$/

const UNCHECKED = Object.freeze({}) as UncheckedValue<never>

/**
 * Declares an entity's value type without validating what is read from
 * Redis.
 *
 * Use it when no schema is available. The type is then a promise the
 * compiler cannot check: an entry written by an older version of your app,
 * or by anything else that shares the key, is returned as it is. Prefer a
 * schema where the shape of a value can change between releases.
 *
 * @public
 */
export const unchecked = <V>(): UncheckedValue<V> => UNCHECKED

/**
 * What is stored in Redis for one entry. Field names are short because every
 * entry carries them.
 */
interface Envelope {
  /** The cached value. */
  v: unknown
  /** When the entry expires, in epoch milliseconds. */
  e: number
  /** How long the value took to load, in milliseconds. */
  d: number
}

const isEnvelope = (input: unknown): input is Envelope =>
  typeof input === 'object' &&
  input !== null &&
  'v' in input &&
  'e' in input &&
  'd' in input &&
  typeof input.e === 'number' &&
  typeof input.d === 'number'

const isSchema = <V>(value: CacheValue<V>): value is StandardSchemaV1<V> => '~standard' in value

const toTtl = (owner: string, ttl: number): number => {
  if (!Number.isFinite(ttl) || ttl < 1) {
    throw new RangeError(`${owner} needs a ttl of at least 1 second, but got ${ttl}`)
  }
  return Math.floor(ttl)
}

type ReadResult<V> =
  | { status: 'hit'; value: V; expiresAt: number; loadMs: number }
  | { status: 'miss' }
  /** Redis could not be read, so it should not be written to either. */
  | { status: 'unavailable' }

/**
 * Creates a cache backed by a Redis client that you pass in.
 *
 * Define one {@link CacheEntity | entity} per kind of cached value with
 * {@link Cache.define | define}. The entity fixes the key attributes and the
 * value type, so reads, writes and invalidation are checked by the compiler.
 *
 * @public
 */
export const createCache = (options: CreateCacheOptions): Cache => {
  const { logger } = options
  const client = options.client ?? null
  const prefix = options.prefix ?? DEFAULT_PREFIX
  const serializer: Serializer = options.serializer ?? JSON

  if (!PREFIX_PATTERN.test(prefix)) {
    throw new TypeError(`Cache prefix "${prefix}" may only contain letters, digits, "_", ".", "-" and ":"`)
  }
  const cacheTtl = options.ttl === undefined ? undefined : toTtl(`Cache "${prefix}"`, options.ttl)
  if (!client) {
    logger.error({ message: 'No Redis client configured, so nothing will be cached', context: { prefix } })
  }

  const names = new Set<string>()
  // Loads in progress, by Redis key, so concurrent callers share one.
  const inflight = new Map<string, Promise<unknown>>()

  /**
   * Returns the client when a command would be served promptly. A client
   * that is connecting or reconnecting queues commands until it is ready,
   * which would stall every caller for the length of an outage. `wait` is a
   * `lazyConnect` client that connects on its first command.
   */
  const usableClient = (entity: string): RedisClient | null => {
    if (!client) return null
    if (client.status === 'ready' || client.status === 'wait') return client
    logger.warn({ message: 'Cache bypassed because Redis is not ready', context: { prefix, entity } })
    return null
  }

  const define = <const K extends readonly string[], V>(
    definition: CacheEntityOptions<K, V>,
  ): CacheEntity<K[number], V> => {
    const { name, value: valueType } = definition
    // `LiteralKey` only narrows what callers may pass; at runtime it is the array.
    const attributes = definition.key as readonly string[]
    const beta = definition.beta ?? DEFAULT_BETA

    if (!NAME_PATTERN.test(name)) {
      throw new TypeError(`Cache entity name "${name}" may only contain letters, digits, "_", "." and "-"`)
    }
    if (names.has(name)) {
      throw new Error(`Cache entity "${name}" is already defined in this cache`)
    }
    if (new Set(attributes).size !== attributes.length) {
      throw new TypeError(`Cache entity "${name}" has a repeated key attribute`)
    }
    if (!Number.isFinite(beta) || beta < 0) {
      throw new RangeError(`Cache entity "${name}" needs a beta of 0 or more, but got ${beta}`)
    }
    const owner = `Cache entity "${name}"`
    const entityTtl = definition.ttl === undefined ? cacheTtl : toTtl(owner, definition.ttl)
    if (entityTtl === undefined) {
      throw new TypeError(`${owner} needs a ttl, because the cache has no default ttl`)
    }
    const defaultTtl = entityTtl
    names.add(name)

    const context = { prefix, entity: name }
    const keyOf = (id: CacheId<K[number]>) => buildKey(prefix, name, attributes, id)

    const validate = async (input: unknown): Promise<{ ok: true; value: V } | { ok: false }> => {
      // Without a schema the declared type is trusted.
      if (!isSchema(valueType)) return { ok: true, value: input as V }
      const result = await valueType['~standard'].validate(input)
      if (result.issues) {
        logger.warn({
          message: 'Cached value failed validation and was treated as a miss',
          context: { ...context, issues: result.issues.map(issue => issue.message) },
        })
        return { ok: false }
      }
      return { ok: true, value: result.value }
    }

    const read = async (redis: RedisClient, key: string): Promise<ReadResult<V>> => {
      let raw: string | null
      try {
        raw = await redis.get(key)
      } catch (error) {
        logger.warn({ message: 'Cache read failed', context, error })
        return { status: 'unavailable' }
      }
      if (raw === null) return { status: 'miss' }

      let envelope: unknown
      try {
        envelope = serializer.parse(raw)
      } catch (error) {
        logger.warn({ message: 'Cached value could not be parsed and was treated as a miss', context, error })
        return { status: 'miss' }
      }
      if (!isEnvelope(envelope)) {
        logger.warn({ message: 'Cached value has an unknown format and was treated as a miss', context })
        return { status: 'miss' }
      }

      const validated = await validate(envelope.v)
      if (!validated.ok) return { status: 'miss' }
      return { status: 'hit', value: validated.value, expiresAt: envelope.e, loadMs: envelope.d }
    }

    const write = async (redis: RedisClient, key: string, value: V, ttl: number, loadMs: number): Promise<void> => {
      // JSON has no `undefined`, so it could not be told apart from a miss.
      if (value === undefined) return
      const ttlMs = ttl * 1000
      try {
        const envelope: Envelope = { v: value, e: Date.now() + ttlMs, d: loadMs }
        await redis.set(key, serializer.stringify(envelope), 'PX', ttlMs)
      } catch (error) {
        logger.warn({ message: 'Cache write failed', context, error })
      }
    }

    /**
     * Probabilistic early expiration (XFetch, Vattani et al. 2015). The
     * random term is an exponentially distributed head start, scaled by how
     * long the value takes to load, so slow loads begin refreshing sooner
     * and callers rarely pick the same moment.
     */
    const isDueForRefresh = (expiresAt: number, loadMs: number): boolean => {
      if (beta === 0) return false
      // `Math.random()` can return 0, whose logarithm is -Infinity: refresh.
      return Date.now() - loadMs * beta * Math.log(Math.random()) >= expiresAt
    }

    const loadAndStore = (
      key: string,
      load: () => V | Promise<V>,
      ttl: number,
      redis: RedisClient | null,
    ): Promise<V> => {
      const existing = inflight.get(key)
      // Entries are keyed by entity, so a shared load always resolves to `V`.
      if (existing) return existing as Promise<V>

      const promise = (async () => {
        const startedAt = Date.now()
        const value = await load()
        if (redis) await write(redis, key, value, ttl, Date.now() - startedAt)
        return value
      })().finally(() => {
        inflight.delete(key)
      })
      inflight.set(key, promise)
      return promise
    }

    return {
      name,
      key: keyOf,

      async get(id) {
        const key = keyOf(id)
        const redis = usableClient(name)
        if (!redis) return undefined
        const result = await read(redis, key)
        return result.status === 'hit' ? result.value : undefined
      },

      async set(id, value, writeOptions?: CacheWriteOptions) {
        const key = keyOf(id)
        const ttl = writeOptions?.ttl === undefined ? defaultTtl : toTtl(owner, writeOptions.ttl)
        const redis = usableClient(name)
        if (!redis) return
        await write(redis, key, value, ttl, 0)
      },

      async wrap(id, load, writeOptions?: CacheWriteOptions) {
        const key = keyOf(id)
        const ttl = writeOptions?.ttl === undefined ? defaultTtl : toTtl(owner, writeOptions.ttl)
        const redis = usableClient(name)
        if (!redis) return loadAndStore(key, load, ttl, null)

        const cached = await read(redis, key)
        if (cached.status === 'unavailable') return loadAndStore(key, load, ttl, null)
        if (cached.status === 'miss') return loadAndStore(key, load, ttl, redis)
        if (!isDueForRefresh(cached.expiresAt, cached.loadMs)) return cached.value

        try {
          return await loadAndStore(key, load, ttl, redis)
        } catch (error) {
          // The entry has not expired yet, so a failed refresh costs nothing.
          logger.warn({ message: 'Early cache refresh failed, so the cached value was served', context, error })
          return cached.value
        }
      },

      async delete(id) {
        const key = keyOf(id)
        if (!client) return
        try {
          await client.del(key)
        } catch (error) {
          logger.error({ message: 'Cache delete failed', context, error })
          throw error
        }
      },

      async invalidate(id = {}) {
        const { pattern, exact } = buildPattern(prefix, name, attributes, id)
        if (!client) return
        try {
          if (exact) {
            await client.del(pattern)
            return
          }
          let cursor = '0'
          do {
            const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT)
            cursor = next
            if (keys.length > 0) await client.del(...keys)
          } while (cursor !== '0')
        } catch (error) {
          logger.error({ message: 'Cache invalidation failed', context, error })
          throw error
        }
      },
    }
  }

  return { define }
}
