import { expect, test } from 'bun:test'
import { seedProject } from '../../src/core/seed'
import { insertSources, itemStarts, moveItems } from '../../src/modules/playlist/ops'

test('insert at index, refuse cycles', () => {
  const doc = seedProject()
  const r = insertSources(doc, 'pl_preshow', [{ kind: 'asset', id: 'a_forest' }, { kind: 'playlist', id: 'pl_preshow' }], 1)
  const p = doc.playlists.find((x) => x.id === 'pl_preshow')!
  expect(r.added.length).toBe(1)
  expect(r.skipped).toEqual([{ kind: 'playlist', id: 'pl_preshow' }])
  expect(p.items.map((i) => i.source.id)).toEqual(['a_logo', 'a_forest', 'a_intro', 'a_led'])
  // Lobby Loop inside Pre-show is fine; Pre-show inside Lobby Loop then would be a cycle
  insertSources(doc, 'pl_preshow', [{ kind: 'playlist', id: 'pl_lobby' }])
  expect(insertSources(doc, 'pl_lobby', [{ kind: 'playlist', id: 'pl_preshow' }]).skipped.length).toBe(1)
})

test('reorder keeps relative order and copies keep hold', () => {
  const doc = seedProject()
  const p = doc.playlists[0]
  moveItems(p, ['pi4', 'pi5'], 0)
  expect(p.items.map((i) => i.id)).toEqual(['pi4', 'pi5', 'pi1', 'pi2', 'pi3'])
  moveItems(p, ['pi4'], 5)
  expect(p.items.map((i) => i.id)).toEqual(['pi5', 'pi1', 'pi2', 'pi3', 'pi4'])
  insertSources(doc, p.id, [{ source: { kind: 'asset', id: 'a_logostill' }, hold: 3 }], 0)
  expect(p.items[0].hold).toBe(3)
  expect(itemStarts(doc, p).starts.slice(0, 3)).toEqual([0, 3, 90])
})
