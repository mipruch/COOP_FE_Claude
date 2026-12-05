import { describe, expect, test } from 'bun:test'
import type { Clip, Timeline } from '../../src/core/model'
import { identity } from '../../src/core/model'
import { clipEnd } from '../../src/core/resolve'
import {
  clipsInRange, cueAfter, cueBefore, cuesCrossed, insertClip, moveClips, pasteClips, reorderLayer, resolveOverlap, rippleDelete,
  replaceClipSource, roundFrame, snap, snapTargets, splitClip, tickStep, trimClip, trimTo,
} from '../../src/modules/timeline/ops'

const clip = (id: string, layerId: string, start: number, len: number, extra: Partial<Clip> = {}): Clip => ({
  id, layerId, name: id, source: { kind: 'asset', id: 'a' }, start, in: 0, out: len, speed: 1, mode: 'once',
  transform: identity(), opacity: 1, blend: 'normal', volume: 1, ...extra,
})
const layer = (id: string) => ({ id, name: id, color: '#fff', target: null, opacity: 1, volume: 1, visible: true, locked: false })
function tl(clips: Clip[]): Timeline {
  return { id: 't', name: 'T', duration: 100, loop: false, fps: 25, layers: [layer('L1'), layer('L2')], clips, cues: [{ id: 'q1', name: 'A', time: 10 }, { id: 'q2', name: 'B', time: 50 }] }
}
const get = (t: Timeline, id: string) => t.clips.find((c) => c.id === id)!
const span = (t: Timeline, id: string) => [get(t, id).start, clipEnd(get(t, id))]

describe('snap', () => {
  test('nearest target within threshold wins', () => {
    expect(snap([10, 20], [21.5, 9], 2)).toBe(-1)
    expect(snap([10], [30], 2)).toBeNull()
  })
  test('targets are 0, other clip edges and cues', () => {
    const t = tl([clip('a', 'L1', 0, 5), clip('b', 'L1', 20, 5)])
    expect(snapTargets(t, ['a']).sort((x, y) => x - y)).toEqual([0, 10, 20, 25, 50])
  })
})

describe('overlap = trim the clip underneath', () => {
  test('tail, head, inside (split) and fully covered', () => {
    const t = tl([clip('under', 'L1', 0, 30), clip('top', 'L1', 10, 5)])
    resolveOverlap(t, 'top')
    expect(t.clips.length).toBe(3) // under was split around top
    expect(span(t, 'under')).toEqual([0, 10])
    const right = t.clips.find((c) => !['under', 'top'].includes(c.id))!
    expect([right.start, clipEnd(right), right.in]).toEqual([15, 30, 15])

    const t2 = tl([clip('u', 'L1', 0, 10), clip('v', 'L1', 20, 10), clip('w', 'L1', 40, 2), clip('top', 'L1', 8, 15)])
    resolveOverlap(t2, 'top')
    expect(span(t2, 'u')).toEqual([0, 8])
    expect(span(t2, 'v')).toEqual([23, 30])
    expect(get(t2, 'v').in).toBe(3)
    resolveOverlap(t2, 'w') // no overlap → untouched
    expect(t2.clips.length).toBe(4)
    get(t2, 'top').start = 0; get(t2, 'top').out = 50
    resolveOverlap(t2, 'top')
    expect(t2.clips.map((c) => c.id)).toEqual(['top'])
  })
  test('other layers are never touched', () => {
    const t = tl([clip('a', 'L2', 0, 30), clip('top', 'L1', 10, 5)])
    resolveOverlap(t, 'top')
    expect(span(t, 'a')).toEqual([0, 30])
  })
})

describe('move', () => {
  test('moves in time and across layers, clamped to 0 and to existing layers', () => {
    const t = tl([clip('a', 'L1', 5, 5), clip('b', 'L1', 20, 5)])
    moveClips(t, ['a', 'b'], -10, 3)
    expect(span(t, 'a')).toEqual([0, 5])
    expect(span(t, 'b')).toEqual([15, 20])
    expect(get(t, 'a').layerId).toBe('L2')
  })
  test('moved clips overwrite, but never each other', () => {
    const t = tl([clip('a', 'L1', 0, 10), clip('b', 'L1', 10, 10), clip('x', 'L2', 0, 30)])
    moveClips(t, ['a', 'b'], 5, 1)
    expect(span(t, 'a')).toEqual([5, 15])
    expect(span(t, 'b')).toEqual([15, 25]) // a didn't trim b
    expect(span(t, 'x')).toEqual([0, 5])
    expect(t.clips.filter((c) => c.layerId === 'L2').map((c) => clipEnd(c)).sort((x, y) => x - y)).toEqual([5, 15, 25, 30])
  })
})

describe('trim', () => {
  test('in-point stops at source start, out-point at source duration in once mode', () => {
    const c = clip('a', 'L1', 10, 10, { in: 2, out: 12 })
    trimClip(c, 'in', -5)
    expect([c.start, c.in, clipEnd(c)]).toEqual([8, 0, 20])
    trimClip(c, 'out', 100, 15)
    expect(clipEnd(c)).toBe(23)
    trimClip(c, 'out', 100) // loop mode: unlimited
    expect(clipEnd(c)).toBe(123)
  })
  test('speed scales source time; a clip never gets shorter than one frame', () => {
    const c = clip('a', 'L1', 0, 10, { speed: 2 }) // 5 s on the timeline
    trimClip(c, 'out', -1)
    expect(c.out).toBe(8)
    trimClip(c, 'in', 100)
    expect(clipEnd(c) - c.start).toBeCloseTo(0.04)
  })
  test('trim to playhead (Q / W)', () => {
    const c = clip('a', 'L1', 10, 10)
    trimTo(c, 'in', 12); trimTo(c, 'out', 18)
    expect([c.start, c.in, c.out]).toEqual([12, 2, 8])
  })
})

describe('split / ripple / insert / paste', () => {
  test('split keeps source continuity', () => {
    const t = tl([clip('a', 'L1', 10, 20, { in: 5, out: 25 })])
    const id = splitClip(t, 'a', 15)!
    expect([get(t, 'a').out, get(t, id).in, get(t, id).start]).toEqual([10, 10, 15])
    expect(splitClip(t, 'a', 10)).toBeNull() // at an edge
  })
  test('ripple delete closes the gap on that layer only', () => {
    const t = tl([clip('a', 'L1', 0, 10), clip('b', 'L1', 10, 10), clip('c', 'L1', 25, 5), clip('x', 'L2', 30, 5)])
    rippleDelete(t, ['b'])
    expect(span(t, 'c')).toEqual([15, 20])
    expect(span(t, 'x')).toEqual([30, 35])
  })
  test('insert overwrites; ripple insert pushes later clips and splits a cut clip', () => {
    const t = tl([clip('a', 'L1', 0, 20)])
    insertClip(t, clip('n', 'L1', 5, 5))
    expect(t.clips.length).toBe(3)
    const t2 = tl([clip('a', 'L1', 0, 20), clip('b', 'L1', 30, 5)])
    insertClip(t2, clip('n', 'L1', 5, 5), true)
    expect(span(t2, 'a')).toEqual([0, 5])
    expect(span(t2, 'b')).toEqual([35, 40])
    const tail = t2.clips.find((c) => !['a', 'b', 'n'].includes(c.id))!
    expect([tail.start, tail.in]).toEqual([10, 5])
  })
  test('paste keeps relative timing at the playhead', () => {
    const t = tl([])
    const ids = pasteClips(t, [clip('a', 'L2', 10, 5), clip('b', 'Lx', 20, 5)], 50, 'L1')
    expect(ids.map((id) => [get(t, id).start, get(t, id).layerId])).toEqual([[50, 'L2'], [60, 'L1']])
  })
})

describe('layers, marquee, cues, ruler', () => {
  test('reorder layer', () => {
    const t = tl([])
    t.layers.push(layer('L3'))
    reorderLayer(t, 'L1', 3)
    expect(t.layers.map((l) => l.id)).toEqual(['L2', 'L3', 'L1'])
    reorderLayer(t, 'L1', 0)
    expect(t.layers.map((l) => l.id)).toEqual(['L1', 'L2', 'L3'])
  })
  test('marquee hits clips intersecting the box', () => {
    const t = tl([clip('a', 'L1', 0, 10), clip('b', 'L2', 12, 5), clip('c', 'L2', 30, 5)])
    expect(clipsInRange(t, 8, 13, 0, 1)).toEqual(['a', 'b'])
    expect(clipsInRange(t, 8, 13, 1, 1)).toEqual(['b'])
  })
  test('prev / next cue and cue crossing', () => {
    const t = tl([])
    expect(cueAfter(t, 10)?.id).toBe('q2')
    expect(cueBefore(t, 10)?.id).toBeUndefined()
    expect(cuesCrossed(t, 49.9, 50.01).map((q) => q.id)).toEqual(['q2'])
    expect(cuesCrossed(t, 0, 60)).toEqual([]) // a seek, not playback
  })
  test('tick step keeps labels apart', () => {
    expect(tickStep(3.83)).toBe(30)
    expect(tickStep(100)).toBe(1)
  })
  test('zoomed in close, ticks are whole frames that divide a second', () => {
    expect(tickStep(1000)).toBe(5 / 25) // 25 fps: 1 or 5 frames; 1 frame = 40 px is too tight
    expect(tickStep(1000, 90, 30)).toBe(3 / 30)
    expect(tickStep(1000, 90, 24)).toBe(3 / 24)
  })
})

describe('frame rate', () => {
  test('roundFrame and the one-frame minimum follow the timeline fps (25 by default)', () => {
    expect(roundFrame(1.03)).toBe(1.04)
    expect(roundFrame(1.03, 30)).toBeCloseTo(1 + 1 / 30)
    const c = clip('a', 'L1', 0, 10)
    trimClip(c, 'in', 100, Infinity, 50)
    expect(clipEnd(c) - c.start).toBeCloseTo(0.02)
  })
})

describe('replace a clip’s source (drop an asset on a clip)', () => {
  const placed = () => tl([clip('a', 'L2', 12, 20, { in: 5, out: 25, speed: 1, mode: 'once', opacity: 0.5, blend: 'screen', transform: { ...identity(), pos: { x: 3, y: 0, z: 0 } } })])
  test('keeps start, layer, transform and compositing; plays the new source from 0 for the old length', () => {
    const t = placed()
    replaceClipSource(t, 'a', { kind: 'asset', id: 'b' }, 'B.mov', 60)
    const c = get(t, 'a')
    expect([c.source.id, c.name, c.start, c.layerId, c.in, c.out, c.opacity, c.blend, c.transform.pos.x]).toEqual(['b', 'B.mov', 12, 'L2', 0, 20, 0.5, 'screen', 3])
  })
  test('a shorter source shortens the clip; loops and stills (maxOut Infinity) keep the length', () => {
    const t = placed()
    replaceClipSource(t, 'a', { kind: 'asset', id: 'b' }, 'B', 8)
    expect(span(t, 'a')).toEqual([12, 20])
    const u = placed()
    replaceClipSource(u, 'a', { kind: 'asset', id: 'img' }, 'Still')
    expect(span(u, 'a')).toEqual([12, 32])
  })
  test('speed: the timeline length stays (source seconds = length × speed)', () => {
    const t = tl([clip('a', 'L1', 0, 10, { speed: 2 })]) // 5 s on the timeline
    replaceClipSource(t, 'a', { kind: 'timeline', id: 't2' }, 'T2', 100)
    expect([get(t, 'a').out, clipEnd(get(t, 'a'))]).toEqual([10, 5])
  })
})
