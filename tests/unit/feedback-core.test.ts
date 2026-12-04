import { expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { seedProject } from '../../src/core/seed'
import { fmtTC, groupFrame, groupOverlaps, groupSize, groupSlice, parseTC } from '../../src/core/resolve'
import { deleteEntity } from '../../src/core/entities'
import { useProject } from '../../src/core/store/project'
import { useRuntime } from '../../src/core/store/runtime'
import type { EntityRef } from '../../src/core/model'

const setPos = (d: ReturnType<typeof seedProject>, id: string, x: number, y: number) => { const r = d.regions.find((q) => q.id === id)!; r.pose.pos.x = x; r.pose.pos.y = y }

test('group frame: side by side = 5760×1080, slices are thirds', () => {
  const d = seedProject()
  expect(groupSize(d, 'g_stena')).toEqual({ width: 5760, height: 1080 })
  const s = groupSlice(d, 'r_center')!
  expect([s.u0, s.u1, s.v0, s.v1].map((n) => +n.toFixed(4))).toEqual([0.3333, 0.6667, 0, 1])
})

test('group frame: a vertical stack is 1920×3240 and slices run top → bottom', () => {
  const d = seedProject()
  setPos(d, 'r_left', 0, 1.08); setPos(d, 'r_center', 0, 0); setPos(d, 'r_right', 0, -1.08)
  expect(groupSize(d, 'g_stena')).toEqual({ width: 1920, height: 3240 })
  const top = groupSlice(d, 'r_left')!, bottom = groupSlice(d, 'r_right')!
  expect([top.u0, top.u1]).toEqual([0, 1])
  expect(+top.v0.toFixed(4)).toBe(0.6667) // v up: the top member shows the upper third
  expect(+bottom.v1.toFixed(4)).toBe(0.3333)
  expect(groupOverlaps(d, 'g_stena')).toEqual([])
})

test('group frame: overlapping projectors report their blend zones', () => {
  const d = seedProject()
  setPos(d, 'r_left', -1.68, 0); setPos(d, 'r_center', 0, 0); setPos(d, 'r_right', 1.68, 0) // 240 px overlaps
  expect(groupFrame(d, 'g_stena').width).toBe(5280)
  const o = groupOverlaps(d, 'g_stena')
  expect(o.map((x) => [x.a, x.b, x.w, x.h])).toEqual([['r_left', 'r_center', 240, 1080], ['r_center', 'r_right', 240, 1080]])
})

test('timecode format / parse round-trips frames', () => {
  expect(fmtTC(103.84, 25)).toBe('00:01:43:21')
  expect(fmtTC(0.12, 25)).toBe('00:00:00:03') // no float drift (0.12 × 25 = 2.9999…)
  expect(parseTC('00:01:43:21', 25)).toBeCloseTo(103.84, 6)
  expect(parseTC('01:00', 25)).toBe(1)
  expect(parseTC('50', 25)).toBe(2)
  expect(parseTC('00:00:00:30', 25)).toBeNull() // frame ≥ fps
  expect(parseTC('abc', 25)).toBeNull()
  expect(fmtTC(1.5, 30)).toBe('00:00:01:15')
})

test('shift-click selects the range between the anchor and the clicked item', () => {
  setActivePinia(createPinia())
  const rt = useRuntime()
  const list: EntityRef[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ kind: 'asset', id }))
  const ev = (o: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }> = {}) => ({ shiftKey: false, metaKey: false, ctrlKey: false, ...o })
  rt.clickSelect(list[1], ev(), list)
  rt.clickSelect(list[3], ev({ shiftKey: true }), list)
  expect(rt.selection.map((s) => s.id)).toEqual(['b', 'c', 'd'])
  expect(rt.primary?.id).toBe('d')
  rt.clickSelect(list[0], ev({ shiftKey: true }), list) // range re-anchors on b
  expect(rt.selection.map((s) => s.id).sort()).toEqual(['a', 'b'])
})

test('deleting a folder deletes what is inside', () => {
  const d = seedProject()
  const f = d.folders.find((x) => x.scope === 'pcs' && d.pcs.some((p) => p.folderId === x.id))!
  const inside = d.pcs.filter((p) => p.folderId === f.id).map((p) => p.id)
  deleteEntity(d, { kind: 'folder', id: f.id })
  expect(d.pcs.some((p) => inside.includes(p.id))).toBe(false)
  expect(d.mappings.some((m) => inside.includes(m.pcId))).toBe(false)
})

test('a live hot edit changes Preview and Live in one undo step, and undo restores both', () => {
  setActivePinia(createPinia())
  const pj = useProject()
  pj.setMode('preview')
  pj.commit('prepared', (d) => { d.timelines[0].name = 'Prepared' })
  const clipId = pj.doc.timelines[0].clips[0].id
  const x0 = pj.liveDoc.timelines[0].clips[0].transform.pos.x
  pj.commit('Move media', (d) => { d.timelines[0].clips.find((c) => c.id === clipId)!.transform.pos.x = 123 }, { live: true })
  expect(pj.liveDoc.timelines[0].clips[0].transform.pos.x).toBe(123)
  expect(pj.liveDoc.timelines[0].name).toBe('Main Show') // other prepared changes stay pending
  pj.undo()
  expect(pj.liveDoc.timelines[0].clips[0].transform.pos.x).toBe(x0)
  expect(pj.doc.timelines[0].clips[0].transform.pos.x).toBe(x0)
  pj.redo()
  expect(pj.liveDoc.timelines[0].clips[0].transform.pos.x).toBe(123)
})
