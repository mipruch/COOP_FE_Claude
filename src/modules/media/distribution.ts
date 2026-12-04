// Background simulators (no backend): copying files to the PCs and the transcode queue.
// The pure `step*` functions are unit-tested; `startSimulators` drives them from setInterval.
import { watch } from 'vue'
import type { DistributionEntry, Id, PCStatus, TranscodeJob } from '@/core/model'
import { byId, currentVersion, resolveSignal } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'

export const RATE = 50 * 1024 ** 2 // simulated LAN copy speed, bytes/s
const TICK = 250 // ms
type Dist = Record<Id, Record<Id, DistributionEntry>>
const isUp = (s: PCStatus | undefined) => s === 'online' || s === 'warning'

/** (re)queue an asset on these PCs; offline PCs wait for their return */
export function queueOn(dist: Dist, assetId: Id, pcIds: Id[], status: (pc: Id) => PCStatus | undefined) {
  const m = (dist[assetId] ??= {})
  for (const pc of pcIds) m[pc] = isUp(status(pc)) ? { state: 'queued', progress: 0 } : { state: 'missing', progress: 0, pendingWhenOnline: true }
}

/**
 * Advance every copy by `dt` seconds. One copy at a time per PC (a queue, like the real
 * server); offline PCs drop to "missing" and resume when back online.
 * Returns the asset ids whose copy finished on some PC during this step.
 */
export function stepDistribution(dist: Dist, dt: number, sizeOf: (assetId: Id) => number, status: (pc: Id) => PCStatus | undefined): Id[] {
  const done: Id[] = []
  const busy = new Set<Id>()
  for (const m of Object.values(dist)) for (const [pc, e] of Object.entries(m)) {
    const up = isUp(status(pc))
    if (!up && (e.state === 'distributing' || e.state === 'queued')) Object.assign(e, { state: 'missing', pendingWhenOnline: true })
    else if (up && e.state === 'missing' && e.pendingWhenOnline) Object.assign(e, { state: 'queued', pendingWhenOnline: false })
    if (e.state === 'distributing') busy.add(pc)
  }
  for (const [assetId, m] of Object.entries(dist)) for (const [pc, e] of Object.entries(m)) {
    if (e.state === 'queued' && !busy.has(pc)) { e.state = 'distributing'; busy.add(pc) }
    if (e.state !== 'distributing') continue
    e.progress = Math.min(1, e.progress + (RATE * dt) / Math.max(1, sizeOf(assetId)))
    if (e.progress >= 1) { e.state = 'synced'; busy.delete(pc); done.push(assetId) }
  }
  return done
}

/** Advance the transcode queue (one running job). Returns jobs that finished this step. */
export function stepJobs(jobs: TranscodeJob[], dt: number): TranscodeJob[] {
  let run = jobs.find((j) => j.state === 'running')
  if (!run) { run = jobs.find((j) => j.state === 'queued'); if (run) run.state = 'running' }
  if (!run) return []
  const left = Math.max(dt, run.etaSec)
  run.progress = Math.min(1, run.progress + ((1 - run.progress) * dt) / left)
  run.etaSec = Math.max(0, run.etaSec - dt)
  if (run.progress < 0.999) return []
  run.progress = 1
  run.state = 'done'
  return [run]
}

/** aggregate badge state for one asset (Asset Browser, Details) */
export function syncSummary(m: Record<Id, DistributionEntry> | undefined) {
  const es = Object.values(m ?? {})
  const moving = es.filter((e) => e.state === 'distributing')
  const missing = es.filter((e) => e.state === 'missing').length
  if (moving.length) return { state: 'distributing' as const, progress: moving.reduce((s, e) => s + e.progress, 0) / moving.length, missing }
  if (es.some((e) => e.state === 'queued')) return { state: 'queued' as const, progress: 0, missing }
  if (missing) return { state: 'missing' as const, progress: 0, missing }
  return es.length ? { state: 'synced' as const, progress: 1, missing: 0 } : null
}

// ---------- store-bound part ----------

/** copy (a new version of) an asset to every PC that needs it, or to all online PCs if unused */
export function distribute(assetId: Id) {
  const pj = useProject()
  const rt = useRuntime()
  const need = resolveSignal(pj.liveDoc, rt.pcStatus).assetPCs[assetId] ?? []
  const had = Object.keys(rt.distribution[assetId] ?? {})
  let pcs = [...new Set([...need, ...had])]
  if (!pcs.length) pcs = pj.doc.pcs.map((p) => p.id).filter((id) => isUp(rt.pcs[id]?.status))
  queueOn(rt.distribution, assetId, pcs, (id) => rt.pcs[id]?.status)
  return pcs
}

/** "Redistribute": retry what is missing now, or as soon as the PC is back */
export function redistribute(assetId: Id): { now: number; later: string[] } {
  const pj = useProject()
  const rt = useRuntime()
  const m = rt.distribution[assetId] ?? {}
  let now = 0
  const later: string[] = []
  for (const [pc, e] of Object.entries(m)) {
    if (e.state !== 'missing') continue
    if (isUp(rt.pcs[pc]?.status)) { Object.assign(e, { state: 'queued', progress: 0, pendingWhenOnline: false }); now++ }
    else { e.pendingWhenOnline = true; later.push(byId(pj.doc.pcs, pc)?.name ?? pc) }
  }
  return { now, later }
}

let started = false
export function startSimulators(onJobDone: (j: TranscodeJob) => void) {
  if (started) return
  started = true
  const pj = useProject()
  const rt = useRuntime()
  const sizeOf = (id: Id) => {
    const a = byId(pj.doc.assets, id) ?? byId(pj.liveDoc.assets, id)
    return (a && currentVersion(a)?.sizeBytes) || 1
  }
  setInterval(() => {
    const dt = (TICK / 1000) * rt.timeScale
    stepDistribution(rt.distribution, dt, sizeOf, (pc) => rt.pcs[pc]?.status)
    for (const j of stepJobs(rt.transcode, dt)) onJobDone(j)
  }, TICK)

  // content newly routed to a region must reach that region's PCs (UC3)
  watch(() => pj.liveDoc, (doc) => {
    const need = resolveSignal(doc, rt.pcStatus).assetPCs
    for (const [assetId, pcs] of Object.entries(need)) {
      if (!byId(doc.assets, assetId)) continue
      const have = rt.distribution[assetId] ?? {}
      const add = pcs.filter((pc) => !have[pc])
      if (add.length) queueOn(rt.distribution, assetId, add, (id) => rt.pcs[id]?.status)
    }
  })

  // tell the user when a PC that was waiting for files comes back
  watch(() => Object.fromEntries(Object.entries(rt.pcs).map(([id, p]) => [id, p.status])), (now, before) => {
    for (const [pc, s] of Object.entries(now)) {
      if (!isUp(s) || isUp(before?.[pc])) continue
      const n = Object.values(rt.distribution).filter((m) => m[pc]?.state === 'missing' && m[pc].pendingWhenOnline).length
      if (n) rt.toast({ kind: 'info', title: `${byId(pj.doc.pcs, pc)?.name ?? pc} is back online`, body: `Copying ${n} waiting file${n > 1 ? 's' : ''} now.` })
    }
  })
}
