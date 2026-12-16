import { randomUUID } from 'node:crypto'

import { getMappedPort, redis } from '@opengovsg/testcontainers'
import { createGlobalSetup, type ProvidedContainers } from '@opengovsg/testcontainers/vitest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TestProject } from 'vitest/node'

import {
  createGlobalRateLimiter,
  createLocalRateLimiter,
  createRateLimiter,
  type Logger,
  RateLimitExceededError,
  type RedisClient,
} from '../index.js'
import { IOREDIS_VERSIONS } from './ioredis-versions.js'

const uniquePrefix = () => `test-${randomUUID()}`

const createLoggerStub = () => {
  const warn = vi.fn<Logger['warn']>()
  const error = vi.fn<Logger['error']>()
  return { warn, error } satisfies Logger
}

const defaultLogger = createLoggerStub()

// Real Docker required: boots a single Redis container for this file via the
// testcontainers globalSetup factory, torn down after all tests run. Exists
// because the fallback allowance (ADR 0010) now governs the no-client and
// Redis-not-ready paths, so verifying that a *healthy* Redis genuinely
// enforces the primary points/duration configuration (not the fallback)
// requires a real, reachable Redis — no stub can demonstrate this. Every
// ioredis major the peer range accepts runs against the same container.
describe('rate limiters against a real, healthy Redis', () => {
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

    beforeAll(async () => {
      client = createClient(connection)
      await client.ping()
    })

    afterAll(() => {
      client.disconnect()
    })

    it("enforces the global limiter's built-in default of 100 points per second when Redis is healthy", async () => {
      const limiter = createGlobalRateLimiter({
        client,
        logger: defaultLogger,
        overrides: { prefix: uniquePrefix() },
      })
      const ip = `10.0.0.${Math.floor(Math.random() * 255)}`

      const first = await limiter.check({ ip })
      expect(first.points.remaining).toBe(99)

      let rest = first
      for (let i = 0; i < 99; i++) {
        rest = await limiter.check({ ip })
      }
      expect(rest.points.remaining).toBe(0)
      await expect(limiter.check({ ip })).rejects.toBeInstanceOf(RateLimitExceededError)
    })

    it("enforces the local limiter's creation-time defaults when Redis is healthy", async () => {
      const limiter = createLocalRateLimiter({
        client,
        logger: defaultLogger,
        overrides: {
          points: 1,
          duration: 10,
          burst: null,
          prefix: uniquePrefix(),
        },
      })
      const actor = randomUUID()

      await limiter.check({ actor, resource: 'auth.otp' })
      await expect(limiter.check({ actor, resource: 'auth.otp' })).rejects.toBeInstanceOf(RateLimitExceededError)
    })

    it('grants extra requests from the burst allowance when Redis is healthy', async () => {
      const limiter = createLocalRateLimiter({
        client,
        logger: defaultLogger,
        overrides: {
          points: 1,
          duration: 10,
          burst: { points: 2, duration: 30 },
          prefix: uniquePrefix(),
        },
      })
      const actor = randomUUID()

      await limiter.check({ actor, resource: 'bookings.create' })
      await limiter.check({ actor, resource: 'bookings.create' })
      await limiter.check({ actor, resource: 'bookings.create' })
      await expect(limiter.check({ actor, resource: 'bookings.create' })).rejects.toBeInstanceOf(RateLimitExceededError)
    })

    it('keeps separate counters for limiters that share a prefix but differ in window', async () => {
      const prefix = uniquePrefix()
      const lenient = createGlobalRateLimiter({
        client,
        logger: defaultLogger,
        overrides: { prefix, points: 100, duration: 60 },
      })
      const strict = createGlobalRateLimiter({
        client,
        logger: defaultLogger,
        overrides: { prefix, points: 2, duration: 60 },
      })
      const ip = `10.1.0.${Math.floor(Math.random() * 255)}`

      // the lenient limiter's traffic must not drain the strict limiter, nor reset its window
      for (let i = 0; i < 5; i++) {
        await lenient.check({ ip })
      }
      await strict.check({ ip })
      await strict.check({ ip })
      await expect(strict.check({ ip })).rejects.toBeInstanceOf(RateLimitExceededError)
      await expect(lenient.check({ ip })).resolves.toMatchObject({ points: { remaining: 94 } })
    })

    it('keeps separate burst counters for limiters that share a prefix and burst but differ in window', async () => {
      const prefix = uniquePrefix()
      const burst = { points: 1, duration: 60 }
      const strict = createRateLimiter({
        client,
        logger: defaultLogger,
        overrides: { prefix, points: 1, duration: 60, burst },
      })
      const lenient = createRateLimiter({
        client,
        logger: defaultLogger,
        overrides: { prefix, points: 1, duration: 30, burst },
      })
      const key = randomUUID()

      // exhaust the strict limiter's steady and burst allowance
      await strict.check({ key })
      await strict.check({ key })
      await expect(strict.check({ key })).rejects.toBeInstanceOf(RateLimitExceededError)

      // the lenient limiter still has its own burst allowance
      await lenient.check({ key })
      await lenient.check({ key })
      await expect(lenient.check({ key })).rejects.toBeInstanceOf(RateLimitExceededError)
    })
  })
})
