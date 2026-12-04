import { describe, expect, test } from 'bun:test'
import { seedProject } from '../../src/core/seed'
import { autoLayout, buildEdges, buildNodes, canConnect, dragCrop, feedText, mismatchOf, signalPath, targetNode } from '../../src/modules/mapping/graph'

const online = () => 'online' as const

describe('crop editing', () => {
  const full = { x: 0, y: 0, w: 1, h: 1 }
  test('edges snap to ½ and ⅓, stay inside the frame', () => {
    expect(dragCrop(full, 'e', -0.49, 0).w).toBe(0.5)
    expect(dragCrop(full, 'w', 0.34, 0).x).toBeCloseTo(1 / 3)
    expect(dragCrop(full, 'se', 0.5, 0.5)).toEqual(full)
    const r = dragCrop({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 'move', 0.9, -0.9)
    expect(r).toEqual({ x: 0.7, y: 0, w: 0.3, h: 0.3 })
  })
  test('shift keeps aspect', () => {
    const r = dragCrop(full, 'se', -0.4, 0, true)
    expect(r.w / r.h).toBeCloseTo(1)
    expect(r.w).toBeCloseTo(0.6)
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
