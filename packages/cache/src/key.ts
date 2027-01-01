import type { CacheKeyValue } from './types.js'

const SEPARATOR = ':'

// The separator, the glob characters Redis `MATCH` understands, and `%`
// itself, so that encoding stays reversible.
const RESERVED = /[%:*?[\]\\]/g

/**
 * Percent-encodes the characters that would let one attribute value spill
 * into the next key segment or act as a wildcard during invalidation.
 */
export const encodeSegment = (value: CacheKeyValue): string =>
  String(value).replace(RESERVED, char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

const assertKeyValue = (entity: string, attribute: string, value: unknown): CacheKeyValue => {
  if (typeof value === 'string' && value !== '') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new TypeError(
    `Cache entity "${entity}" needs a non-empty string or a finite number for key attribute "${attribute}"`,
  )
}

/** Builds the key of one entry. Every attribute must be present. */
export const buildKey = (
  prefix: string,
  entity: string,
  attributes: readonly string[],
  id: Readonly<Record<string, unknown>>,
): string =>
  [
    prefix,
    entity,
    ...attributes.map(attribute => encodeSegment(assertKeyValue(entity, attribute, id[attribute]))),
  ].join(SEPARATOR)

/**
 * Builds a `MATCH` pattern covering every entry whose attributes equal the
 * ones given. Missing attributes become `*`. Returns an exact key, with
 * `exact: true`, when no attribute is missing.
 */
export const buildPattern = (
  prefix: string,
  entity: string,
  attributes: readonly string[],
  id: Readonly<Record<string, unknown>>,
): { pattern: string; exact: boolean } => {
  let exact = true
  const segments = attributes.map(attribute => {
    const value = id[attribute]
    if (value === undefined) {
      exact = false
      return '*'
    }
    return encodeSegment(assertKeyValue(entity, attribute, value))
  })
  return { pattern: [prefix, entity, ...segments].join(SEPARATOR), exact }
}
