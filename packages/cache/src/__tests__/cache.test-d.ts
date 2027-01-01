import { describe, expectTypeOf, it } from 'vitest'
import { z } from 'zod'

import { type CacheEntity, createCache, unchecked } from '../index.js'

const logger = { warn: () => undefined, error: () => undefined }
const cache = createCache({ logger, ttl: 60 })

interface User {
  id: string
  name: string
}

describe('entity types', () => {
  it('takes the value type from unchecked()', () => {
    const users = cache.define({ name: 'a', key: ['orgId', 'userId'], value: unchecked<User>(), ttl: 60 })
    expectTypeOf(users).toEqualTypeOf<CacheEntity<'orgId' | 'userId', User>>()
    expectTypeOf<ReturnType<typeof users.get>>().resolves.toEqualTypeOf<User | undefined>()
  })

  it('takes the value type from a schema', () => {
    const schema = z.object({ id: z.string(), count: z.number() })
    const counts = cache.define({ name: 'b', key: ['id'], value: schema, ttl: 60 })
    expectTypeOf(counts).toEqualTypeOf<CacheEntity<'id', { id: string; count: number }>>()
  })

  it('requires every key attribute, and only those', async () => {
    const users = cache.define({ name: 'c', key: ['orgId', 'userId'], value: unchecked<User>(), ttl: 60 })
    await users.get({ orgId: 'acme', userId: 1 })
    // @ts-expect-error userId is missing
    await users.get({ orgId: 'acme' })
    // @ts-expect-error teamId is not a key attribute
    await users.get({ orgId: 'acme', userId: 1, teamId: 2 })
    // @ts-expect-error attribute values are strings or numbers
    await users.get({ orgId: 'acme', userId: null })
  })

  it('checks the value on writes and the loader result', async () => {
    const users = cache.define({ name: 'd', key: ['userId'], value: unchecked<User>(), ttl: 60 })
    await users.set({ userId: 1 }, { id: '1', name: 'Ada' })
    // @ts-expect-error name is missing
    await users.set({ userId: 1 }, { id: '1' })
    // @ts-expect-error the loader must resolve with a User
    await users.wrap({ userId: 1 }, () => Promise.resolve({ id: 1 }))
    expectTypeOf(users.wrap({ userId: 1 }, () => ({ id: '1', name: 'Ada' }))).resolves.toEqualTypeOf<User>()
  })

  it('accepts any subset of the key attributes for invalidation', async () => {
    const users = cache.define({ name: 'e', key: ['orgId', 'userId'], value: unchecked<User>(), ttl: 60 })
    await users.invalidate()
    await users.invalidate({ orgId: 'acme' })
    // @ts-expect-error teamId is not a key attribute
    await users.invalidate({ teamId: 2 })
  })

  it('takes an empty id for an entity without key attributes', async () => {
    const settings = cache.define({ name: 'f', key: [], value: unchecked<{ theme: string }>(), ttl: 60 })
    expectTypeOf(settings).toEqualTypeOf<CacheEntity<never, { theme: string }>>()
    await settings.get({})
  })

  it('requires a ttl for the cache and not for an entity', () => {
    // @ts-expect-error ttl is missing
    createCache({ logger })
    cache.define({ name: 'h', key: ['id'], value: unchecked<User>() })
  })

  it('rejects key attributes that are not string literals', () => {
    const attributes: string[] = ['orgId']
    // @ts-expect-error the attribute names would be lost, leaving ids unchecked
    cache.define({ name: 'g', key: attributes, value: unchecked<User>(), ttl: 60 })
  })
})
