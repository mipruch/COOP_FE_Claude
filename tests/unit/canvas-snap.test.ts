import { describe, expect, test } from 'bun:test'
import { snapRect } from '../../src/modules/canvas/math'
import { addRegion, localRect, snapTargets } from '../../src/modules/canvas/ops'
import { seedProject } from '../../src/core/seed'
import { groupFrame, groupSlice } from '../../src/core/resolve'

const box = (minX: number, minY: number, w: number, h: number) => ({ minX, minY, maxX: minX + w, maxY: minY + h })

describe('snapRect', () => {
  const other = box(0, 0, 10, 10)
  test('an edge within tolerance snaps onto the nearest edge / centre, with guides', () => {
    const s = snapRect(box(10.6, 3, 4, 4), [other], 1) // left edge 0.6 right of the other's right edge
    expect(s.dx).toBeCloseTo(-0.6)
    expect(s.dy).toBe(0) // centres already level
    expect(s.guides).toEqual([{ axis: 'x', at: 10, from: 0, to: 10 }, { axis: 'y', at: 5, from: 0, to: 14 }])
  })
  test('centres align; out of tolerance nothing moves', () => {
    expect(snapRect(box(2.7, 20, 4, 4), [other], 0.5).dx).toBeCloseTo(0.3) // centre 4.7 → 5
    expect(snapRect(box(30, 30, 4, 4), [other], 1)).toEqual({ dx: 0, dy: 0, guides: [] })
  })
})

describe('group layout in 2D', () => {
  test('a vertical stack spans one portrait frame; a new member goes right of the bounding box, top-aligned', () => {
    const doc = seedProject()
    const g = doc.groups[0]
    doc.regions.filter((r) => r.groupId === g.id).forEach((r, i) => { r.pose.pos.x = 0; r.pose.pos.y = 1.08 - i * 1.08 }) // 1 × 3 stack
    expect([groupFrame(doc, g.id).width, groupFrame(doc, g.id).height]).toEqual([1920, 3240])
    const s = groupSlice(doc, g.regionIds[0])! // the top member shows the top third
    expect([s.u0, s.u1, s.v0, s.v1].map((v) => Math.round(v * 300))).toEqual([0, 300, 200, 300])
    const id = addRegion(doc, g.id)
    const r = localRect(doc, { kind: 'region', id })!
    expect([r.minX, r.maxX, r.minY, r.maxY].map((v) => Math.round(v * 1000))).toEqual([960, 2880, 540, 1620])
    // a member snaps to its siblings and to their bounding box
    expect(snapTargets(doc, [{ kind: 'region', id }]).length).toBe(4)
  })
})
