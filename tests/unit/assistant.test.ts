import { describe, expect, test } from 'bun:test'
import { seedDistribution, seedProject, seedRuntimePCs } from '../../src/core/seed'
import { answer, mentions, suggestPrompts, type AskState } from '../../src/modules/assistant/intents'

const NOW = Date.now()
function state(over: Partial<AskState> = {}): AskState {
  const doc = seedProject()
  return { doc, liveDoc: doc, pcs: seedRuntimePCs(), distribution: seedDistribution(), mode: 'live', pending: [], now: NOW, ...over }
}
const cmds = (a: { actions: { command: string }[] }) => a.actions.map((x) => x.command)

describe('loose entity matching', () => {
  test('case and diacritics insensitive, partial', () => {
    const d = seedProject()
    expect(mentions('what is on stena', d)[0].ref).toEqual({ kind: 'group', id: 'g_stena' })
    expect(mentions('why is led-ctrl offline', d)[0].ref).toEqual({ kind: 'pc', id: 'pc_led' })
    expect(mentions('ledctrl', d)[0].ref.id).toBe('pc_led')
    expect(mentions('applause', d)[0].ref).toEqual({ kind: 'asset', id: 'a_applause' })
    expect(mentions('the intro video', d)[0].ref.id).toBe('a_intro')
    // longer full name wins over its prefix
    expect(mentions('COOP HD 2 status', d)[0].ref.id).toBe('pc_hd2')
    expect(mentions('COOP HD status', d)[0].ref.id).toBe('pc_hd')
    // generic words alone are not mentions
    expect(mentions('which region', d)).toHaveLength(0)
  })
})

describe('intents', () => {
  test('1. why is a PC offline → reason, last seen, affected region, missing files, actions', () => {
    const a = answer('Why is LED-CTRL offline?', state())
    expect(a.text).toContain('offline')
    expect(a.text).toContain('No heartbeat for 12 min')
    expect(a.text).toContain('12 min ago')
    expect(a.text).toContain('TV') // region it drives
    expect(a.text).toContain('not LIVE')
    expect(a.text).toContain('Applause.wav')
    expect(a.card?.badge?.label).toBe('Offline')
    expect(cmds(a)).toEqual(['pc.restart', 'media.redistribute', 'assistant.reveal'])
    expect(a.actions.at(-1)?.target).toEqual({ kind: 'pc', id: 'pc_led' })
  })
  test('1b. which devices have problems → lists offline and warning PCs', () => {
    const a = answer('Which devices have problems?', state())
    expect(a.text).toContain('LED-CTRL')
    expect(a.text).toContain('IMPERATOR')
    expect(a.text).toContain('High GPU temperature')
    expect(a.text).not.toContain('COOP HD –')
  })
  test('1c. a display resolves to its PC; warning PC offers Identify', () => {
    const a = answer("what's wrong with kiosk 01", state())
    expect(a.text).toContain('Kiosk 01 is connected to IMPERATOR · DP 1')
    expect(cmds(a)).toContain('pc.identify')
  })
  test('2. missing file (Figma example) → explains offline PC, Redistribute when online + Show PC', () => {
    const a = answer('Applause.wav is missing on one PC – can you fix it?', state())
    expect(a.text).toContain('isn’t on LED-CTRL')
    expect(a.text).toContain('offline for 12 min')
    expect(a.card?.badge?.label).toBe('Missing on LED-CTRL')
    expect(a.actions.map((x) => x.label)).toEqual(['Redistribute when online', 'Show PC'])
  })
  test('2b. distribution overview mentions copies in progress and deleted sources', () => {
    const a = answer('distribution status', state())
    expect(a.text).toContain('Scene_02_Forest.mov → COOP HD 2 (40 %)')
    expect(a.text).toContain('Logo_Reveal_old.mov')
  })
  test('3. what is playing on a group / where does a source play', () => {
    const a = answer("What's playing on Stena?", state({ clock: () => 30 }))
    expect(a.text).toContain('Main Show')
    expect(a.text).toContain('Intro – Main')
    expect(a.card?.badge?.label).toBe('LIVE')
    const w = answer('Where does Lobby Loop play?', state())
    expect(w.text).toContain('TV (direct feed)')
    expect(w.text).toContain('Main Show › Region 1')
  })
  test('4. map output to region → proposal + hidden apply command; already-mapped case is honest', () => {
    const a = answer('Map IMPERATOR · DP 1 to Region 1', state())
    expect(a.text).toContain('IMPERATOR · DP 1 → Region 1')
    expect(a.text).toContain('Nothing has changed yet')
    expect(a.actions[0]).toMatchObject({ command: 'assistant.applyMapping', args: { pcId: 'pc_imp', outputId: 'o_imp_1', regionId: 'r_1' } })
    const b = answer('Map COOP HD · HDMI 2 to Stěna', state())
    expect(b.text).toContain('already shows Region Center')
    expect(cmds(b)).not.toContain('assistant.applyMapping')
    const c = answer('connect COOP HD HDMI 1 to TV', state())
    expect(c.text).toContain('replaces its current mapping to Region Left')
  })
  test('5. playlist from folder → proposal with the folder’s visual assets', () => {
    const a = answer('Build a playlist from Video Assets', state())
    expect(a.actions[0].command).toBe('assistant.createPlaylist')
    expect(a.actions[0].args?.assetIds).toEqual(['a_intro', 'a_forest', 'a_particles', 'a_finale', 'a_logo'])
    expect(a.actions[0].args?.name).toBe('Video Assets Playlist')
  })
  test('6. send asset to region → warns about replaced routing', () => {
    const a = answer('Send Logo_Reveal to region 1', state())
    expect(a.actions[0]).toMatchObject({ command: 'assistant.sendToRegion', target: { kind: 'asset', id: 'a_logo' }, args: { picked: { kind: 'region', id: 'r_1' } } })
    expect(a.text).toContain('Main Show · Region 1')
  })
  test('7. pending changes in Preview → list + Take to Live / Discard', () => {
    const live = seedProject()
    const doc = seedProject()
    doc.regions[4].name = 'TV Lobby'
    const a = answer("what's pending?", state({ doc, liveDoc: live, mode: 'preview', pending: ['regions:r_tv'] }))
    expect(a.text).toContain('TV Lobby (Region, changed)')
    expect(cmds(a)).toEqual(['live.take', 'live.discard'])
    expect(cmds(answer('take to live', state()))).toEqual(['mode.toggle'])
  })
  test('8. how-to help topics', () => {
    expect(cmds(answer('How do I upload a video?', state()))).toContain('media.upload')
    expect(cmds(answer('how do I replace a file with a new version', state()))).toContain('nav.assets')
    expect(cmds(answer('How do I group displays?', state()))).toContain('ws.setup')
    expect(cmds(answer('how do I map outputs', state()))).toContain('ws.mapping')
    expect(answer('what is the difference between preview and live', state()).text).toContain('Take to Live')
    expect(cmds(answer('keyboard shortcuts help', state()))).toContain('help.shortcuts')
  })
  test('9. fallback + deictic "it" uses the selection', () => {
    expect(answer('banana', state()).text).toContain('not sure')
    const a = answer("what's wrong with it?", state({ primary: { kind: 'pc', id: 'pc_imp' } }))
    expect(a.card?.title).toBe('IMPERATOR')
  })
  test('suggested prompts come from state', () => {
    const s = suggestPrompts(state())
    expect(s[0]).toBe('Why is LED-CTRL offline?')
    expect(s).toHaveLength(3)
    expect(suggestPrompts(state({ primary: { kind: 'region', id: 'r_tv' } }))[0]).toBe("What's playing on TV?")
    expect(suggestPrompts(state(), ['Why is LED-CTRL offline?'])).not.toContain('Why is LED-CTRL offline?')
  })
})
