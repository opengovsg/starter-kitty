import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { createCache, type Logger, unchecked } from '../index.js'
import { FakeRedis } from './fake-redis.js'

interface User {
  id: string
  name: string
}

const ada: User = { id: '1', name: 'Ada' }
const grace: User = { id: '1', name: 'Grace' }

const createLoggerStub = () => {
  const warn = vi.fn<Logger['warn']>()
  const error = vi.fn<Logger['error']>()
  return { warn, error } satisfies Logger
}

const setup = (options: { beta?: number; ttl?: number } = {}) => {
  const redis = new FakeRedis()
  const logger = createLoggerStub()
  const cache = createCache({ client: redis.asClient(), logger })
  const users = cache.define({
    name: 'user',
    key: ['orgId', 'userId'],
    value: unchecked<User>(),
    ttl: options.ttl ?? 60,
    beta: options.beta,
  })
  return { redis, logger, cache, users }
}

const id = { orgId: 'acme', userId: 1 }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createCache', () => {
  it('rejects a prefix with characters that could act as wildcards', () => {
    expect(() => createCache({ logger: createLoggerStub(), prefix: 'app*' })).toThrow(TypeError)
  })

  it.each([0, -1, Number.NaN, Infinity])('rejects a default ttl of %s', ttl => {
    expect(() => createCache({ logger: createLoggerStub(), ttl })).toThrow(RangeError)
  })

  it('logs once and caches nothing when no client is given', async () => {
    const logger = createLoggerStub()
    const cache = createCache({ logger })
    const users = cache.define({ name: 'user', key: ['userId'], value: unchecked<User>(), ttl: 60 })
    const load = vi.fn(() => ada)

    expect(logger.error).toHaveBeenCalledTimes(1)
    await users.set({ userId: 1 }, ada)
    expect(await users.get({ userId: 1 })).toBeUndefined()
    expect(await users.wrap({ userId: 1 }, load)).toEqual(ada)
    expect(await users.wrap({ userId: 1 }, load)).toEqual(ada)
    expect(load).toHaveBeenCalledTimes(2)
    await expect(users.delete({ userId: 1 })).resolves.toBeUndefined()
    await expect(users.invalidate()).resolves.toBeUndefined()
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('define', () => {
  it('rejects a second entity with the same name', () => {
    const { cache } = setup()
    expect(() => cache.define({ name: 'user', key: ['id'], value: unchecked<string>(), ttl: 60 })).toThrow(
      /already defined/,
    )
  })

  it.each(['user:profile', 'user*', ''])('rejects the name %j', name => {
    const { cache } = setup()
    expect(() => cache.define({ name, key: [], value: unchecked<string>(), ttl: 60 })).toThrow(TypeError)
  })

  it('rejects repeated key attributes', () => {
    const { cache } = setup()
    expect(() => cache.define({ name: 'pair', key: ['id', 'id'], value: unchecked<string>(), ttl: 60 })).toThrow(
      /repeated/,
    )
  })

  it.each([0, -1, Number.NaN, Infinity])('rejects a ttl of %s', ttl => {
    const { cache } = setup()
    expect(() => cache.define({ name: 'short', key: [], value: unchecked<string>(), ttl })).toThrow(RangeError)
  })

  it('rejects an entity without a ttl when the cache has no default', () => {
    const { cache } = setup()
    expect(() => cache.define({ name: 'forever', key: [], value: unchecked<string>() })).toThrow(/needs a ttl/)
  })

  it('rejects a negative beta', () => {
    const { cache } = setup()
    expect(() => cache.define({ name: 'eager', key: [], value: unchecked<string>(), ttl: 60, beta: -1 })).toThrow(
      RangeError,
    )
  })

  it('does not reserve the name when the definition is invalid', () => {
    const { cache } = setup()
    expect(() => cache.define({ name: 'retry', key: [], value: unchecked<string>(), ttl: 0 })).toThrow(RangeError)
    expect(() => cache.define({ name: 'retry', key: [], value: unchecked<string>(), ttl: 60 })).not.toThrow()
  })
})

describe('get and set', () => {
  it('round-trips a value under the entity key', async () => {
    const { redis, users } = setup()
    await users.set(id, ada)

    expect(redis.keys()).toEqual(['cache:user:acme:1'])
    expect(users.key(id)).toBe('cache:user:acme:1')
    expect(await users.get(id)).toEqual(ada)
    expect(await users.get({ orgId: 'acme', userId: 2 })).toBeUndefined()
  })

  it('expires an entry after the entity ttl', async () => {
    const { users } = setup({ ttl: 60 })
    await users.set(id, ada)

    vi.advanceTimersByTime(59_999)
    expect(await users.get(id)).toEqual(ada)
    vi.advanceTimersByTime(1)
    expect(await users.get(id)).toBeUndefined()
  })

  it('uses the cache default ttl for an entity without its own', async () => {
    const redis = new FakeRedis()
    const cache = createCache({ client: redis.asClient(), logger: createLoggerStub(), ttl: 30 })
    const inherits = cache.define({ name: 'inherits', key: ['id'], value: unchecked<string>() })
    const overrides = cache.define({ name: 'overrides', key: ['id'], value: unchecked<string>(), ttl: 90 })

    await inherits.set({ id: 1 }, 'a')
    await overrides.set({ id: 1 }, 'b')

    vi.advanceTimersByTime(29_999)
    expect(await inherits.get({ id: 1 })).toBe('a')
    vi.advanceTimersByTime(1)
    expect(await inherits.get({ id: 1 })).toBeUndefined()
    expect(await overrides.get({ id: 1 })).toBe('b')
    vi.advanceTimersByTime(60_000)
    expect(await overrides.get({ id: 1 })).toBeUndefined()
  })

  it('uses a per-call ttl in place of the entity ttl', async () => {
    const { users } = setup({ ttl: 60 })
    await users.set(id, ada, { ttl: 5 })

    vi.advanceTimersByTime(5_000)
    expect(await users.get(id)).toBeUndefined()
  })

  it('rejects an invalid per-call ttl', async () => {
    const { users } = setup()
    await expect(users.set(id, ada, { ttl: 0 })).rejects.toThrow(RangeError)
  })

  it('caches null but never undefined', async () => {
    const { redis, cache } = setup()
    const maybe = cache.define({ name: 'maybe', key: ['id'], value: unchecked<User | null | undefined>(), ttl: 60 })

    await maybe.set({ id: 1 }, null)
    expect(await maybe.get({ id: 1 })).toBeNull()

    await maybe.set({ id: 2 }, undefined)
    expect(redis.keys()).toEqual(['cache:maybe:1'])
  })

  it('uses the configured prefix and serializer', async () => {
    const redis = new FakeRedis()
    const serializer = {
      stringify: (value: unknown) => `v1|${JSON.stringify(value)}`,
      parse: (text: string) => JSON.parse(text.slice(3)) as unknown,
    }
    const cache = createCache({ client: redis.asClient(), logger: createLoggerStub(), prefix: 'app:cache', serializer })
    const users = cache.define({ name: 'user', key: ['userId'], value: unchecked<User>(), ttl: 60 })

    await users.set({ userId: 1 }, ada)
    expect(redis.store.get('app:cache:user:1')?.value.startsWith('v1|')).toBe(true)
    expect(await users.get({ userId: 1 })).toEqual(ada)
  })

  it('treats a Redis read failure as a miss and a write failure as a no-op', async () => {
    const { redis, logger, users } = setup()
    redis.failure = new Error('connection lost')

    expect(await users.get(id)).toBeUndefined()
    await expect(users.set(id, ada)).resolves.toBeUndefined()
    expect(logger.warn.mock.calls.map(([input]) => input.message)).toEqual(['Cache read failed', 'Cache write failed'])
  })

  it('never logs the key', async () => {
    const { redis, logger, users } = setup()
    redis.failure = new Error('connection lost')
    await users.get({ orgId: 'secret-org', userId: 'secret-user' })

    expect(JSON.stringify(logger.warn.mock.calls.map(([input]) => input.context))).not.toContain('secret')
  })

  it.each(['connecting', 'reconnecting', 'close', 'end'] as const)(
    'bypasses Redis without sending a command while the client is %s',
    async status => {
      const { redis, logger, users } = setup()
      redis.status = status

      expect(await users.get(id)).toBeUndefined()
      await users.set(id, ada)
      expect(redis.calls).toEqual([])
      expect(logger.warn).toHaveBeenCalledWith({
        message: 'Cache bypassed because Redis is not ready',
        context: { prefix: 'cache', entity: 'user' },
      })
    },
  )

  it('uses a lazyConnect client that has not connected yet', async () => {
    const { redis, users } = setup()
    redis.status = 'wait'
    await users.set(id, ada)
    expect(await users.get(id)).toEqual(ada)
  })

  it('treats unparseable or foreign values as a miss', async () => {
    const { redis, logger, users } = setup()

    await redis.set('cache:user:acme:1', 'not json')
    expect(await users.get(id)).toBeUndefined()
    await redis.set('cache:user:acme:1', JSON.stringify(ada))
    expect(await users.get(id)).toBeUndefined()
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})

describe('schema validation', () => {
  const schema = z.object({ id: z.string(), name: z.string() })

  it('returns values that match the schema', async () => {
    const { cache } = setup()
    const users = cache.define({ name: 'checked', key: ['userId'], value: schema, ttl: 60 })
    await users.set({ userId: 1 }, ada)
    expect(await users.get({ userId: 1 })).toEqual(ada)
  })

  it('treats a stored value of the wrong shape as a miss and reloads it', async () => {
    const { redis, logger, cache } = setup()
    const users = cache.define({ name: 'checked', key: ['userId'], value: schema, ttl: 60 })
    await redis.set('cache:checked:1', JSON.stringify({ v: { id: 1 }, e: Date.now() + 60_000, d: 0 }))

    expect(await users.get({ userId: 1 })).toBeUndefined()
    expect(await users.wrap({ userId: 1 }, () => ada)).toEqual(ada)
    expect(await users.get({ userId: 1 })).toEqual(ada)
    expect(logger.warn.mock.calls[0]?.[0].message).toBe('Cached value failed validation and was treated as a miss')
  })

  it('returns the output of a transforming schema', async () => {
    const { cache } = setup()
    const sessions = cache.define({
      name: 'session',
      key: ['id'],
      value: z.object({ expiresAt: z.coerce.date() }),
      ttl: 60,
    })
    const expiresAt = new Date('2027-06-01T00:00:00Z')

    await sessions.set({ id: 'a' }, { expiresAt })
    expect(await sessions.get({ id: 'a' })).toEqual({ expiresAt })
  })
})

describe('wrap', () => {
  it('loads on a miss, stores the result and serves it afterwards', async () => {
    const { users } = setup({ beta: 0 })
    const load = vi.fn(() => Promise.resolve(ada))

    expect(await users.wrap(id, load)).toEqual(ada)
    expect(await users.wrap(id, load)).toEqual(ada)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('loads again after the entry expires', async () => {
    const { users } = setup({ beta: 0, ttl: 60 })
    const load = vi.fn().mockResolvedValueOnce(ada).mockResolvedValueOnce(grace)

    await users.wrap(id, load)
    vi.advanceTimersByTime(60_000)
    expect(await users.wrap(id, load)).toEqual(grace)
  })

  it('shares one load between concurrent callers', async () => {
    const { users } = setup()
    let release!: (user: User) => void
    const load = vi.fn(() => new Promise<User>(resolve => (release = resolve)))

    const calls = [users.wrap(id, load), users.wrap(id, load), users.wrap(id, load)]
    await vi.waitFor(() => expect(load).toHaveBeenCalled())
    release(ada)

    expect(await Promise.all(calls)).toEqual([ada, ada, ada])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('propagates a loader error on a miss and loads again on the next call', async () => {
    const { users } = setup()
    const load = vi.fn().mockRejectedValueOnce(new Error('database down')).mockResolvedValueOnce(ada)

    await expect(users.wrap(id, load)).rejects.toThrow('database down')
    expect(await users.wrap(id, load)).toEqual(ada)
  })

  it('does not store undefined', async () => {
    const { redis, cache } = setup()
    const maybe = cache.define({ name: 'maybe', key: ['id'], value: unchecked<User | undefined>(), ttl: 60 })
    const load = vi.fn(() => undefined)

    expect(await maybe.wrap({ id: 1 }, load)).toBeUndefined()
    expect(await maybe.wrap({ id: 1 }, load)).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(2)
    expect(redis.keys()).toEqual([])
  })

  it('calls the loader without writing when Redis cannot be read', async () => {
    const { redis, users } = setup()
    redis.failure = new Error('connection lost')

    expect(await users.wrap(id, () => ada)).toEqual(ada)
    expect(redis.calls).toEqual(['get'])
  })

  it('calls the loader without touching Redis while the client is not ready', async () => {
    const { redis, users } = setup()
    redis.status = 'reconnecting'

    expect(await users.wrap(id, () => ada)).toEqual(ada)
    expect(redis.calls).toEqual([])
  })

  describe('early refresh', () => {
    // A load that takes `ms`, so the stored entry records that duration.
    const slowLoad = (user: User, ms: number) => async () => {
      vi.advanceTimersByTime(ms)
      return Promise.resolve(user)
    }

    it('refreshes before expiry when the random head start reaches the expiry time', async () => {
      const { users } = setup({ ttl: 60 })
      await users.wrap(id, slowLoad(ada, 2_000))

      // 10 seconds left. A draw of e^-5 gives a head start of 2s * 5 = 10s.
      vi.advanceTimersByTime(50_000)
      vi.spyOn(Math, 'random').mockReturnValue(Math.exp(-5))
      const load = vi.fn(() => grace)

      expect(await users.wrap(id, load)).toEqual(grace)
      expect(load).toHaveBeenCalledTimes(1)
    })

    it('serves the cached value when the head start falls short of expiry', async () => {
      const { users } = setup({ ttl: 60 })
      await users.wrap(id, slowLoad(ada, 2_000))

      vi.advanceTimersByTime(50_000)
      vi.spyOn(Math, 'random').mockReturnValue(Math.exp(-4.9))
      const load = vi.fn(() => grace)

      expect(await users.wrap(id, load)).toEqual(ada)
      expect(load).not.toHaveBeenCalled()
    })

    it('refreshes earlier with a higher beta', async () => {
      const { users } = setup({ ttl: 60, beta: 2 })
      await users.wrap(id, slowLoad(ada, 2_000))

      // 20 seconds left. With beta 2 the same draw gives a 20s head start.
      vi.advanceTimersByTime(40_000)
      vi.spyOn(Math, 'random').mockReturnValue(Math.exp(-5))

      expect(await users.wrap(id, () => grace)).toEqual(grace)
    })

    it('never refreshes early when beta is 0', async () => {
      const { users } = setup({ ttl: 60, beta: 0 })
      await users.wrap(id, slowLoad(ada, 2_000))

      vi.advanceTimersByTime(59_999)
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const load = vi.fn(() => grace)

      expect(await users.wrap(id, load)).toEqual(ada)
      expect(load).not.toHaveBeenCalled()
    })

    it('restarts the ttl when it refreshes', async () => {
      const { users } = setup({ ttl: 60 })
      await users.wrap(id, slowLoad(ada, 2_000))

      vi.advanceTimersByTime(50_000)
      vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValue(0.999)
      await users.wrap(id, () => grace)

      vi.advanceTimersByTime(59_000)
      expect(await users.get(id)).toEqual(grace)
    })

    it('serves the cached value and logs when an early refresh fails', async () => {
      const { logger, users } = setup({ ttl: 60 })
      await users.wrap(id, slowLoad(ada, 2_000))

      vi.advanceTimersByTime(50_000)
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const error = new Error('database down')

      expect(await users.wrap(id, () => Promise.reject(error))).toEqual(ada)
      expect(logger.warn).toHaveBeenCalledWith({
        message: 'Early cache refresh failed, so the cached value was served',
        context: { prefix: 'cache', entity: 'user' },
        error,
      })
    })

    it('refreshes only a small share of calls long before expiry', async () => {
      const { users } = setup({ ttl: 600 })
      await users.wrap(id, slowLoad(ada, 1_000))
      const load = vi.fn(() => ada)

      // 60 seconds left with a 1s load: P(refresh) = e^-60, effectively never.
      vi.advanceTimersByTime(540_000 - 1_000)
      for (let i = 0; i < 1_000; i++) await users.wrap(id, load)
      expect(load).not.toHaveBeenCalled()
    })
  })
})

describe('delete and invalidate', () => {
  const seed = async () => {
    const context = setup()
    const { users } = context
    await users.set({ orgId: 'acme', userId: 1 }, ada)
    await users.set({ orgId: 'acme', userId: 2 }, ada)
    await users.set({ orgId: 'acme', userId: 3 }, ada)
    await users.set({ orgId: 'globex', userId: 1 }, ada)
    return context
  }

  it('deletes one entry', async () => {
    const { redis, users } = await seed()
    await users.delete({ orgId: 'acme', userId: 2 })
    expect(redis.keys()).toEqual(['cache:user:acme:1', 'cache:user:acme:3', 'cache:user:globex:1'])
  })

  it('deletes one key without scanning when every attribute is given', async () => {
    const { redis, users } = await seed()
    redis.calls.length = 0
    await users.invalidate({ orgId: 'acme', userId: 2 })
    expect(redis.calls).toEqual(['del'])
    expect(redis.keys()).toHaveLength(3)
  })

  it('deletes every entry matching a leading attribute', async () => {
    const { redis, users } = await seed()
    await users.invalidate({ orgId: 'acme' })
    expect(redis.keys()).toEqual(['cache:user:globex:1'])
  })

  it('deletes every entry matching a trailing attribute', async () => {
    const { redis, users } = await seed()
    await users.invalidate({ userId: 1 })
    expect(redis.keys()).toEqual(['cache:user:acme:2', 'cache:user:acme:3'])
  })

  it('deletes every entry of the entity, and nothing else, when called with no attributes', async () => {
    const { redis, cache, users } = await seed()
    const teams = cache.define({ name: 'users', key: ['id'], value: unchecked<string>(), ttl: 60 })
    await teams.set({ id: 1 }, 'kept')

    await users.invalidate()
    expect(redis.keys()).toEqual(['cache:users:1'])
  })

  it('logs and rethrows when Redis fails', async () => {
    const { redis, logger, users } = await seed()
    redis.failure = new Error('connection lost')

    await expect(users.delete(id)).rejects.toThrow('connection lost')
    await expect(users.invalidate({ orgId: 'acme' })).rejects.toThrow('connection lost')
    expect(logger.error.mock.calls.map(([input]) => input.message)).toEqual([
      'Cache delete failed',
      'Cache invalidation failed',
    ])
  })
})
