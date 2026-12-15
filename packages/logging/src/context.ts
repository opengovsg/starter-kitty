import type { LogInput } from './types.js'

type Context = LogInput['context']

/**
 * Max serialised context size, in UTF-8 bytes, before the context guard drops
 * it.
 *
 * Based on empirical testing, a log line exceeding 262118 bytes is broken into
 * multiple lines, producing malformed JSON. We cap the context at 200,000 bytes
 * to leave room for the message, action, and other line fields.
 *
 * @internal
 */
export const MAX_CONTEXT_BYTES = 2e5

/**
 * Split serialised JSON into chunks that each stay within `maxBytes` once
 * written as a JSON string value. A UTF-16 code unit costs at most 3 bytes
 * after that (non-ASCII as UTF-8, or `"` and `\` re-escaped), so slicing every
 * `maxBytes / 3` units is always safe. A surrogate pair is never split, since a
 * lone surrogate would be escaped as a 6-byte `\uXXXX`.
 */
const chunkForJsonString = (stringified: string, maxBytes: number): string[] => {
  // ponytail: ASCII-heavy contexts get ~3x more chunks than strictly needed; chunk by exact cost if that matters
  const size = Math.max(2, Math.floor(maxBytes / 3))
  const chunks: string[] = []
  let start = 0
  while (start < stringified.length) {
    let end = Math.min(stringified.length, start + size)
    const last = stringified.charCodeAt(end - 1)
    if (end < stringified.length && last >= 0xd800 && last <= 0xdbff) end -= 1
    chunks.push(stringified.slice(start, end))
    start = end
  }
  return chunks
}

/**
 * A diagnostic line the guard wants emitted in place of the dropped context.
 * `context` is the patch to write under the line's `context` field; omitted when
 * the line carries no context of its own. The caller attaches scope
 * (`action`) and writes it.
 *
 * @internal
 */
export interface ContextEmission {
  level: 'warn' | 'error'
  message: string
  context?: Record<string, unknown>
}

/**
 * The safe context plus any diagnostic lines to emit alongside it.
 *
 * @internal
 */
export interface SerializedContext {
  context: Context | undefined
  emissions: ContextEmission[]
}

/**
 * The context guard: turn a merged context into something safe to emit.
 *
 * - `undefined` or an empty object → `undefined` (the line omits `context`).
 * - Serialises to more than `maxBytes` UTF-8 bytes → dropped and replaced with
 *   a marker, plus a size warning and the original serialised in chunks that
 *   each stay within `maxBytes` once written (so an operator can still recover
 *   it from the diagnostic lines).
 * - Unserialisable (e.g. circular) → dropped and replaced with a marker, plus a
 *   single error line.
 *
 * Pure: it never writes anything itself. The caller emits the returned
 * {@link ContextEmission}s, attaching scope.
 *
 * @internal
 */
export const serializeContext = (
  context: Context | undefined,
  maxBytes: number = MAX_CONTEXT_BYTES,
): SerializedContext => {
  // Scoping always carries a context object (possibly empty); drop it when empty
  // so scoped lines don't emit a noisy `"context": {}`.
  const ctx = context && Object.keys(context).length > 0 ? context : undefined
  if (!ctx) return { context: undefined, emissions: [] }

  try {
    const stringified = JSON.stringify(ctx)

    const size = Buffer.byteLength(stringified, 'utf8')
    if (size > maxBytes) {
      const chunks = chunkForJsonString(stringified, maxBytes)
      const emissions: ContextEmission[] = [{ level: 'warn', message: 'Log context is too large', context: { size } }]
      for (const [i, data] of chunks.entries()) {
        emissions.push({
          level: 'warn',
          message: 'Removed context',
          context: { chunk: i + 1, chunks: chunks.length, data },
        })
      }
      return { context: { logger: '[Context removed]' }, emissions }
    }
  } catch {
    return {
      context: { logger: '[Context removed]' },
      emissions: [{ level: 'error', message: 'Failed to serialise log context' }],
    }
  }

  return { context: ctx, emissions: [] }
}
