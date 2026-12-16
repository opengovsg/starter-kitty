import { describe, expect, it } from 'vitest'

import { MAX_CONTEXT_BYTES, serializeContext } from '../context.js'

describe('serializeContext', () => {
  it('passes a normal context through unchanged with no emissions', () => {
    const ctx = { foo: 'bar', n: 1 }
    expect(serializeContext(ctx)).toEqual({ context: ctx, emissions: [] })
  })

  it('returns undefined for an undefined context', () => {
    expect(serializeContext(undefined)).toEqual({ context: undefined, emissions: [] })
  })

  it('drops an empty object to undefined (no noisy `context: {}`)', () => {
    expect(serializeContext({})).toEqual({ context: undefined, emissions: [] })
  })

  it('drops an oversized context and emits a size warning plus chunks', () => {
    // 25 x's => JSON `{"blob":"xxxx..."}` is 36 bytes; at maxBytes 10 => 3-unit chunks => 12 chunks.
    const ctx = { blob: 'x'.repeat(25) }
    const stringified = JSON.stringify(ctx)
    const { context, emissions } = serializeContext(ctx, 10)

    expect(context).toEqual({ logger: '[Context removed]' })

    // 1 size warning + ceil(36/3) = 12 chunk emissions.
    expect(emissions).toHaveLength(13)

    const [sizeWarning, ...chunks] = emissions
    expect(sizeWarning).toEqual({
      level: 'warn',
      message: 'Log context is too large',
      context: { size: stringified.length },
    })

    expect(chunks).toHaveLength(12)
    for (const [i, chunk] of chunks.entries()) {
      expect(chunk.level).toBe('warn')
      expect(chunk.message).toBe('Removed context')
      expect(chunk.context).toMatchObject({ chunk: i + 1, chunks: 12 })
      expect(String(chunk.context?.data).length).toBeLessThanOrEqual(10)
    }
    // The chunks reconstruct the original serialised context exactly.
    expect(chunks.map(c => c.context?.data).join('')).toBe(stringified)
  })

  it('measures size in UTF-8 bytes, not UTF-16 code units', () => {
    // 1000 CJK characters are 1000 code units but 3000 UTF-8 bytes.
    const ctx = { text: '日'.repeat(1000) }
    const { context, emissions } = serializeContext(ctx, 2000)
    expect(context).toEqual({ logger: '[Context removed]' })
    expect(emissions[0]?.context).toEqual({ size: Buffer.byteLength(JSON.stringify(ctx), 'utf8') })
  })

  it.each([
    ['CJK text', { text: '日本語'.repeat(500) }],
    ['quotes and backslashes', { text: '"\\'.repeat(1000) }],
    ['emoji (surrogate pairs)', { text: '😀'.repeat(700) }],
  ])('keeps every chunk of %s within the limit once written as JSON', (_, ctx) => {
    const maxBytes = 1000
    const { emissions } = serializeContext(ctx, maxBytes)
    const chunks = emissions.slice(1).map(e => String(e.context?.data))

    expect(chunks.length).toBeGreaterThan(1)
    for (const data of chunks) {
      expect(Buffer.byteLength(JSON.stringify(data), 'utf8') - 2).toBeLessThanOrEqual(maxBytes)
    }
    expect(chunks.join('')).toBe(JSON.stringify(ctx))
  })

  it('drops an unserialisable (circular) context and emits a single error', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular

    expect(serializeContext(circular)).toEqual({
      context: { logger: '[Context removed]' },
      emissions: [{ level: 'error', message: 'Failed to serialise log context' }],
    })
  })

  it('uses the 200kB default threshold when none is given', () => {
    const justUnder = { blob: 'x'.repeat(MAX_CONTEXT_BYTES - 100) }
    expect(serializeContext(justUnder).emissions).toEqual([])

    const over = { blob: 'x'.repeat(MAX_CONTEXT_BYTES) }
    expect(serializeContext(over).context).toEqual({ logger: '[Context removed]' })
  })
})
