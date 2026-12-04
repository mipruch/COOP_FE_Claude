import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { useRuntime } from '../../src/core/store/runtime'
import { resolveSignal } from '../../src/core/resolve'
import { useProject } from '../../src/core/store/project'
import { ago, failDistribution, HISTORY, hot, overheat, resetSimulation, setPCStatus, step, tick } from '../../src/modules/devices/simulator'

beforeEach(() => { setActivePinia(createPinia()); resetSimulation() })

describe('device simulator', () => {
  test('tick keeps 60 samples and bounded metrics, offline PCs flatline', () => {
    const rt = useRuntime()
    for (let i = 0; i < 70; i++) tick()
    const hd = rt.pcs.pc_hd
    expect(hd.history.gpu.length).toBe(HISTORY)
    expect(hd.metrics.gpu).toBeGreaterThan(0)
    expect(hd.metrics.gpu).toBeLessThan(100)
    expect(rt.pcs.pc_led.metrics.gpu).toBe(0)
    expect(rt.pcs.pc_led.history.temp.at(-1)).toBe(0)
  })
  test('seeded fault stays hot', () => {
    const rt = useRuntime()
    for (let i = 0; i < 30; i++) tick()
    expect(hot.has('pc_imp')).toBe(true)
    expect(rt.pcs.pc_imp.status).toBe('warning')
    expect(rt.pcs.pc_imp.metrics.temp).toBeGreaterThan(80)
  })
  test('step: online updates lastSeen, temperature follows target', () => {
    const p = useRuntime().pcs.pc_hd2
    step(p, 24, true, () => 0.5, 123)
    expect(p.lastSeen).toBe(123)
    expect(p.metrics.temp).toBeGreaterThan(55)
  })
  test('taking a PC offline drops LIVE and counts, pauses transfers; back online resumes', () => {
    const rt = useRuntime()
    const pj = useProject()
    pj.commit('feed', (d) => { d.regions.find((r) => r.id === 'r_1')!.feed = { kind: 'asset', id: 'a_logo' } })
    expect(resolveSignal(pj.doc, rt.pcStatus).regions.r_1.live).toBe(true)
    const before = rt.pcCounts.online
    setPCStatus('pc_hd2', 'offline')
    expect(rt.pcCounts.online).toBe(before - 1)
    expect(resolveSignal(pj.doc, rt.pcStatus).regions.r_1.live).toBe(false)
    expect(rt.distribution.a_forest.pc_hd2).toMatchObject({ state: 'queued', pendingWhenOnline: true })
    expect(rt.toasts.at(-1)?.kind).toBe('error')
    setPCStatus('pc_hd2', 'online')
    expect(rt.distribution.a_forest.pc_hd2.state).toBe('distributing')
  })
  test('overheat, failDistribution and reset', () => {
    const rt = useRuntime()
    overheat('pc_hd')
    expect(rt.pcs.pc_hd).toMatchObject({ status: 'warning', reason: 'High GPU temperature' })
    failDistribution('a_intro', 'pc_hd')
    expect(rt.distribution.a_intro.pc_hd.state).toBe('missing')
    resetSimulation()
    expect(rt.pcs.pc_hd.status).toBe('online')
    expect(rt.distribution.a_intro.pc_hd.state).toBe('synced')
    expect(hot.has('pc_hd')).toBe(false)
  })
  test('ago()', () => {
    expect(ago(0, 12 * 60_000)).toBe('12 min ago')
    expect(ago(0, 2000)).toBe('2 s ago')
  })
})
