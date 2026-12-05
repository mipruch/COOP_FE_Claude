import { describe, expect, test } from 'bun:test'
import { seedProject } from '../../src/core/seed'
import type { Clip, ProjectDoc, Transform } from '../../src/core/model'
import { identity } from '../../src/core/model'
import { regionLoops, regionStack, resolveLeaves, resolveSignal, sourceDuration, wouldLoopRegion } from '../../src/core/resolve'
import { deleteEntity } from '../../src/core/entities'
import { apply, inv, mul, placeLeaf, sliceAff } from '../../src/core/place'
import { FULL, uvMatrix } from '../../src/modules/canvas/math'

const tf = (x: number, y: number, s = 1): Transform => ({ ...identity(), pos: { x, y, z: 0 }, scale: { x: s, y: s, z: 1 } })
const clip = (id: string, layerId: string, source: Clip['source'], transform = identity()): Clip =>
  ({ id, layerId, name: id, source, start: 0, in: 0, out: 60, speed: 1, mode: 'once', transform, opacity: 1, blend: 'normal', volume: 1 })

/**
 * The Watchout-style setup: a Full HD "Presentation" region (sent to the preview monitor) made of two layers –
 * a video and a logo in the corner – and its output placed twice, side by side, on a 10000×2400 wall.
 * Everything lives on one timeline, like Watchout's main timeline.
 */
function show(): ProjectDoc {
  const d = seedProject()
  d.regions.push(
    { id: 'r_pres', name: 'Presentation', width: 1920, height: 1080, groupId: null, feed: null, scaling: 'fit', pose: identity() },
    { id: 'r_wall', name: 'Wall', width: 10000, height: 2400, groupId: null, feed: null, scaling: 'fit', pose: identity() },
  )
  d.timelines.push({
    id: 'tl_show', name: 'Show', duration: 60, loop: true, fps: 25, cues: [],
    layers: [
      { id: 'L_wall', name: 'Wall', color: '#fff', target: { kind: 'region', id: 'r_wall' }, opacity: 1, volume: 1, visible: true, locked: false },
      { id: 'L_logo', name: 'Logo', color: '#fff', target: { kind: 'region', id: 'r_pres' }, opacity: 1, volume: 1, visible: true, locked: false },
      { id: 'L_video', name: 'Video', color: '#fff', target: { kind: 'region', id: 'r_pres' }, opacity: 1, volume: 1, visible: true, locked: false },
    ],
    clips: [
      clip('c_video', 'L_video', { kind: 'asset', id: 'a_forest' }),
      clip('c_logo', 'L_logo', { kind: 'asset', id: 'a_logostill' }, tf(800, 400, 0.1)),
      clip('c_wallL', 'L_wall', { kind: 'region', id: 'r_pres' }, tf(-2500, 0, 0.5)),
      clip('c_wallR', 'L_wall', { kind: 'region', id: 'r_pres' }, tf(2500, 0, 0.5)),
    ],
  })
  return d
}
const clock = () => 12

describe('placement math', () => {
  test('a leaf without nested frames lands exactly where uvMatrix samples it', () => {
    const t = tf(100, 50, 0.5); t.rot.z = 30
    const pl = placeLeaf('fit', 1920, 1080, { transform: t }, 3840, 2160)
    const a = mul(inv(pl.media), sliceAff(FULL, 1920, 1080)), b = uvMatrix(FULL, 1920, 1080, { w: 1920, h: 1080 }, t)
    a.forEach((x, i) => expect(x).toBeCloseTo(b[i]))
    expect(pl.clips).toEqual([])
  })
})

describe('region output as a clip source (live precomp)', () => {
  test('the wall shows both layers of the presentation twice, on the presentation\'s own transport and decoders', () => {
    const d = show()
    const own = regionStack(d, 'r_pres', clock)
    const wall = regionStack(d, 'r_wall', clock)
    expect(own.map((l) => l.assetId)).toEqual(['a_forest', 'a_logostill'])
    expect(wall.map((l) => `${l.path[0]}:${l.assetId}`)).toEqual(['c_wallL:a_forest', 'c_wallL:a_logostill', 'c_wallR:a_forest', 'c_wallR:a_logostill'])
    for (const l of wall) {
      expect(l.frames?.[0]).toMatchObject({ w: 1920, h: 1080, scaling: 'fit' })
      expect(l.transport).toBe('timeline:tl_show')
      // the very decoder slot the presentation region itself uses: both copies show its frame
      expect(l.slot).toBe(`r_pres:${l.path.slice(1).join('>')}`)
    }
    expect(wall[0].frames?.[0].t?.pos.x).toBe(-2500)
    expect(wall[2].frames?.[0].t?.pos.x).toBe(2500)
  })

  test('the 1920×1080 frame is fitted into the wall, then placed by the clip; the logo keeps its corner', () => {
    const d = show()
    const [video, logo] = regionStack(d, 'r_wall', clock)
    // fit: 1920×1080 → 4266.7×2400 on the 10000×2400 wall; clip scale 0.5 → 2133.3×1200 centred at x = -2500
    const pv = placeLeaf('fit', 10000, 2400, video, 3840, 2160)
    expect(apply(pv.media, 0, 0).x).toBeCloseTo(-2500 - 1066.67, 1)
    expect(apply(pv.media, 1, 1).y).toBeCloseTo(600, 1)
    expect(apply(pv.clips[0], 1, 0).x).toBeCloseTo(-2500 + 1066.67, 1)
    // logo at (800, 400) px of the presentation → ×(2.2222 · 0.5) on the wall
    const pl = placeLeaf('fit', 10000, 2400, logo, 3840, 2160)
    const c = apply(pl.media, 0.5, 0.5)
    expect(c.x).toBeCloseTo(-2500 + 800 * (2400 / 1080) * 0.5, 1)
    expect(c.y).toBeCloseTo(400 * (2400 / 1080) * 0.5, 1)
  })

  test('the wall\'s PCs get the presentation\'s files; an unmapped presentation is not a warning', () => {
    const d = show()
    d.mappings.push({ id: 'm_wall', pcId: 'pc_srv', outputId: 'o_srv_1', regionId: 'r_wall', crop: { x: 0, y: 0, w: 1, h: 1 } })
    const sig = resolveSignal(d, () => 'online')
    expect(sig.assetPCs.a_forest).toContain('pc_srv')
    expect(sig.assetPCs.a_logostill).toContain('pc_srv')
    expect(sig.regions.r_pres.warnings.join()).not.toContain('Not mapped')
    expect(sig.regions.r_wall.hasContent).toBe(true)
  })

  test('feedback loops are refused up front and render without the looping clip', () => {
    const d = show()
    expect(wouldLoopRegion(d, 'tl_show', 'L_wall', { kind: 'region', id: 'r_pres' })).toBe(false)
    expect(wouldLoopRegion(d, 'tl_show', 'L_logo', { kind: 'region', id: 'r_wall' })).toBe(true) // presentation would show the wall that shows it
    expect(wouldLoopRegion(d, 'tl_show', 'L_logo', { kind: 'region', id: 'r_pres' })).toBe(true) // itself
    expect(wouldLoopRegion(d, 'tl_show', null, { kind: 'region', id: 'r_pres' })).toBe(false) // a new, unrouted layer
    d.timelines.at(-1)!.clips.push(clip('c_loop', 'L_logo', { kind: 'region', id: 'r_wall' }))
    expect([...regionLoops(d)].sort()).toEqual(['r_pres', 'r_wall'])
    expect(regionStack(d, 'r_wall', clock).length).toBeGreaterThan(0) // no infinite recursion
    expect(resolveSignal(d, () => 'online').regions.r_pres.warnings.join()).toContain('feedback loop')
  })

  test('a grouped region used as a source shows its own slice of the group picture', () => {
    const d = seedProject()
    const leaves = resolveLeaves(d, { kind: 'region', id: 'r_center' }, 0, [], [], () => 10)
    expect(leaves.length).toBeGreaterThan(0)
    const l = leaves[0]
    expect(l.frames?.[1]).toMatchObject({ w: 5760, h: 1080, fit: 'original' })
    // Stěna is 5760×1080 (fill): the centre region shows media u ∈ [1/3, 2/3]
    const pl = placeLeaf('stretch', 1920, 1080, l, 3840, 2160)
    expect(apply(pl.media, 1 / 3, 0).x).toBeCloseTo(-960, 1)
    expect(apply(pl.media, 2 / 3, 0).x).toBeCloseTo(960, 1)
  })

  test('a live output has a length (for new clips) and deleting the region removes its clips', () => {
    const d = show()
    expect(sourceDuration(d, { kind: 'region', id: 'r_pres' })).toBe(60)
    deleteEntity(d, { kind: 'region', id: 'r_pres' })
    expect(d.timelines.at(-1)!.clips.some((c) => c.source.kind === 'region')).toBe(false)
    expect(regionStack(d, 'r_wall', clock)).toEqual([])
  })

  test('moving a nested timeline clip now moves its whole picture (precomp transform)', () => {
    const d = seedProject()
    d.regions[3].feed = null
    d.timelines[0].clips.push({ ...clip('c_pre', 'l3', { kind: 'timeline', id: 'tl_rehearsal' }, tf(300, 0)), start: 0, out: 20 })
    d.timelines[0].clips = d.timelines[0].clips.filter((c) => c.layerId !== 'l3' || c.id === 'c_pre')
    d.timelines[0].layers = d.timelines[0].layers.filter((l) => l.id !== 'l4')
    const [leaf] = regionStack(d, 'r_1', () => 5)
    expect(leaf.path).toEqual(['c_pre', 'c_r1'])
    const pl = placeLeaf('fit', 1920, 1080, leaf, 3840, 2160)
    expect(apply(pl.media, 0.5, 0.5).x).toBeCloseTo(300)
  })
})
