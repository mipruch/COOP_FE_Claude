// media module entry: asset commands (UC1, UC2, UC5) and the distribution/transcode simulators.
import { FolderInput, FolderPlus, HardDriveUpload, ListPlus, MonitorPlay, RefreshCw, Replace, SquarePlus, Upload, Copy } from 'lucide-vue-next'
import { defineCommands, type CommandCtx } from '@/core/commands'
import type { EntityRef, Id, ProjectDoc } from '@/core/model'
import { identity, uid } from '@/core/model'
import { byId, clipEnd, sourceDuration } from '@/core/resolve'
import { findEntity, setFeed, sourceName } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { ensurePanel, reveal } from '@/shell/dock'
import { targets } from '@/shell/coreCommands'
import { redistribute, startSimulators } from './distribution'
import { finishJob, pickFiles, replaceAsset, uploadFiles } from './ingest'
import { clipboard } from './clipboard'

const assetIds = (c: CommandCtx) => targets(c, ['asset']).map((r) => r.id)

/** folder new uploads go to: args, else the selected folder / the selected asset's folder */
function uploadFolder(doc: ProjectDoc, sel: EntityRef | null): Id | null {
  if (sel?.kind === 'folder' && byId(doc.folders, sel.id)?.scope === 'assets') return sel.id
  if (sel?.kind === 'asset') return byId(doc.assets, sel.id)?.folderId ?? null
  return null
}

/** put `assetIds` on the open timeline at its playhead, on the first layer with room */
export function addToTimelineAt(doc: ProjectDoc, timelineId: Id, ids: Id[], at: number, preferLayer?: Id): string | null {
  const t = byId(doc.timelines, timelineId)
  if (!t) return null
  let start = at
  let layerName = ''
  for (const id of ids) {
    const len = sourceDuration(doc, { kind: 'asset', id })
    const free = (lid: Id) => !t.clips.some((c) => c.layerId === lid && c.start < start + len && clipEnd(c) > start)
    let layer = t.layers.find((l) => l.id === preferLayer && !l.locked && free(l.id)) ?? t.layers.find((l) => !l.locked && free(l.id))
    if (!layer) {
      layer = { id: uid('l'), name: `Layer ${t.layers.length + 1}`, color: '#548AFF', target: null, opacity: 1, volume: 0.8, visible: true, locked: false }
      t.layers.push(layer)
    }
    layerName = layer.name
    t.clips.push({ id: uid('c'), layerId: layer.id, name: byId(doc.assets, id)?.name ?? 'Clip', source: { kind: 'asset', id }, start, in: 0, out: len, speed: 1, mode: 'once', transform: identity(), opacity: 1, blend: 'normal', volume: 0.8 })
    start += len
  }
  return layerName
}

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  startSimulators((j) => void finishJob(j))

  defineCommands([
    {
      id: 'media.upload', title: 'Upload file…', hint: 'Media', group: 'Media', icon: Upload, shortcut: 'mod+u',
      run: async (c) => {
        const files = (c.args?.files as File[] | undefined) ?? (await pickFiles())
        if (!files.length) return
        const folderId = c.args && 'folderId' in c.args ? (c.args.folderId as Id | null) : uploadFolder(pj.doc, c.target)
        const ids = await uploadFiles(files, { folderId, watchFolder: !!c.args?.watchFolder })
        // callers (e.g. a playlist drop) get the new asset ids back
        ;(c.args?.done as ((ids: Id[]) => void) | undefined)?.(ids)
      },
    },
    {
      id: 'media.sendToRegion', title: 'Send to region', group: 'Media', icon: MonitorPlay, contexts: ['asset', 'playlist', 'timeline'], menuSection: 2,
      pick: { kind: 'region', placeholder: 'Choose a region or group' },
      when: (c) => !!c.target && ['asset', 'playlist', 'timeline'].includes(c.target.kind),
      run: (c) => {
        const to = c.args?.picked as EntityRef | undefined
        if (!c.target || !to || (to.kind !== 'region' && to.kind !== 'group')) return
        const src = { kind: c.target.kind as 'asset' | 'playlist' | 'timeline', id: c.target.id }
        let replaced: string[] = []
        const where = findEntity(pj.doc, to)?.name
        pj.commit(`Send ${sourceName(pj.doc, src)} to ${where}`, (d) => { replaced = setFeed(d, to as { kind: 'region' | 'group'; id: Id }, src).replaced })
        rt.toast({
          kind: 'success', title: `${sourceName(pj.doc, src)} now plays on ${where}`,
          body: replaced.length ? `Replaced: ${replaced.join(', ')}` : pj.mode === 'preview' ? 'Prepared in Preview – Take to Live to show it.' : undefined,
          action: { label: 'Undo', run: () => pj.undo() },
        })
      },
    },
    {
      id: 'asset.addToTimeline', title: 'Add to timeline at playhead', group: 'Media', icon: SquarePlus, contexts: ['asset'], menuSection: 2,
      when: (c) => c.target?.kind === 'asset' && !!rt.openTimeline.length,
      run: (c) => {
        const tlId = rt.openTimeline[rt.openTimeline.length - 1]
        const ids = assetIds(c)
        const at = rt.playState(`timeline:${tlId}`).time
        const pref = rt.lastByKind.layer?.id
        let layer: string | null = null
        pj.commit(`Add ${ids.length > 1 ? ids.length + ' clips' : sourceName(pj.doc, { kind: 'asset', id: ids[0] })} to timeline`, (d) => { layer = addToTimelineAt(d, tlId, ids, at, pref) })
        if (layer) rt.toast({ kind: 'success', title: `Added to ${byId(pj.doc.timelines, tlId)?.name}`, body: `On “${layer}” at the playhead.`, action: { label: 'Undo', run: () => pj.undo() } })
      },
    },
    {
      id: 'asset.addToPlaylist', title: 'Add to playlist', group: 'Media', icon: ListPlus, contexts: ['asset'], menuSection: 2,
      pick: { kind: 'playlist', placeholder: 'Choose a playlist' },
      when: (c) => c.target?.kind === 'asset',
      run: (c) => {
        const pl = c.args?.picked as EntityRef | undefined
        if (!pl) return
        const ids = assetIds(c)
        const p = byId(pj.doc.playlists, pl.id)
        if (!p) return
        pj.commit(`Add to ${p.name}`, (d) => { byId(d.playlists, pl.id)!.items.push(...ids.map((id) => ({ id: uid('pi'), source: { kind: 'asset' as const, id } }))) })
        rt.toast({ kind: 'success', title: `Added ${ids.length > 1 ? ids.length + ' items' : sourceName(pj.doc, { kind: 'asset', id: ids[0] })} to ${p.name}`, action: { label: 'Open', run: () => { rt.openPlaylist = p.id; reveal({ kind: 'playlist', id: p.id }, { panel: 'playlist', workspace: 'playlist' }) } } })
      },
    },
    {
      id: 'media.replaceVersion', title: 'Replace with new version…', group: 'Media', icon: Replace, contexts: ['asset'], menuSection: 4,
      when: (c) => c.target?.kind === 'asset',
      run: async (c) => {
        const files = (c.args?.files as File[] | undefined) ?? (await pickFiles(false))
        if (files[0] && c.target) await replaceAsset(c.target.id, files[0])
      },
    },
    {
      id: 'media.redistribute', title: 'Redistribute', group: 'Media', icon: RefreshCw, contexts: ['asset'], menuSection: 4,
      when: (c) => c.target?.kind === 'asset',
      run: (c) => {
        let now = 0
        const later = new Set<string>()
        for (const id of assetIds(c)) { const r = redistribute(id); now += r.now; r.later.forEach((n) => later.add(n)) }
        if (!now && !later.size) return void rt.toast({ kind: 'info', title: 'Already on every PC', timeout: 2500 })
        rt.toast({
          kind: later.size ? 'warning' : 'success',
          title: now ? `Copying again to ${now} PC${now > 1 ? 's' : ''}` : 'Will copy when back online',
          body: later.size ? `${[...later].join(', ')} ${later.size > 1 ? 'are' : 'is'} offline – the copy starts automatically when ${later.size > 1 ? 'they come' : 'it comes'} back.` : undefined,
        })
      },
    },
    {
      id: 'folder.new', title: 'New folder', hint: 'Asset Browser', group: 'Media', icon: FolderPlus, shortcut: 'mod+shift+f', contexts: ['asset', 'folder'], menuSection: 6,
      run: (c) => {
        const id = uid('f')
        const move = c.target?.kind === 'asset' ? assetIds(c) : []
        const names = new Set(pj.doc.folders.map((f) => f.name))
        let name = 'New Folder'
        for (let i = 2; names.has(name); i++) name = `New Folder ${i}`
        pj.commit(move.length ? `New folder with ${move.length} asset${move.length > 1 ? 's' : ''}` : 'New folder', (d) => {
          d.folders.push({ id, name, scope: 'assets' })
          for (const a of d.assets) if (move.includes(a.id)) a.folderId = id
        })
        reveal({ kind: 'folder', id }, { panel: 'assets' })
        setTimeout(() => (rt.renaming = { kind: 'folder', id }), 60)
      },
    },
    {
      id: 'asset.moveToFolder', title: 'Move to folder', group: 'Media', icon: FolderInput, contexts: ['asset'], menuSection: 6,
      pick: { kind: 'folder', placeholder: 'Choose a folder', filter: (r) => byId(pj.doc.folders, r.id)?.scope === 'assets' },
      when: (c) => c.target?.kind === 'asset',
      run: (c) => {
        const f = c.args?.picked as EntityRef | undefined
        const folder = f && byId(pj.doc.folders, f.id)
        if (!folder || folder.scope !== 'assets') return
        moveAssets(assetIds(c), folder.id)
      },
    },
    {
      id: 'asset.copy', title: 'Copy', group: 'Edit', icon: Copy, shortcut: 'mod+c', scope: 'assets', hidden: true,
      when: (c) => c.selection.some((s) => s.kind === 'asset'),
      run: (c) => { clipboard.sources = c.selection.filter((s) => s.kind === 'asset').map((s) => ({ kind: 'asset' as const, id: s.id })); clipboard.items = [] },
    },
    { id: 'nav.transcode', title: 'Show Transcode queue', group: 'Navigation', icon: HardDriveUpload, run: () => ensurePanel('transcode') },
  ])
}

export function moveAssets(ids: Id[], folderId: Id | null) {
  const pj = useProject()
  const ids2 = ids.filter((id) => byId(pj.doc.assets, id)?.folderId !== folderId)
  if (!ids2.length) return
  const to = byId(pj.doc.folders, folderId)?.name ?? 'the top level'
  pj.commit(`Move ${ids2.length > 1 ? ids2.length + ' assets' : byId(pj.doc.assets, ids2[0])?.name} to ${to}`, (d) => { for (const a of d.assets) if (ids2.includes(a.id)) a.folderId = folderId })
  useRuntime().toast({ kind: 'info', title: `Moved to ${to}`, timeout: 2500, action: { label: 'Undo', run: () => pj.undo() } })
}
