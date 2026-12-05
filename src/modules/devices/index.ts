// devices module: PC / display commands, folder (room) organisation and the device simulator.
import { FileText, FolderInput, FolderPlus, Monitor, Plus, Power, RotateCw, ScanEye, Thermometer, WifiOff, Wifi, HardDriveDownload, RotateCcw } from 'lucide-vue-next'
import { defineCommands, runCommand, type CommandCtx } from '@/core/commands'
import type { EntityRef, Folder, Id, PCRuntime } from '@/core/model'
import { uid } from '@/core/model'
import { byId } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { targets } from '@/shell/coreCommands'
import { choose } from '@/ui/dialog'
import { failDistribution, fakeLog, identifyPC, overheat, resetSimulation, restartPC, setPCStatus, startSimulator, wakePC } from './simulator'

type Scope = 'pcs' | 'displays'
const NOUN = { pcs: ['PC', 'PCs'], displays: ['display', 'displays'] } as const

/** create a folder (room) and start renaming it inline */
export function newFolder(scope: Scope, refs: EntityRef[] = []) {
  const pj = useProject()
  const rt = useRuntime()
  const id = uid('f')
  pj.commit('New folder', (d) => {
    d.folders.push({ id, name: scope === 'displays' ? 'New room' : 'New folder', scope })
    for (const r of refs) { const e = r.kind === 'pc' ? byId(d.pcs, r.id) : byId(d.displays, r.id); if (e) e.folderId = id }
  })
  rt.select({ kind: 'folder', id })
  setTimeout(() => (rt.renaming = { kind: 'folder', id }), 30)
  return id
}

/** folder a new item goes into: the selected folder of `scope`, or the folder of the selected PC / display */
function selectedFolder(scope: Scope): Id | null {
  const pj = useProject()
  const r = useRuntime().primary
  if (r?.kind === 'folder') return byId(pj.doc.folders, r.id)?.scope === scope ? r.id : null
  if (scope === 'pcs' && r?.kind === 'pc') return byId(pj.doc.pcs, r.id)?.folderId ?? null
  if (scope === 'displays' && r?.kind === 'display') return byId(pj.doc.displays, r.id)?.folderId ?? null
  return null
}

const hex = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0').toUpperCase()
/** add a PC (one 1080p60 HDMI output) to the selected folder, bring it online in the simulator and start renaming it */
export function addPC(): Id {
  const pj = useProject()
  const rt = useRuntime()
  const id = uid('pc')
  const used = new Set(pj.doc.pcs.map((p) => p.ip))
  let n = 240
  while (used.has(`10.54.18.${n}`) && n < 254) n++
  pj.commit('Add PC', (d) => {
    d.pcs.push({
      id, name: 'New PC', ip: `10.54.18.${n}`, mac: Array.from({ length: 6 }, hex).join(':'), os: 'Windows 11 Pro 23H2', version: '2.4.1 (build 1182)',
      folderId: selectedFolder('pcs'), gpu: { model: 'NVIDIA RTX A2000', driver: '552.22', memoryGiB: 12 },
      outputs: [{ id: uid('o'), name: 'HDMI 1', width: 1920, height: 1080, hz: 60, warped: false }],
    })
  })
  // runtime telemetry, same shape as seedRuntimePCs()
  const flat = (v: number) => Array.from({ length: 60 }, () => v)
  rt.pcs[id] = { status: 'online', lastSeen: Date.now(), metrics: { gpu: 2, memGiB: 0.8, temp: 40, enc: 0, dec: 0 }, history: { gpu: flat(2), mem: flat(0.8), temp: flat(40) } } satisfies PCRuntime
  rt.select({ kind: 'pc', id })
  setTimeout(() => (rt.renaming = { kind: 'pc', id }), 30)
  return id
}

/** add a display (Canvas command) and put it into the selected room */
export async function addDisplayHere() {
  const rt = useRuntime()
  const room = selectedFolder('displays')
  await runCommand('canvas.addDisplay')
  const r = rt.primary
  if (room && r?.kind === 'display') moveToFolder([r], room)
}

/** move PCs / displays into a folder (null = top level) — one undo step */
export function moveToFolder(refs: EntityRef[], folderId: Id | null) {
  const pj = useProject()
  if (!refs.length) return
  const f = folderId ? byId(pj.doc.folders, folderId) : null
  pj.commit(`Move ${refs.length > 1 ? refs.length + ' items' : 'item'} to ${f?.name ?? 'top level'}`, (d) => {
    for (const r of refs) { const e = r.kind === 'pc' ? byId(d.pcs, r.id) : byId(d.displays, r.id); if (e) e.folderId = folderId }
  })
}

/** folder picker dialog (scope-aware, so asset folders never show up for PCs) */
export async function pickFolder(scope: Scope, refs: EntityRef[]) {
  const pj = useProject()
  const folders = pj.doc.folders.filter((f: Folder) => f.scope === scope)
  const count = (fid: Id | null) => (scope === 'pcs' ? pj.doc.pcs : pj.doc.displays).filter((x) => x.folderId === fid).length
  const [one, many] = NOUN[scope]
  const id = await choose({
    title: `Move ${refs.length > 1 ? `${refs.length} ${many}` : one} to…`, body: scope === 'displays' ? 'Rooms group displays by where they hang.' : 'Folders group PCs by room or purpose.', tone: 'info', testid: 'move-to-folder',
    choices: [
      ...folders.map((f) => ({ id: f.id, label: f.name, description: `${count(f.id)} ${count(f.id) === 1 ? one : many}` })),
      { id: '__root', label: 'No folder', description: 'Top level of the list' },
      { id: '__new', label: 'New folder…', description: 'Create a folder and move the selection into it' },
      { id: 'cancel', label: 'Cancel' },
    ],
  })
  if (!id || id === 'cancel') return
  if (id === '__new') newFolder(scope, refs)
  else moveToFolder(refs, id === '__root' ? null : id)
}

const pcOf = (c: CommandCtx): Id | null => {
  const r = (c.args?.picked as EntityRef | undefined) ?? c.target
  return r?.kind === 'pc' ? r.id : null
}
const pcIdOfDisplay = (id: Id) => byId(useProject().doc.displays, id)?.pcId ?? null

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  const name = (id: Id | null) => (id ? byId(pj.doc.pcs, id)?.name ?? '' : '')
  const st = (id: Id | null) => (id ? rt.pcs[id]?.status : undefined)

  defineCommands([
    {
      id: 'pc.restart', title: (c) => `Restart ${name(pcOf(c)) || 'PC'}`, group: 'Devices', icon: RotateCw, contexts: ['pc'], menuSection: 2,
      when: (c) => !!pcOf(c) && st(pcOf(c)) !== 'booting', run: (c) => restartPC(pcOf(c)!),
    },
    {
      id: 'pc.identify', title: (c) => `Identify ${name(pcOf(c)) || 'PC'}`, hint: 'Show its number on the screens', group: 'Devices', icon: ScanEye, contexts: ['pc'], menuSection: 2,
      when: (c) => !!pcOf(c), run: (c) => identifyPC(pcOf(c)!),
    },
    {
      id: 'pc.wake', title: (c) => `Wake ${name(pcOf(c)) || 'PC'}`, hint: 'Wake-on-LAN', group: 'Devices', icon: Power, contexts: ['pc'], menuSection: 2,
      when: (c) => !!pcOf(c) && st(pcOf(c)) === 'offline', run: (c) => wakePC(pcOf(c)!),
    },
    {
      id: 'pc.showLogs', title: 'Show logs', group: 'Devices', icon: FileText, contexts: ['pc'], menuSection: 2,
      when: (c) => !!pcOf(c),
      run: (c) => { const id = pcOf(c)!; void choose({ title: `Logs · ${name(id)}`, body: 'Last hour of the COOP node log (newest at the bottom).', tone: 'info', testid: 'pc-logs', list: fakeLog(id), choices: [{ id: 'ok', label: 'Close', variant: 'primary' }] }) },
    },
    {
      id: 'pc.moveToFolder', title: 'Move to folder…', group: 'Devices', icon: FolderInput, contexts: ['pc'], menuSection: 4,
      when: (c) => c.target?.kind === 'pc', run: (c) => pickFolder('pcs', targets(c, ['pc'])),
    },
    { id: 'devices.addPC', title: 'Add PC', hint: 'PCs', group: 'Devices', icon: Plus, run: () => { addPC() } },
    { id: 'devices.addDisplay', title: 'Add display to the selected room', hint: 'Displays', group: 'Devices', icon: Monitor, hidden: true, run: () => addDisplayHere() },
    { id: 'pcs.newFolder', title: 'New PC folder', group: 'Devices', icon: FolderPlus, shortcut: 'mod+shift+f', scope: 'pcs', run: (c) => { newFolder('pcs', targets(c, ['pc'])) } },
    {
      id: 'display.identify', title: 'Identify display', hint: 'Blink the PC that drives it', group: 'Devices', icon: ScanEye, contexts: ['display'], menuSection: 2,
      when: (c) => c.target?.kind === 'display' && !!pcIdOfDisplay(c.target.id), run: (c) => identifyPC(pcIdOfDisplay(c.target!.id)!),
    },
    {
      id: 'display.moveToFolder', title: 'Move to room…', group: 'Devices', icon: FolderInput, contexts: ['display'], menuSection: 4,
      when: (c) => c.target?.kind === 'display', run: (c) => pickFolder('displays', targets(c, ['display'])),
    },
    { id: 'displays.newFolder', title: 'New room (display folder)', group: 'Devices', icon: FolderPlus, shortcut: 'mod+shift+f', scope: 'displays', run: (c) => { newFolder('displays', targets(c, ['display'])) } },

    // ---- fault injection (moderator panel / palette) ----
    { id: 'debug.pcOffline', title: 'Simulate: PC goes offline', group: 'Debug', icon: WifiOff, hidden: true, pick: { kind: 'pc', placeholder: 'Choose a PC' }, when: (c) => !!pcOf(c), run: (c) => setPCStatus(pcOf(c)!, 'offline', 'No heartbeat (network unreachable)') },
    { id: 'debug.pcOnline', title: 'Simulate: PC comes online', group: 'Debug', icon: Wifi, hidden: true, pick: { kind: 'pc', placeholder: 'Choose a PC' }, when: (c) => !!pcOf(c), run: (c) => setPCStatus(pcOf(c)!, 'online') },
    { id: 'debug.overheat', title: 'Simulate: GPU overheats', group: 'Debug', icon: Thermometer, hidden: true, pick: { kind: 'pc', placeholder: 'Choose a PC' }, when: (c) => !!pcOf(c), run: (c) => overheat(pcOf(c)!) },
    {
      id: 'debug.failDistribution', title: 'Simulate: file copy fails', group: 'Debug', icon: HardDriveDownload, hidden: true, pick: { kind: 'asset', placeholder: 'Choose an asset' },
      run: (c) => {
        const a = (c.args?.picked as EntityRef | undefined) ?? c.target
        if (a?.kind !== 'asset') return
        const pcId = (c.args?.pcId as Id | undefined) ?? Object.keys(rt.distribution[a.id] ?? {})[0] ?? pj.doc.pcs[0]?.id
        if (pcId) failDistribution(a.id, pcId)
      },
    },
    { id: 'debug.resetSimulation', title: 'Reset device simulation', group: 'Debug', icon: RotateCcw, hidden: true, run: () => resetSimulation() },
  ])
  startSimulator()
}
