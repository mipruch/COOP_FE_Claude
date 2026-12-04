// Device simulator: 1 s telemetry tick, restart/wake sequences and the fault-injection API
// used by the moderator panel. No backend: everything mutates the runtime store directly.
import { reactive, ref } from 'vue'
import type { Id, PCRuntime, PCStatus } from '@/core/model'
import { useRuntime } from '@/core/store/runtime'
import { useProject } from '@/core/store/project'
import { byId } from '@/core/resolve'
import { runCommand } from '@/core/commands'
import { seedDistribution, seedRuntimePCs } from '@/core/seed'

export const HISTORY = 60
const SEED_HOT = ['pc_imp']
/** PCs held in an overheated state (seeded fault: IMPERATOR) */
export const hot = new Set<Id>(SEED_HOT)
/** module-local telemetry the core PCRuntime type has no slot for */
export const extra = reactive<Record<Id, { fps: number; enc: number[] }>>({})
/** wall clock, refreshed every simulator tick (relative times, identify blink) */
export const now = ref(Date.now())
const timers = new Map<Id, ReturnType<typeof setTimeout>[]>()

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const push = (arr: number[], v: number) => { arr.push(v); if (arr.length > HISTORY) arr.splice(0, arr.length - HISTORY) }

/** one telemetry sample (pure apart from `rand`): bounded random walk, temperature follows load */
export function step(p: PCRuntime, memGiB: number, isHot: boolean, rand: () => number = Math.random, now = Date.now()) {
  const up = p.status === 'online' || p.status === 'warning'
  const m = p.metrics
  if (up) {
    m.gpu = Math.round(clamp(m.gpu + (rand() - 0.5) * 10 + (isHot ? (88 - m.gpu) * 0.2 : 0), 1, 99))
    const target = isHot ? 86 + rand() * 3 : 38 + m.gpu * 0.4
    m.temp = Math.round(clamp(m.temp + (target - m.temp) * 0.3 + (rand() - 0.5) * 2, 25, 105))
    m.memGiB = Number(clamp(m.memGiB + (rand() - 0.5) * 0.4, 0.5, memGiB).toFixed(1))
    m.enc = Math.round(clamp(m.enc + (rand() - 0.5) * 4, 0, 60))
    m.dec = Math.round(m.gpu / 15)
    p.lastSeen = now
  } else {
    m.gpu = 0; m.temp = 0; m.memGiB = 0; m.enc = 0; m.dec = 0
  }
  push(p.history.gpu, m.gpu)
  push(p.history.mem, m.memGiB)
  push(p.history.temp, m.temp)
}

export function tick() {
  now.value = Date.now()
  const rt = useRuntime()
  const pj = useProject()
  for (const pc of pj.doc.pcs) {
    const p = rt.pcs[pc.id]
    if (!p) continue
    step(p, pc.gpu.memoryGiB, hot.has(pc.id))
    const x = (extra[pc.id] ??= { fps: 60, enc: [] })
    const up = p.status === 'online' || p.status === 'warning'
    x.fps = up ? (hot.has(pc.id) ? 52 + Math.round(Math.random() * 5) : 60) : 0
    push(x.enc, p.metrics.enc)
  }
}

let interval: ReturnType<typeof setInterval> | undefined
export function startSimulator() {
  if (interval) return
  interval = setInterval(tick, 1000)
}

// ---------- helpers ----------
const pcName = (id: Id) => byId(useProject().doc.pcs, id)?.name ?? id
export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return `${Math.round(s / 3600)} h ago`
}
export const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const isUp = (s: PCStatus) => s === 'online' || s === 'warning'

function clearTimers(id: Id) { for (const t of timers.get(id) ?? []) clearTimeout(t); timers.delete(id) }
/** run `fn` after `ms` of simulated time (honours the moderator's simulation speed like distribution / transcode) */
function later(id: Id, ms: number, fn: () => void) {
  const t = setTimeout(fn, ms / Math.max(0.01, useRuntime().timeScale))
  timers.set(id, [...(timers.get(id) ?? []), t])
}

/** distribution reacts to connectivity: transfers to an offline PC wait, and resume when it is back */
function syncDistribution(pcId: Id, up: boolean) {
  const rt = useRuntime()
  for (const per of Object.values(rt.distribution)) {
    const e = per[pcId]
    if (!e) continue
    if (!up && (e.state === 'distributing' || e.state === 'queued')) { e.state = 'queued'; e.pendingWhenOnline = true }
    else if (up && e.pendingWhenOnline) { e.state = 'distributing'; e.pendingWhenOnline = false }
  }
}

// ---------- fault-injection API (moderator panel, debug.* commands) ----------
const DEFAULT_REASON: Partial<Record<PCStatus, string>> = { offline: 'No heartbeat (network unreachable)', booting: 'Booting…', warning: 'Needs attention' }

export function setPCStatus(id: Id, status: PCStatus, reason?: string, quiet = false) {
  const rt = useRuntime()
  const p = rt.pcs[id]
  if (!p) return
  const was = p.status
  p.status = status
  p.reason = status === 'online' ? undefined : reason ?? DEFAULT_REASON[status]
  if (status === 'online') hot.delete(id)
  if (isUp(was) && !isUp(status)) p.lastSeen = Date.now()
  if (!isUp(status)) { p.metrics.gpu = 0; p.metrics.temp = 0; p.metrics.memGiB = 0; p.metrics.enc = 0; p.metrics.dec = 0 }
  else if (!isUp(was)) Object.assign(p.metrics, { gpu: 8, temp: 42, memGiB: 2.4, enc: 0, dec: 1 })
  if (isUp(was) !== isUp(status)) syncDistribution(id, isUp(status))
  if (quiet || was === status) return
  const show = { label: 'Show PC', run: () => runCommand('entity.details', { kind: 'pc', id }) }
  if (status === 'offline') rt.toast({ kind: 'error', title: `${pcName(id)} went offline`, body: p.reason, action: show })
  else if (status === 'warning') rt.toast({ kind: 'warning', title: `${pcName(id)}: ${p.reason}`, action: show })
  else if (status === 'online' && !isUp(was)) rt.toast({ kind: 'success', title: `${pcName(id)} is back online` })
}

export function overheat(id: Id) {
  const rt = useRuntime()
  if (!rt.pcs[id]) return
  hot.add(id)
  rt.pcs[id].metrics.temp = Math.max(rt.pcs[id].metrics.temp, 84)
  setPCStatus(id, 'warning', 'High GPU temperature')
}

export function failDistribution(assetId: Id, pcId: Id) {
  const rt = useRuntime()
  const per = (rt.distribution[assetId] ??= {})
  per[pcId] = { state: 'missing', progress: 0, pendingWhenOnline: false }
  const asset = byId(useProject().doc.assets, assetId)
  rt.toast({ kind: 'error', title: `Copying ${asset?.name ?? assetId} to ${pcName(pcId)} failed`, body: 'Disk write error. The file is missing on that PC.' })
}

export function resetSimulation() {
  const rt = useRuntime()
  for (const id of [...timers.keys()]) clearTimers(id)
  const pcs = seedRuntimePCs()
  for (const k of Object.keys(rt.pcs)) if (!pcs[k]) delete rt.pcs[k]
  Object.assign(rt.pcs, pcs)
  const dist = seedDistribution()
  for (const k of Object.keys(rt.distribution)) if (!dist[k]) delete rt.distribution[k]
  Object.assign(rt.distribution, dist)
  hot.clear()
  for (const id of SEED_HOT) hot.add(id)
}

// ---------- actions ----------
/** online → offline → booting → online over ~8 s (also wakes an offline PC) */
export function restartPC(id: Id) {
  const rt = useRuntime()
  const p = rt.pcs[id]
  if (!p || p.status === 'booting') return
  clearTimers(id)
  const name = pcName(id)
  rt.toast({ kind: 'info', title: `Restarting ${name}…`, body: 'Outputs of this PC go black for about 8 seconds.' })
  setPCStatus(id, 'offline', 'Restarting', true)
  later(id, 2000, () => setPCStatus(id, 'booting', 'Booting…', true))
  later(id, 8000, () => { hot.delete(id); setPCStatus(id, 'online', undefined, true); rt.toast({ kind: 'success', title: `${name} is back online` }); timers.delete(id) })
}

export function wakePC(id: Id) {
  const rt = useRuntime()
  const p = rt.pcs[id]
  if (!p || p.status !== 'offline') return
  clearTimers(id)
  const name = pcName(id)
  rt.toast({ kind: 'info', title: `Waking ${name}…`, body: 'Wake-on-LAN packet sent.' })
  later(id, 1000, () => setPCStatus(id, 'booting', 'Booting…', true))
  later(id, 6000, () => { setPCStatus(id, 'online', undefined, true); rt.toast({ kind: 'success', title: `${name} is back online` }); timers.delete(id) })
}

export function identifyPC(id: Id) {
  const rt = useRuntime()
  const p = rt.pcs[id]
  if (!p) return
  p.identifyUntil = Date.now() + 6000
  rt.toast({ kind: 'info', title: `Identifying ${pcName(id)}… look for the number on the screens`, timeout: 6000 })
}

export function fakeLog(id: Id): string[] {
  const rt = useRuntime()
  const pc = byId(useProject().doc.pcs, id)
  const p = rt.pcs[id]
  if (!pc || !p) return []
  const t = (s: number) => new Date((p.status === 'offline' ? p.lastSeen : Date.now()) - s * 1000).toLocaleTimeString()
  const lines = [
    `${t(3600)}  INFO  coop-node ${pc.version} started on ${pc.os}`,
    `${t(3590)}  INFO  GPU ${pc.gpu.model}, driver ${pc.gpu.driver}`,
    ...pc.outputs.map((o, i) => `${t(3580 - i)}  INFO  output ${o.name} ${o.width}×${o.height}@${o.hz}${o.warped ? ' (warp mesh loaded)' : ''}`),
    `${t(3400)}  INFO  joined cluster, clock offset 0.4 ms`,
    `${t(900)}  INFO  media sync: ${Object.values(rt.distribution).filter((m) => m[id]?.state === 'synced').length} files up to date`,
  ]
  if (hot.has(id) || p.reason === 'High GPU temperature') lines.push(`${t(240)}  WARN  GPU temperature ${p.metrics.temp || 86} °C above threshold (80 °C)`, `${t(60)}  WARN  frame drops detected (56/60 fps)`)
  if (p.status === 'offline') lines.push(`${t(5)}  WARN  heartbeat timeout`, `${t(0)}  ERROR ${p.reason ?? 'connection lost'}`)
  return lines
}
