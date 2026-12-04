import { describe, expect, test } from 'bun:test'
import { seedProject } from '../../src/core/seed'
import {
  activeClipsAt, clipSourceTime, groupSlice, regionFeeds, regionStack, resolveLeaves, resolveSignal, sourceDuration, wouldCycle,
} from '../../src/core/resolve'
import { setFeed, setLayerTarget, deleteEntity } from '../../src/core/entities'
import { diffDocs } from '../../src/core/store/project'

const doc = seedProject()
const main = doc.timelines[0]

describe('durations & time mapping', () => {
  test('playlist duration = sum of items (Lobby Loop 04:32)', () => {
    expect(sourceDuration(doc, { kind: 'playlist', id: 'pl_lobby' })).toBe(272)
  })
  test('loop & ping-pong source time', () => {
    const c = { ...main.clips[0], start: 10, in: 0, out: 100, speed: 1, mode: 'loop' as const }
    expect(clipSourceTime(c, 10 + 45, 42)).toBeCloseTo(3)
    expect(clipSourceTime({ ...c, mode: 'pingpong' }, 10 + 45, 42)).toBeCloseTo(39)
    expect(clipSourceTime({ ...c, mode: 'once' }, 10 + 45, 42)).toBe(42)
  })
  test('active clips at playhead', () => {
    expect(activeClipsAt(main, 50).map((c) => c.id).sort()).toEqual(['c_finale', 'c_forest', 'c_particles'])
  })
})

describe('precomps', () => {
  test('playlist clip on a timeline resolves to the right asset', () => {
    // c_lobby starts at 146 on Main Show; 146+50 → Lobby Loop local 50 → item 2 (Forest) at 8s
    const leaves = resolveLeaves(doc, { kind: 'timeline', id: 'tl_main' }, 196)
    const forest = leaves.find((l) => l.assetId === 'a_forest')
    expect(forest?.time).toBeCloseTo(8)
    expect(forest?.path).toContain('c_lobby')
  })
  test('cycle detection', () => {
    const d = seedProject()
    d.timelines[1].clips.push({ ...d.timelines[0].clips[0], id: 'x', layerId: 'lr1', source: { kind: 'timeline', id: 'tl_main' } })
    expect(wouldCycle(d, 'tl_main', { kind: 'timeline', id: 'tl_rehearsal' })).toBe(true)
    expect(wouldCycle(d, 'tl_main', { kind: 'playlist', id: 'pl_lobby' })).toBe(false)
    expect(resolveLeaves(d, { kind: 'timeline', id: 'tl_rehearsal' }, 0).length).toBeGreaterThan(0) // no infinite loop
  })
  test('missing source is flagged', () => {
    const leaves = resolveLeaves(doc, { kind: 'timeline', id: 'tl_main' }, 160)
    expect(leaves.some((l) => l.missing)).toBe(true)
  })
})

describe('routing & signal', () => {
  test('group layer reaches every member region with its own slice', () => {
    const f = regionFeeds(doc)
    expect(f.r_center[0]).toMatchObject({ via: 'layer', timelineId: 'tl_main', groupId: 'g_stena' })
    expect(groupSlice(doc, 'r_center')).toMatchObject({ u0: 1 / 3, u1: 2 / 3 })
    const st = regionStack(doc, 'r_center', () => 10)
    expect(st.map((l) => l.assetId)).toContain('a_intro')
  })
  test('LIVE needs content + an online mapped PC; offline PC → warning', () => {
    const sig = resolveSignal(doc, (id) => (id === 'pc_led' ? 'offline' : 'online'))
    expect(sig.regions.r_center.live).toBe(true)
    expect(sig.regions.r_tv.live).toBe(false)
    expect(sig.regions.r_tv.warnings.join()).toContain('LED-CTRL is offline')
    expect(sig.assetPCs.a_intro).toContain('pc_hd')
  })
  test('feed XOR layer target', () => {
    const d = seedProject()
    const ch = setFeed(d, { kind: 'region', id: 'r_1' }, { kind: 'asset', id: 'a_led' })
    expect(ch.replaced.length).toBe(2) // l3, l4 targeted Region 1
    expect(d.timelines[0].layers.find((l) => l.id === 'l3')!.target).toBeNull()
    const ch2 = setLayerTarget(d, 'tl_main', 'l3', { kind: 'region', id: 'r_1' })
    expect(ch2.replaced[0]).toContain('LED_Pattern_A')
    expect(d.regions.find((r) => r.id === 'r_1')!.feed).toBeNull()
  })
  test('deleting a region clears mappings, groups and targets', () => {
    const d = seedProject()
    deleteEntity(d, { kind: 'region', id: 'r_1' })
    expect(d.mappings.some((m) => m.regionId === 'r_1')).toBe(false)
    expect(d.timelines[0].layers.find((l) => l.id === 'l3')!.target).toBeNull()
  })
})

test('preview diff counts changed entities', () => {
  const a = seedProject(), b = seedProject()
  b.regions[0].name = 'X'
  b.timelines[0].clips[0].start = 5
  expect(diffDocs(b, a).sort()).toEqual(['regions:r_left', 'timelines:tl_main'])
})
