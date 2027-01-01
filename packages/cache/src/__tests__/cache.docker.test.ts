import { randomUUID } from 'node:crypto'

import { getMappedPort, redis } from '@opengovsg/testcontainers'
import { createGlobalSetup, type ProvidedContainers } from '@opengovsg/testcontainers/vitest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TestProject } from 'vitest/node'
import { z } from 'zod'

import { createCache, type Logger, type RedisClient } from '../index.js'
import { IOREDIS_VERSIONS } from './ioredis-versions.js'

const userSchema = z.object({ id: z.string(), name: z.string() })
type User = z.infer<typeof userSchema>

const ada: User = { id: '1', name: 'Ada' }

const createLoggerStub = () => {
  const warn = vi.fn<Logger['warn']>()
  const error = vi.fn<Logger['error']>()
  return { warn, error } satisfies Logger
}

// Real Docker required: boots a single Redis container for this file via the
// testcontainers globalSetup factory, torn down after all tests run. The unit
// tests use an in-memory stand-in, so this file is what shows that the
// commands, expiry and key patterns behave the same on a real Redis, for
// every ioredis major the peer range accepts.
describe('cache against a real Redis', () => {
  let connection: { host: string; port: number }
  let teardown: () => Promise<void>

  beforeAll(async () => {
    let provided: ProvidedContainers | undefined
    const project = {
      provide: (_key: string, value: ProvidedContainers) => {
        provided = value
      },
    } as unknown as TestProject

    teardown = await createGlobalSetup([redis()])(project)
    const info = provided!.redis!
    connection = { host: info.host, port: getMappedPort(info, 6379) }
  }, 180_000)

  afterAll(async () => {
    await teardown()
  })

  describe.each(IOREDIS_VERSIONS)('with $name', ({ createClient }) => {
    let client: RedisClient

    // A fresh prefix per test keeps tests from seeing each other's keys.
    const setup = () => {
      const logger = createLoggerStub()
      const prefix = `test-${randomUUID()}`
      const cache = createCache({ client, logger, ttl: 300, prefix })
      return { logger, prefix, cache }
    }

    beforeAll(async () => {
      client = createClient(connection)
      await client.ping()
    })

    afterAll(() => {
      client.disconnect()
    })

    it('round-trips a value and sets its expiry', async () => {
      const { cache, logger } = setup()
      const users = cache.define({ name: 'user', key: ['orgId', 'userId'], schema: userSchema, ttl: 60 })
      const id = { orgId: 'acme', userId: 1 }

      await users.set(id, ada)

      expect(await users.get(id)).toEqual(ada)
      const ttlMs = await client.pttl(users.key(id))
      expect(ttlMs).toBeGreaterThan(55_000)
      expect(ttlMs).toBeLessThanOrEqual(60_000)
      expect(logger.warn).not.toHaveBeenCalled()
    })

    it('lets Redis expire an entry', async () => {
      const { cache } = setup()
      const users = cache.define({ name: 'user', key: ['userId'], schema: userSchema, ttl: 1 })

      await users.set({ userId: 1 }, ada)
      await expect.poll(() => users.get({ userId: 1 }), { timeout: 5_000 }).toBeUndefined()
    })

    it('reads through the cache and validates against a schema', async () => {
      const { cache } = setup()
      const users = cache.define({
        name: 'user',
        key: ['userId'],
        schema: z.object({ id: z.string(), name: z.string() }),
        ttl: 60,
        beta: 0,
      })
      const load = vi.fn(() => Promise.resolve(ada))

      expect(await users.wrap({ userId: 1 }, load)).toEqual(ada)
      expect(await users.wrap({ userId: 1 }, load)).toEqual(ada)
      expect(load).toHaveBeenCalledTimes(1)
    })

    it('invalidates by partial key across more keys than one scan page', async () => {
      const { cache, prefix } = setup()
      const users = cache.define({ name: 'user', key: ['orgId', 'userId'], schema: userSchema, ttl: 60 })
      const other = cache.define({ name: 'users', key: ['id'], schema: z.string(), ttl: 60 })

      await Promise.all(Array.from({ length: 250 }, (_, userId) => users.set({ orgId: 'acme', userId }, ada)))
      await users.set({ orgId: 'globex', userId: 1 }, ada)
      await users.set({ orgId: 'a*', userId: 1 }, ada)
      await other.set({ id: 1 }, 'kept')

      await users.invalidate({ orgId: 'acme' })

      expect((await client.keys(`${prefix}:*`)).sort()).toEqual(
        [`${prefix}:user:a%2A:1`, `${prefix}:user:globex:1`, `${prefix}:users:1`].sort(),
      )

      await users.invalidate()
      expect(await client.keys(`${prefix}:*`)).toEqual([`${prefix}:users:1`])
    })

    it('deletes one entry', async () => {
      const { cache } = setup()
      const users = cache.define({ name: 'user', key: ['userId'], schema: userSchema, ttl: 60 })

      await users.set({ userId: 1 }, ada)
      await users.delete({ userId: 1 })
      expect(await users.get({ userId: 1 })).toBeUndefined()
    })
  })

  it('bypasses a client that has lost its connection, then fails invalidation loudly', async () => {
    const logger = createLoggerStub()
    const client = IOREDIS_VERSIONS[0]!.createClient(connection)
    await client.ping()
    const cache = createCache({ client, logger, ttl: 300, prefix: `test-${randomUUID()}` })
    const users = cache.define({ name: 'user', key: ['userId'], schema: userSchema, ttl: 60 })

    client.disconnect()
    await vi.waitFor(() => expect(client.status).toBe('end'))

    expect(await users.wrap({ userId: 1 }, () => ada)).toEqual(ada)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Cache bypassed because Redis is not ready' }),
    )
    await expect(users.delete({ userId: 1 })).rejects.toThrow()
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'Cache delete failed' }))
  })
})
