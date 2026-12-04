import { expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { seedProject } from '../../src/core/seed'
import { duplicateEntity } from '../../src/core/entities'
import { useProject } from '../../src/core/store/project'

test('duplicate works on a reactive document and names copies before the extension', () => {
  const d = reactive(seedProject())
  const id = duplicateEntity(d, { kind: 'asset', id: 'a_intro' })!
  expect(d.assets.find((a) => a.id === id)!.name).toBe('Intro_Black_Hall copy.mov')
  const id2 = duplicateEntity(d, { kind: 'asset', id })!
  expect(d.assets.find((a) => a.id === id2)!.name).toBe('Intro_Black_Hall copy 2.mov')
})

test('system commits stay off the undo stack and survive undo of earlier user edits', () => {
  setActivePinia(createPinia())
  const pj = useProject()
  pj.commit('user edit', (d) => { d.timelines[0].loop = !d.timelines[0].loop })
  pj.commit('conversion finished', (d) => { d.folders.push({ id: 'f_sys', name: 'Converted', scope: 'assets' }) }, { system: true })
  expect(pj.undoLabel).toBe('user edit')
  pj.undo()
  expect(pj.doc.folders.some((f) => f.id === 'f_sys')).toBe(true)
  pj.redo()
  expect(pj.doc.folders.filter((f) => f.id === 'f_sys')).toHaveLength(1)
})
