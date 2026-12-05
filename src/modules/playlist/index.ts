// playlist module entry: transport, editing and clipboard commands (UC3, UC4).
import { ClipboardPaste, Copy, ListVideo, Play, Repeat, SkipBack, SkipForward, Square, Timer } from 'lucide-vue-next'
import { defineCommands, registerSelectAll } from '@/core/commands'
import type { EntityRef, Id } from '@/core/model'
import { byId, wouldCycle } from '@/core/resolve'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { reveal } from '@/shell/dock'
import { clipboard } from '@/modules/media/clipboard'
import { insertSources, itemStarts } from './ops'

/** playlists have no frame rate of their own: their timecodes count 25 fps frames */
export const PL_FPS = 25

/** jump the playlist's transport to the start of item `index` */
export function seekItem(playlistId: Id, index: number, play?: boolean) {
  const pj = useProject()
  const rt = useRuntime()
  const p = byId(pj.doc.playlists, playlistId)
  if (!p || !p.items.length) return
  const { starts } = itemStarts(pj.doc, p)
  const st = rt.playState(`playlist:${playlistId}`)
  st.time = starts[(index + p.items.length) % p.items.length] + 1e-3
  if (play != null) st.playing = play
}

export function currentIndex(playlistId: Id): number {
  const pj = useProject()
  const p = byId(pj.doc.playlists, playlistId)
  if (!p) return -1
  const { starts, total } = itemStarts(pj.doc, p)
  if (!total) return -1
  const raw = useRuntime().playState(`playlist:${playlistId}`).time
  const t = p.loop ? ((raw % total) + total) % total : Math.min(raw, total - 1e-6)
  let i = 0
  while (i + 1 < starts.length && starts[i + 1] <= t) i++
  return i
}

export function openPlaylist(id: Id) {
  useRuntime().openPlaylist = id
  reveal({ kind: 'playlist', id }, { panel: 'playlist', workspace: 'playlist' })
}

export function register() {
  const pj = useProject()
  const rt = useRuntime()
  const open = () => byId(pj.doc.playlists, rt.openPlaylist)
  const key = () => `playlist:${rt.openPlaylist}`
  const selItems = () => rt.selection.filter((s) => s.kind === 'playlistItem' && s.parentId === rt.openPlaylist)

  registerSelectAll('playlist', () => open()?.items.map((i): EntityRef => ({ kind: 'playlistItem', id: i.id, parentId: rt.openPlaylist })) ?? [])

  defineCommands([
    {
      id: 'playlist.play', title: () => (rt.play[key()]?.playing ? 'Pause playlist' : 'Play playlist'), group: 'Playback', icon: Play, shortcut: 'space', scope: 'playlist',
      when: () => !!open(), run: () => { const s = rt.playState(key()); s.playing = !s.playing },
    },
    { id: 'playlist.stop', title: 'Stop playlist', group: 'Playback', icon: Square, scope: 'playlist', when: () => !!open(), run: () => { const s = rt.playState(key()); s.playing = false; s.time = 0 } },
    { id: 'playlist.next', title: 'Next item', group: 'Playback', icon: SkipForward, shortcut: 'arrowdown', scope: 'playlist', when: () => !!open(), run: () => seekItem(rt.openPlaylist, currentIndex(rt.openPlaylist) + 1) },
    { id: 'playlist.prev', title: 'Previous item', group: 'Playback', icon: SkipBack, shortcut: 'arrowup', scope: 'playlist', when: () => !!open(), run: () => seekItem(rt.openPlaylist, currentIndex(rt.openPlaylist) - 1) },
    {
      id: 'playlist.loop', title: () => (open()?.loop ? 'Turn playlist loop off' : 'Loop playlist'), group: 'Playback', icon: Repeat, shortcut: 'l', scope: 'playlist', when: () => !!open(),
      run: () => { const p = open()!; pj.commit(`${p.loop ? 'Stop looping' : 'Loop'} ${p.name}`, (d) => { const x = byId(d.playlists, p.id)!; x.loop = !x.loop }) },
    },
    { id: 'playlist.open', title: 'Open in Playlist editor', group: 'Navigation', icon: ListVideo, contexts: ['playlist'], menuSection: 0, when: (c) => c.target?.kind === 'playlist', run: (c) => openPlaylist(c.target!.id) },
    {
      id: 'playlist.playFrom', title: 'Play from here', group: 'Playback', icon: Play, contexts: ['playlistItem'], menuSection: 0, hidden: true,
      when: (c) => c.target?.kind === 'playlistItem' && !!c.target.parentId,
      run: (c) => { const p = byId(pj.doc.playlists, c.target!.parentId!); if (p) seekItem(p.id, p.items.findIndex((i) => i.id === c.target!.id), true) },
    },
    {
      id: 'playlist.setHold', title: 'Set display duration…', group: 'Edit', icon: Timer, contexts: ['playlistItem'], menuSection: 2, hidden: true,
      when: (c) => c.target?.kind === 'playlistItem',
      run: (c) => {
        const p = byId(pj.doc.playlists, c.target!.parentId ?? '') ?? pj.doc.playlists.find((x) => x.items.some((i) => i.id === c.target!.id))
        const it = p?.items.find((i) => i.id === c.target!.id)
        if (!p || !it) return
        const v = window.prompt('Show this item for how many seconds? (empty = its own length)', it.hold != null ? String(it.hold) : '')
        if (v == null) return
        const n = Number(v.replace(',', '.'))
        pj.commit('Set display duration', (d) => { const x = byId(d.playlists, p.id)!.items.find((i) => i.id === it.id)!; if (v.trim() === '') delete x.hold; else if (n > 0) x.hold = n })
      },
    },
    {
      id: 'playlist.copy', title: 'Copy items', group: 'Edit', icon: Copy, shortcut: 'mod+c', scope: 'playlist', hidden: true, when: () => selItems().length > 0,
      run: () => {
        const p = open()!
        const ids = selItems().map((s) => s.id)
        clipboard.items = p.items.filter((i) => ids.includes(i.id)).map(({ id: _id, ...rest }) => JSON.parse(JSON.stringify(rest)))
        clipboard.sources = []
        rt.toast({ kind: 'info', title: `Copied ${ids.length} item${ids.length > 1 ? 's' : ''}`, timeout: 1500 })
      },
    },
    {
      id: 'playlist.paste', title: 'Paste into playlist', group: 'Edit', icon: ClipboardPaste, shortcut: 'mod+v', scope: 'playlist', hidden: true,
      when: () => !!open() && (clipboard.items.length > 0 || clipboard.sources.length > 0),
      run: () => {
        const p = open()!
        const last = selItems().at(-1)
        const at = last ? p.items.findIndex((i) => i.id === last.id) + 1 : p.items.length
        let r = { added: [] as Id[], skipped: [] as unknown[] }
        const src = clipboard.items.length ? clipboard.items : clipboard.sources
        // nothing insertable → no commit (no empty undo step)
        if (src.every((s) => wouldCycle(pj.doc, p.id, 'source' in s ? s.source : s))) r.skipped = src
        else pj.commit(`Paste into ${p.name}`, (d) => { r = insertSources(d, p.id, src, at) })
        rt.select(null)
        for (const id of r.added) rt.select({ kind: 'playlistItem', id, parentId: p.id }, 'add')
        if (r.skipped.length) rt.toast({ kind: 'warning', title: `${r.skipped.length} item${r.skipped.length > 1 ? 's' : ''} not pasted`, body: `They contain ${p.name} (directly or nested), so they would loop forever.` })
      },
    },
  ])
}
