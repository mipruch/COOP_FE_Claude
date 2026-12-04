// assistant module entry: `assistant.ask` plus the hidden commands its action chips run.
// Every chip goes through runCommand → one undo step, same toasts as the normal UI.
import { Sparkles } from 'lucide-vue-next'
import { defineCommands, getCommand, runCommand } from '@/core/commands'
import type { EntityRef, Id, SourceRef } from '@/core/model'
import { uid } from '@/core/model'
import { byId } from '@/core/resolve'
import { findEntity, setFeed, sourceName } from '@/core/entities'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { dockApi, ensurePanel, hasPanel, reveal } from '@/shell/dock'
import { ask } from './chat'

const focusInput = () => setTimeout(() => (document.querySelector('[data-testid="assistant-input"]') as HTMLElement | null)?.focus(), 80)

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  const undo = { label: 'Undo', run: () => pj.undo() }
  const previewBody = () => (pj.mode === 'preview' ? 'Prepared in Preview – Take to Live to show it.' : undefined)

  defineCommands([
    {
      id: 'assistant.ask', title: 'Ask Assistant', group: 'Assistant', icon: Sparkles, hidden: true,
      run: (c) => {
        if (!hasPanel('assistant')) void runCommand('assistant.toggle')
        else if (dockApi.value?.activePanel?.id !== 'assistant') ensurePanel('assistant')
        focusInput()
        const q = String(c.args?.q ?? '').trim()
        if (q) void ask(q)
      },
    },
    { id: 'assistant.reveal', title: 'Show', group: 'Navigation', hidden: true, when: (c) => !!c.target && !!findEntity(pj.doc, c.target), run: (c) => reveal(c.target!) },
    {
      id: 'assistant.applyMapping', title: 'Apply mapping', group: 'Mapping', hidden: true,
      when: (c) => { const a = c.args ?? {}; return !!byId(pj.doc.pcs, a.pcId as Id)?.outputs.some((o) => o.id === a.outputId) && !!byId(pj.doc.regions, a.regionId as Id) },
      run: (c) => {
        const { pcId, outputId, regionId } = c.args as { pcId: Id; outputId: Id; regionId: Id }
        const pc = byId(pj.doc.pcs, pcId)!
        const label = `${pc.name} · ${pc.outputs.find((o) => o.id === outputId)?.name} → ${byId(pj.doc.regions, regionId)?.name}`
        pj.commit(`Map ${label}`, (d) => {
          d.mappings = d.mappings.filter((m) => m.outputId !== outputId)
          d.mappings.push({ id: uid('m'), pcId, outputId, regionId, crop: { x: 0, y: 0, w: 1, h: 1 } })
        })
        rt.toast({ kind: 'success', title: `Mapped ${label}`, body: previewBody(), action: undo })
      },
    },
    {
      id: 'assistant.createPlaylist', title: 'Create playlist', group: 'Media', hidden: true,
      when: (c) => Array.isArray(c.args?.assetIds) && (c.args!.assetIds as Id[]).some((id) => byId(pj.doc.assets, id)),
      run: (c) => {
        const ids = (c.args!.assetIds as Id[]).filter((id) => byId(pj.doc.assets, id))
        const id = uid('pl')
        const name = String(c.args?.name ?? 'New playlist')
        pj.commit(`Create playlist ${name}`, (d) => {
          d.playlists.push({ id, name, loop: true, items: ids.map((a) => ({ id: uid('pi'), source: { kind: 'asset' as const, id: a }, ...(byId(d.assets, a)?.kind === 'image' ? { hold: 10 } : {}) })) })
        })
        if (getCommand('playlist.open')) void runCommand('playlist.open', { kind: 'playlist', id })
        else reveal({ kind: 'playlist', id })
        rt.toast({ kind: 'success', title: `Created playlist ${name}`, body: `${ids.length} items. It plays nowhere until you send it to a region.`, action: undo })
      },
    },
    {
      id: 'assistant.sendToRegion', title: 'Send to region', group: 'Media', hidden: true,
      when: (c) => !!c.target && !!findEntity(pj.doc, c.target) && !!c.args?.picked && !!findEntity(pj.doc, c.args.picked as EntityRef),
      run: (c) => {
        const to = c.args!.picked as { kind: 'region' | 'group'; id: Id }
        // the Media module owns sending assets/playlists; timelines (and a missing module) use setFeed directly
        if (c.target!.kind !== 'timeline' && getCommand('media.sendToRegion')) return runCommand('media.sendToRegion', c.target, { picked: to })
        const src = c.target as SourceRef
        const where = findEntity(pj.doc, to)?.name
        let replaced: string[] = []
        pj.commit(`Send ${sourceName(pj.doc, src)} to ${where}`, (d) => { replaced = setFeed(d, to, src).replaced })
        rt.toast({ kind: 'success', title: `${sourceName(pj.doc, src)} now plays on ${where}`, body: replaced.length ? `Replaced: ${replaced.join(', ')}` : previewBody(), action: undo })
      },
    },
  ])
}
