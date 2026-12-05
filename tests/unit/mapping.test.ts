import { describe, expect, test } from 'bun:test'
import { seedProject } from '../../src/core/seed'
import { autoLayout, buildEdges, buildNodes, canConnect, dragCrop, feedText, leafRect, mismatchOf, outsideOf, signalPath, targetNode, thumbSize } from '../../src/modules/mapping/graph'
import { FULL, uvMatrix } from '../../src/modules/canvas/math'
import { identity } from '../../src/core/model'

const online = () => 'online' as const

describe('crop editing', () => {
  const full = { x: 0, y: 0, w: 1, h: 1 }
  test('edges snap to ½ and ⅓; the crop may leave the frame, only a minimum size is kept', () => {
    expect(dragCrop(full, 'e', -0.49, 0).w).toBe(0.5)
    expect(dragCrop(full, 'w', 0.34, 0).x).toBeCloseTo(1 / 3)
    expect(dragCrop(full, 'se', 0.5, 0.5)).toEqual({ x: 0, y: 0, w: 1.5, h: 1.5 })
    expect(dragCrop({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 'move', 0.9, -0.9)).toEqual({ x: 1.1, y: -0.7, w: 0.3, h: 0.3 })
    expect(dragCrop(full, 'e', -2, 0).w).toBeCloseTo(0.02)
  })
  test('outside warning', () => {
    const doc = seedProject()
    const m = { ...doc.mappings[0], crop: { x: 0.5, y: 0, w: 1, h: 1 } }
    expect(outsideOf(doc, doc.mappings[0])).toBeUndefined()
    expect(outsideOf(doc, m)).toBe('Partly outside HDMI 1')
    expect(outsideOf(doc, { ...m, crop: { x: 1.2, y: 0, w: 1, h: 1 } })).toBe('Outside HDMI 1 – not visible')
  })
  test('shift keeps aspect', () => {
    const r = dragCrop(full, 'se', -0.4, 0, true)
    expect(r.w / r.h).toBeCloseTo(1)
    expect(r.w).toBeCloseTo(0.6)
  })
})

describe('thumbnails', () => {
  test('keep the aspect ratio of the resolution', () => {
    expect(thumbSize(1920, 1080, 136, 136)).toEqual({ w: 136, h: 77 })
    expect(thumbSize(3840, 1080, 138, 104)).toEqual({ w: 138, h: 39 })
    expect(thumbSize(1920, 3240, 206, 150)).toEqual({ w: 89, h: 150 }) // a vertical 1×3 stack
  })
  test('leafRect places media like the Canvas (scaling, clip transform)', () => {
    // fit: Full HD media in a portrait 1920×3240 frame is letterboxed in the middle
    expect(leafRect('fit', 1920, 3240, 1920, 1080, null)).toEqual({ cx: 960, cy: 1620, w: 1920, h: 1080, rot: -0 })
    expect(leafRect('fill', 1920, 3240, 1920, 1080, null)).toMatchObject({ w: 5760, h: 3240 })
    // a moved / rotated / scaled clip: the media's top-right corner must land where uvMatrix samples media uv (1, 1)
    const t = identity(); t.pos = { x: 100, y: 50, z: 0 }; t.rot.z = 30; t.scale = { x: 0.5, y: 0.8, z: 1 }
    const fw = 1920, fh = 1080
    const q = leafRect('fit', fw, fh, 1920, 1080, t)
    const [x, y] = [q.w / 2, -q.h / 2] // top-right in media px, y down
    const X = q.cx + x * Math.cos(q.rot) - y * Math.sin(q.rot), Y = q.cy + x * Math.sin(q.rot) + y * Math.cos(q.rot)
    const m = uvMatrix(FULL, fw, fh, { w: 1920, h: 1080 }, t)
    const u = X / fw, v = 1 - Y / fh
    expect(m[0] * u + m[1] * v + m[2]).toBeCloseTo(1)
    expect(m[3] * u + m[4] * v + m[5]).toBeCloseTo(1)
  })
})

describe('feed text', () => {
  test('group members read "via", layers read "Timeline · Layer", direct feeds their name', () => {
    const doc = seedProject()
    expect(feedText(doc, { kind: 'region', id: 'r_left' })).toBe('via Stěna')
    expect(feedText(doc, { kind: 'group', id: 'g_stena' })).toBe('Main Show · Main Projection, Overlay')
    expect(feedText(doc, { kind: 'region', id: 'r_tv' })).toBe('Lobby Loop')
    expect(feedText(doc, { kind: 'region', id: 'r_1' })).toBe('Main Show · Region 1, Region 1 Underlay')
  })
})

describe('mapping graph', () => {
  test('nodes: PCs left, groups collapse their member regions', () => {
    const doc = seedProject()
    const ids = buildNodes(doc).map((n) => n.id)
    expect(ids).toContain('pc:pc_hd')
    expect(ids).toContain('group:g_stena')
    expect(ids).toContain('region:r_1')
    expect(ids).not.toContain('region:r_left') // shown inside the Stěna group node
    expect(buildNodes(doc).find((n) => n.id === 'pc:pc_hd')!.position).toEqual(doc.graph.positions['pc:pc_hd'])
  })
  test('edges target the group node + member handle; offline / mismatch flags', () => {
    const doc = seedProject()
    const e = buildEdges(doc, (id) => (id === 'pc_led' ? 'offline' : 'online'))
    const m1 = e.find((x) => x.id === 'm1')!
    expect(m1).toMatchObject({ source: 'pc:pc_hd', sourceHandle: 'o_hd_1', target: 'group:g_stena', targetHandle: 'r_left' })
    expect(e.find((x) => x.id === 'm5')!.data!.offline).toBe(true)
    doc.regions.find((r) => r.id === 'r_1')!.width = 3840
    expect(mismatchOf(doc, doc.mappings.find((m) => m.id === 'm4')!)).toContain('1920×1080')
    expect(buildEdges(doc, online).find((x) => x.id === 'm4')!.data!.mismatch).toBeTruthy()
  })
  test('canConnect: output → region only, no duplicates', () => {
    const doc = seedProject()
    expect(canConnect(doc, { source: 'pc:pc_hd', sourceHandle: 'o_hd_1', target: 'region:r_1', targetHandle: 'r_1' })).toBe(true)
    expect(canConnect(doc, { source: 'pc:pc_hd', sourceHandle: 'o_hd_1', target: 'group:g_stena', targetHandle: 'r_left' })).toBe(false) // exists
    expect(canConnect(doc, { source: 'pc:pc_hd', sourceHandle: 'o_hd_1', target: 'group:g_stena', targetHandle: 'r_left' }, 'm1')).toBe(true)
    expect(canConnect(doc, { source: 'pc:pc_hd', sourceHandle: 'o_led_1', target: 'region:r_1', targetHandle: 'r_1' })).toBe(false) // foreign output
    expect(canConnect(doc, { source: 'region:r_1', sourceHandle: 'r_1', target: 'region:r_tv', targetHandle: 'r_tv' })).toBe(false)
    expect(canConnect(doc, { source: 'pc:pc_hd', sourceHandle: 'o_hd_1', target: 'region:r_left', targetHandle: 'r_left' })).toBe(false) // wrong node
  })
  test('autoLayout puts every node on a column and orders targets by their PCs', () => {
    const doc = seedProject()
    const pos = autoLayout(doc)
    expect(Object.keys(pos).length).toBe(buildNodes(doc).length)
    expect(pos['pc:pc_hd'].x).toBeLessThan(pos['region:r_1'].x)
    // r_tv is fed by LED-CTRL (below the COOP HDs) → placed below Stěna
    expect(pos['region:r_tv'].y).toBeGreaterThan(pos['group:g_stena'].y)
  })
  test('signal path of a PC reaches its regions and their group', () => {
    const doc = seedProject()
    const p = signalPath(doc, { kind: 'pc', id: 'pc_hd' })!
    expect([...p.edges].sort()).toEqual(['m1', 'm2'])
    expect(p.nodes.has('group:g_stena')).toBe(true)
    expect(p.nodes.has('region:r_1')).toBe(false)
    expect(signalPath(doc, { kind: 'asset', id: 'a_intro' })).toBeNull()
    expect(targetNode(doc, 'r_center')).toBe('group:g_stena')
  })
})
