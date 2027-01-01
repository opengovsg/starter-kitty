import type { RedisClient } from '../index.js'

/**
 * An in-memory stand-in for the handful of ioredis commands the cache uses.
 * Expiry follows `Date.now()`, so it works with Vitest's fake timers.
 */
export class FakeRedis {
  status: RedisClient['status'] = 'ready'
  /** When set, every command rejects with this error. */
  failure: Error | null = null
  readonly store = new Map<string, { value: string; expiresAt: number | null }>()
  readonly calls: string[] = []

  /** Records the command and runs it, rejecting when `failure` is set. */
  private run<T>(command: string, action: () => T): Promise<T> {
    this.calls.push(command)
    return this.failure ? Promise.reject(this.failure) : Promise.resolve(action())
  }

  private live(key: string) {
    const entry = this.store.get(key)
    if (entry && entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(key)
      return undefined
    }
    return entry
  }

  get = (key: string) => this.run('get', () => this.live(key)?.value ?? null)

  set = (key: string, value: string, mode?: 'PX', ttlMs?: number) =>
    this.run('set', () => {
      this.store.set(key, { value, expiresAt: mode === 'PX' && ttlMs !== undefined ? Date.now() + ttlMs : null })
      return 'OK'
    })

  del = (...keys: string[]) => this.run('del', () => keys.filter(key => this.store.delete(key)).length)

  private snapshot: string[] = []

  // Returns two keys per call so that tests exercise cursor paging. Like
  // Redis, a scan covers the keys present when it began, so deleting keys
  // between calls does not make it skip any.
  scan = (cursor: string, ...[, pattern]: ['MATCH', string, 'COUNT', number]) =>
    this.run('scan', () => {
      if (cursor === '0') {
        const escaped = pattern.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')
        const regex = new RegExp(`^${escaped}$`)
        this.snapshot = [...this.store.keys()].filter(key => this.live(key) && regex.test(key))
      }
      const start = Number(cursor)
      const page = this.snapshot.slice(start, start + 2)
      const next = start + 2 >= this.snapshot.length ? '0' : String(start + 2)
      return [next, page] as [string, string[]]
    })

  keys() {
    return [...this.store.keys()].filter(key => this.live(key)).sort()
  }

  asClient() {
    return this as unknown as RedisClient
  }
}
