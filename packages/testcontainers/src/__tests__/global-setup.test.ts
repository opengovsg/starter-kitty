import type { StartedTestContainer } from 'testcontainers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TestProject } from 'vitest/node'

import { redis } from '../presets.js'
import { setup, teardown } from '../setup.js'
import { createGlobalSetup, TESTCONTAINERS_CONTEXT_KEY } from '../vitest/index.js'

vi.mock('../setup.js', () => ({ setup: vi.fn(), teardown: vi.fn() }))

// No Docker needed; vitest.docker.test.ts covers the same flow with a real container.
describe('createGlobalSetup', () => {
  const configuration = redis()
  const information = { name: 'redis', host: '127.0.0.1', ports: new Map([[6379, 32768]]), configuration }
  const started = [{ ...information, container: {} as StartedTestContainer }]

  beforeEach(() => {
    vi.mocked(setup).mockReset().mockResolvedValue(started)
    vi.mocked(teardown).mockReset().mockResolvedValue(undefined)
  })

  it('provides container information without the live handle', async () => {
    const provide = vi.fn()

    await createGlobalSetup([configuration])({ provide } as unknown as TestProject)

    expect(setup).toHaveBeenCalledWith([configuration], {})
    expect(provide.mock.calls).toEqual([[TESTCONTAINERS_CONTEXT_KEY, { redis: information }]])
  })

  it('stops the containers only when the returned teardown runs', async () => {
    const stop = await createGlobalSetup([configuration])({ provide: vi.fn() } as unknown as TestProject)
    expect(teardown).not.toHaveBeenCalled()

    await stop()

    expect(teardown).toHaveBeenCalledExactlyOnceWith(started)
  })
})
