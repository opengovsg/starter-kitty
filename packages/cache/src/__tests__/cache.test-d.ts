import { describe, expectTypeOf, it } from 'vitest'
import { z } from 'zod'

import { type CacheEntity, createCache } from '../index.js'

const logger = { warn: () => undefined, error: () => undefined }
const cache = createCache({ logger, ttl: 60 })

const userSchema = z.object({ id: z.string(), name: z.string() })
type User = z.infer<typeof userSchema>

describe('entity types', () => {
  it('takes the value type from the schema', () => {
    const users = cache.define({ name: 'a', key: ['orgId', 'userId'], schema: userSchema, ttl: 60 })
    expectTypeOf(users).toEqualTypeOf<CacheEntity<'orgId' | 'userId', User>>()
    expectTypeOf<ReturnType<typeof users.get>>().resolves.toEqualTypeOf<User | undefined>()
  })

  it('takes the output type of a transforming schema', () => {
    const schema = z.object({ id: z.string(), count: z.coerce.number() })
    const counts = cache.define({ name: 'b', key: ['id'], schema, ttl: 60 })
    expectTypeOf(counts).toEqualTypeOf<CacheEntity<'id', { id: string; count: number }>>()
  })

  it('requires every key attribute, and only those', async () => {
    const users = cache.define({ name: 'c', key: ['orgId', 'userId'], schema: userSchema, ttl: 60 })
    await users.get({ orgId: 'acme', userId: 1 })
    // @ts-expect-error userId is missing
    await users.get({ orgId: 'acme' })
    // @ts-expect-error teamId is not a key attribute
    await users.get({ orgId: 'acme', userId: 1, teamId: 2 })
    // @ts-expect-error attribute values are strings or numbers
    await users.get({ orgId: 'acme', userId: null })
  })

  it('checks the value on writes and the loader result', async () => {
    const users = cache.define({ name: 'd', key: ['userId'], schema: userSchema, ttl: 60 })
    await users.set({ userId: 1 }, { id: '1', name: 'Ada' })
    // @ts-expect-error name is missing
    await users.set({ userId: 1 }, { id: '1' })
    // @ts-expect-error the loader must resolve with a User
    await users.wrap({ userId: 1 }, () => Promise.resolve({ id: 1 }))
    expectTypeOf(users.wrap({ userId: 1 }, () => ({ id: '1', name: 'Ada' }))).resolves.toEqualTypeOf<User>()
  })

  it('accepts any subset of the key attributes for invalidation', async () => {
    const users = cache.define({ name: 'e', key: ['orgId', 'userId'], schema: userSchema, ttl: 60 })
    await users.invalidate()
    await users.invalidate({ orgId: 'acme' })
    // @ts-expect-error teamId is not a key attribute
    await users.invalidate({ teamId: 2 })
  })

  it('takes an empty id for an entity without key attributes', async () => {
    const settings = cache.define({ name: 'f', key: [], schema: z.object({ theme: z.string() }), ttl: 60 })
    expectTypeOf(settings).toEqualTypeOf<CacheEntity<never, { theme: string }>>()
    await settings.get({})
  })

  it('requires a schema', () => {
    // @ts-expect-error schema is missing
    cache.define({ name: 'i', key: ['id'] })
    // @ts-expect-error a plain object is not a schema
    cache.define({ name: 'j', key: ['id'], schema: { id: 'string' } })
  })

  it('requires a ttl for the cache and not for an entity', () => {
    // @ts-expect-error ttl is missing
    createCache({ logger })
    cache.define({ name: 'h', key: ['id'], schema: userSchema })
  })

  it('rejects key attributes that are not string literals', () => {
    const attributes: string[] = ['orgId']
    // @ts-expect-error the attribute names would be lost, so ids could not be checked
    cache.define({ name: 'g', key: attributes, schema: userSchema, ttl: 60 })
  })
})
