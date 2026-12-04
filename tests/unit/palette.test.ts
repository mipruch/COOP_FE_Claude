import { describe, expect, test } from 'bun:test'
import { fuzzy, recency, touch } from '../../src/modules/palette/fuzzy'

describe('palette fuzzy match', () => {
  test('diacritics/case-insensitive, indexes point into the original text', () => {
    expect(fuzzy('stena', 'Stěna')?.idx).toEqual([0, 1, 2, 3, 4])
    expect(fuzzy('LED', 'Show led-ctrl')?.idx).toEqual([5, 6, 7])
  })
  test('prefix > word start > inside word > subsequence', () => {
    const s = (q: string, t: string) => fuzzy(q, t)?.score ?? -1
    expect(s('map', 'Mapping')).toBeGreaterThan(s('map', 'Go to Mapping layout'))
    expect(s('map', 'Go to Mapping layout')).toBeGreaterThan(s('map', 'Bitmap'))
    expect(s('map', 'Bitmap')).toBeGreaterThan(s('gml', 'Go to Mapping layout'))
    expect(fuzzy('xyz', 'Mapping')).toBeNull()
  })
  test('subsequence prefers word starts and ignores query spaces', () => {
    expect(fuzzy('gm', 'Go to Mapping layout')?.idx).toEqual([0, 6])
    expect(fuzzy('new pl', 'New playlist')?.idx).toEqual([0, 1, 2, 4, 5])
    expect(fuzzy('tl', 'Take to Live')?.idx).toEqual([0, 8])
  })
  test('MRU recency', () => {
    touch('a'); touch('b'); touch('a')
    expect(recency('a')).toBe(0)
    expect(recency('b')).toBe(1)
    expect(recency('zzz')).toBe(Infinity)
  })
})
