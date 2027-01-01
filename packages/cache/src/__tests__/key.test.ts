import { describe, expect, it } from 'vitest'

import { buildKey, buildPattern, encodeSegment } from '../key.js'

describe('encodeSegment', () => {
  it('leaves ordinary values alone', () => {
    expect(encodeSegment('user_42-a.b@example.com')).toBe('user_42-a.b@example.com')
    expect(encodeSegment(42)).toBe('42')
  })

  it('encodes the separator, glob characters and the percent sign', () => {
    expect(encodeSegment('a:b')).toBe('a%3Ab')
    expect(encodeSegment('*?[]\\')).toBe('%2A%3F%5B%5D%5C')
    expect(encodeSegment('100%')).toBe('100%25')
  })
})

describe('buildKey', () => {
  it('joins the prefix, entity and attribute values in the declared order', () => {
    expect(buildKey('cache', 'user', ['orgId', 'userId'], { userId: 7, orgId: 'acme' })).toBe('cache:user:acme:7')
  })

  it('builds a key with no attributes', () => {
    expect(buildKey('cache', 'settings', [], {})).toBe('cache:settings')
  })

  it('keeps values that contain the separator from colliding', () => {
    const first = buildKey('cache', 'user', ['a', 'b'], { a: 'x:y', b: 'z' })
    const second = buildKey('cache', 'user', ['a', 'b'], { a: 'x', b: 'y:z' })
    expect(first).not.toBe(second)
  })

  it.each([undefined, null, '', Number.NaN, Infinity, {}, true])('rejects %j as an attribute value', value => {
    expect(() => buildKey('cache', 'user', ['userId'], { userId: value })).toThrow(TypeError)
  })
})

describe('buildPattern', () => {
  it('returns an exact key when every attribute is given', () => {
    expect(buildPattern('cache', 'user', ['orgId', 'userId'], { orgId: 'acme', userId: 7 })).toEqual({
      pattern: 'cache:user:acme:7',
      exact: true,
    })
  })

  it('uses a wildcard for each missing attribute', () => {
    expect(buildPattern('cache', 'user', ['orgId', 'userId'], { userId: 7 })).toEqual({
      pattern: 'cache:user:*:7',
      exact: false,
    })
    expect(buildPattern('cache', 'user', ['orgId', 'userId'], {})).toEqual({ pattern: 'cache:user:*:*', exact: false })
  })

  it('never lets a value act as a wildcard', () => {
    expect(buildPattern('cache', 'user', ['orgId', 'userId'], { orgId: '*' }).pattern).toBe('cache:user:%2A:*')
  })
})
