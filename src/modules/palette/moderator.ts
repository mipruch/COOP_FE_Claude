// Test-moderator controls (hidden panel, ⌃⇧D). Prefer the Devices module's debug commands;
// fall back to mutating runtime state directly when they are not registered.
import { getCommand, runCommand } from '@/core/commands'
import type { Id, PCStatus } from '@/core/model'
import { useRuntime } from '@/core/store/runtime'

/** Speed factor for simulators: lives in the runtime store so the simulators can read it. */
export const simTimeScale = { get value() { return useRuntime().timeScale }, set value(v: number) { useRuntime().timeScale = v } }

const pcRef = (id: Id) => ({ kind: 'pc' as const, id })

export function setPC(id: Id, status: PCStatus, reason?: string) {
  const cmd = status === 'online' ? 'debug.pcOnline' : status === 'offline' ? 'debug.pcOffline' : null
  if (cmd && getCommand(cmd)) return void runCommand(cmd, pcRef(id), { picked: pcRef(id), reason })
  const p = useRuntime().pcs[id]
  if (!p) return
  p.status = status
  p.reason = status === 'online' ? undefined : reason
  if (status === 'online') { p.lastSeen = Date.now(); Object.assign(p.metrics, { gpu: 22, temp: 56, memGiB: 5.2 }) }
  else if (status === 'offline') Object.assign(p.metrics, { gpu: 0, temp: 0, memGiB: 0, dec: 0 })
}

export function overheat(id: Id) {
  if (getCommand('debug.overheat')) return void runCommand('debug.overheat', pcRef(id), { picked: pcRef(id) })
  const p = useRuntime().pcs[id]
  if (!p) return
  Object.assign(p, { status: 'warning', reason: 'High GPU temperature', lastSeen: Date.now() })
  Object.assign(p.metrics, { gpu: 96, temp: 93 })
}

export function failDistribution(assetId: Id, pcId: Id) {
  // debug.failDistribution picks the asset (target / args.picked) and takes the PC as args.pcId
  const asset = { kind: 'asset' as const, id: assetId }
  if (getCommand('debug.failDistribution')) return void runCommand('debug.failDistribution', asset, { picked: asset, pcId })
  const rt = useRuntime()
  ;(rt.distribution[assetId] ??= {})[pcId] = { state: 'missing', progress: 0, pendingWhenOnline: false }
}

/** "a third party dropped a file into the watch folder": a demo clip goes through the real upload path */
export async function watchFolderDrop(name = 'Scene_04_Ocean.webm', url = './demo/ocean.webm') {
  const blob = await (await fetch(url)).blob()
  await runCommand('media.upload', null, { files: [new File([blob], name, { type: blob.type || 'video/webm' })], watchFolder: true, folderId: 'f_video' })
}

export interface Scenario { id: string; label: string; run: () => void }
export const SCENARIOS: Scenario[] = [
  {
    id: 'uc9', label: 'UC9 · LED-CTRL offline, Applause.wav missing',
    run: () => { setPC('pc_led', 'offline', 'No heartbeat (network unreachable)'); failDistribution('a_applause', 'pc_led') },
  },
  { id: 'uc10', label: 'UC10 · IMPERATOR overheating', run: () => overheat('pc_imp') },
  { id: 'dropout', label: 'Show: COOP HD 2 drops out', run: () => setPC('pc_hd2', 'offline', 'Lost connection during playback') },
  {
    id: 'healthy', label: 'All PCs healthy',
    run: () => { for (const [id, p] of Object.entries(useRuntime().pcs)) if (p.status !== 'online') setPC(id, 'online') },
  },
]
