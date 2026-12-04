import { describe, expect, test } from 'bun:test'
import { Vector3 } from 'three'
import { fitDistance, fitOrtho, groupPoses, mediaSize, placeRightOf, poseMatrix, uvMatrix, worldPose, zoomAt, FULL } from '../../src/modules/canvas/math'
import { seedProject } from '../../src/core/seed'
import { groupSlice } from '../../src/core/resolve'
import { identity, type Transform } from '../../src/core/model'
import { addRegion, addToTargetLayer, groupRegions, regionWorld, ungroup } from '../../src/modules/canvas/ops'

const P = (x: number, y: number, z: number, ry = 0): Transform => ({ pos: { x, y, z }, rot: { x: 0, y: ry, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
const apply = (m: number[], s: number, t: number) => [m[0] * s + m[1] * t + m[2], m[3] * s + m[4] * t + m[5]]
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5))

describe('camera framing', () => {
  test('fitOrtho: wide box is limited by width, tall by height', () => {
    const v = fitOrtho({ minX: -3, maxX: 3, minY: 1, maxY: 2 }, 2, 0)
    expect(v).toEqual({ cx: 0, cy: 1.5, h: 3 })
    expect(fitOrtho({ minX: 0, maxX: 1, minY: 0, maxY: 4 }, 2, 0.1).h).toBeCloseTo(4.8)
  })
  test('fitDistance: sphere touches the narrower half-angle', () => {
    expect(fitDistance(1, 90, 1)).toBeCloseTo(Math.SQRT2)
    expect(fitDistance(1, 90, 0.5)).toBeGreaterThan(fitDistance(1, 90, 1)) // portrait → horizontal fov limits
  })
  test('zoomAt keeps the cursor point fixed', () => {
    const v = { cx: 0, cy: 0, h: 10 }
    const z = zoomAt(v, 2, 1, 0.5)
    expect(z.h).toBe(5)
    // world point under the cursor: offset from centre scales with h
    expect(2 - z.cx).toBeCloseTo((2 - v.cx) * 0.5)
    expect(1 - z.cy).toBeCloseTo((1 - v.cy) * 0.5)
  })
})

describe('layout & grouping', () => {
  test('placeRightOf leaves a gap after the rightmost edge', () => {
    expect(placeRightOf([{ x: 0, w: 2 }, { x: 4, w: 1 }], 2, 0.2)).toBeCloseTo(4.5 + 0.2 + 1)
    expect(placeRightOf([], 2)).toBe(0)
  })
  test('grouping preserves world positions and sorts members left→right', () => {
    const worlds = [{ id: 'b', pose: P(3, 2, 0) }, { id: 'a', pose: P(1, 2, 0) }]
    const { group, members } = groupPoses(worlds)
    expect(group.pos).toEqual({ x: 2, y: 2, z: 0 })
    expect(members.map((m) => m.id)).toEqual(['a', 'b'])
    expect(members[0].pose.pos).toEqual({ x: -1, y: 0, z: 0 })
    for (const m of members) {
      const w = worldPose(group, m.pose)
      const orig = worlds.find((x) => x.id === m.id)!.pose
      close([w.pos.x, w.pos.y, w.pos.z], [orig.pos.x, orig.pos.y, orig.pos.z])
    }
  })
  test('rotated regions on a side wall keep their world pose and get local rotation 0', () => {
    const worlds = [{ id: 'a', pose: P(-4.5, 1.6, 1, Math.PI / 2) }, { id: 'b', pose: P(-4.5, 1.6, 3, Math.PI / 2) }]
    const { group, members } = groupPoses(worlds)
    for (const m of members) {
      expect(m.pose.rot.y).toBeCloseTo(0)
      const p = new Vector3().applyMatrix4(poseMatrix(group).multiply(poseMatrix(m.pose)))
      const o = worlds.find((x) => x.id === m.id)!.pose.pos
      close([p.x, p.y, p.z], [o.x, o.y, o.z])
    }
    // facing +x, "left" (local -x) is world +z → b (z=3) is the left one
    expect(members.map((m) => m.id)).toEqual(['b', 'a'])
  })
})

describe('content UVs', () => {
  test('mediaSize honours fit / fill / stretch / original', () => {
    expect(mediaSize('fit', 1920, 1080, 1000, 1000)).toEqual({ w: 1080, h: 1080 })
    expect(mediaSize('fill', 1920, 1080, 1000, 1000)).toEqual({ w: 1920, h: 1920 })
    expect(mediaSize('stretch', 1920, 1080, 10, 10)).toEqual({ w: 1920, h: 1080 })
    expect(mediaSize('original', 1920, 1080, 640, 360)).toEqual({ w: 640, h: 360 })
  })
  test('identity transform on a full frame maps UV 1:1', () => {
    const m = uvMatrix(FULL, 1920, 1080, { w: 1920, h: 1080 }, identity())
    close(apply(m, 0, 0), [0, 0]); close(apply(m, 1, 1), [1, 1]); close(apply(m, 0.25, 0.75), [0.25, 0.75])
  })
  test('group members show their slice of one spanning video (UC7)', () => {
    const doc = seedProject()
    const s = groupSlice(doc, 'r_center')!
    expect(s.u0).toBeCloseTo(1 / 3); expect(s.u1).toBeCloseTo(2 / 3)
    const m = uvMatrix({ ...s, v0: 0, v1: 1 }, 5760, 1080, { w: 5760, h: 1080 }, null)
    close(apply(m, 0, 0.5), [1 / 3, 0.5]); close(apply(m, 1, 0.5), [2 / 3, 0.5])
  })
  test('clip transform offsets (px) and scales the media inside the frame', () => {
    const t = identity(); t.pos.x = 960; t.scale.x = 0.5; t.scale.y = 0.5
    const m = uvMatrix(FULL, 1920, 1080, { w: 1920, h: 1080 }, t)
    // media centre now at frame x = 0.5 + 960/1920 = 1.0 → surface right edge, vertical centre
    close(apply(m, 1, 0.5), [0.5, 0.5])
    close(apply(m, 0.75, 0.5), [0, 0.5]) // its left edge
  })
  test('90° rotation swaps axes', () => {
    const t = identity(); t.rot.z = 90
    const m = uvMatrix(FULL, 1000, 1000, { w: 1000, h: 1000 }, t)
    close(apply(m, 1, 0.5), [0.5, 0]) // surface right → media bottom
  })
})

describe('document ops', () => {
  test('group → ungroup round-trips world placement', () => {
    const doc = seedProject()
    const before = regionWorld(doc, 'r_left')!
    ungroup(doc, 'g_stena')
    expect(doc.timelines[0].layers[0].target).toBeNull() // layers lose the dissolved group as target
    const gid = groupRegions(doc, ['r_right', 'r_left', 'r_center'])!
    const g = doc.groups.find((x) => x.id === gid)!
    expect(g.regionIds).toEqual(['r_left', 'r_center', 'r_right'])
    const after = regionWorld(doc, 'r_left')!
    close([after.pos.x, after.pos.y, after.pos.z], [before.pos.x, before.pos.y, before.pos.z])
  })
  test('regrouping all members of a group drops the emptied group', () => {
    const doc = seedProject()
    groupRegions(doc, ['r_left', 'r_center', 'r_right', 'r_1'])
    expect(doc.groups.some((g) => g.id === 'g_stena')).toBe(false)
    expect(regionWorld(doc, 'r_1')!.pos.x).toBeCloseTo(-4.5)
    expect(regionWorld(doc, 'r_center')!.pos.y).toBeCloseTo(1.6)
  })
  test('addRegion places a 1920×1080 region right of everything, or at the end of a group', () => {
    const doc = seedProject()
    const id = addRegion(doc)
    const r = doc.regions.find((x) => x.id === id)!
    expect([r.width, r.height, r.groupId]).toEqual([1920, 1080, null])
    expect(r.pose.pos.x).toBeCloseTo(4.5 + 0.96 + 0.2 + 0.96)
    const m = addRegion(doc, 'g_stena')
    expect(doc.groups[0].regionIds.at(-1)).toBe(m)
    expect(doc.regions.find((x) => x.id === m)!.pose.pos.x).toBeCloseTo(1.92 + 1.92)
  })
  test('drop to timeline reuses the layer targeting the region, else creates one at the top', () => {
    const doc = seedProject()
    const a = addToTargetLayer(doc, 'tl_main', { kind: 'region', id: 'r_1' }, { kind: 'asset', id: 'a_logo' }, 135)
    expect([a.created, a.layerId]).toEqual([false, 'l3'])
    const b = addToTargetLayer(doc, 'tl_main', { kind: 'region', id: 'r_tv' }, { kind: 'asset', id: 'a_logo' }, 10)
    expect(b.created).toBe(true)
    expect(doc.timelines[0].layers[0].id).toBe(b.layerId)
    expect(doc.regions.find((x) => x.id === 'r_tv')!.feed).toBeNull() // feed XOR layer
    expect(b.replaced.length).toBe(1)
    const c = doc.timelines[0].clips.find((x) => x.id === b.clipId)!
    expect([c.start, c.out]).toEqual([10, 20])
  })
})

test('grouping regions with different orientations keeps the group unrotated and members in place', () => {
  const side = { pos: { x: -4.5, y: 1.6, z: 2.5 }, rot: { x: 0, y: Math.PI / 2, z: 0 }, scale: { x: 1, y: 1, z: 1 } }
  const front = { pos: { x: 3, y: 1.6, z: 0 }, rot: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }
  const { group, members } = groupPoses([{ id: 'a', pose: side }, { id: 'b', pose: front }])
  expect(group.rot).toEqual({ x: 0, y: 0, z: 0 })
  const a = members.find((m) => m.id === 'a')!
  expect(a.pose.rot.y).toBeCloseTo(Math.PI / 2)
  expect(worldPose(group, a.pose).pos.x).toBeCloseTo(-4.5)
})
