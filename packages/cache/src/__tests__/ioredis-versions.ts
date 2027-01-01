import { Redis as RedisV5 } from 'ioredis'
import { Redis as RedisV6 } from 'ioredis-v6'

import type { RedisClient } from '../index.js'

// The connection options the tests use, which both majors accept.
interface ClientOptions {
  host?: string
  port?: number
  lazyConnect?: boolean
}

/**
 * Every ioredis major the peer range accepts, for `describe.each`.
 *
 * The package compiles against ioredis 5, so `RedisClient` is the v5 client
 * here. ioredis 6 is installed under the `ioredis-v6` alias and cast to that
 * type, because TypeScript treats the two classes as unrelated. Consumers
 * never need the cast, because their `RedisClient` resolves to whichever
 * ioredis they installed.
 */
export const IOREDIS_VERSIONS: { name: string; createClient: (options: ClientOptions) => RedisClient }[] = [
  { name: 'ioredis 5', createClient: options => new RedisV5(options) },
  { name: 'ioredis 6', createClient: options => new RedisV6(options) as unknown as RedisClient },
]
