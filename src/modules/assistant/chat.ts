// Chat state + the "simulated LLM" timing: think 0.6–1.4 s, then stream the answer word by word.
// The answer is computed after thinking, from the live stores, so it reflects the state at answer time.
import { reactive } from 'vue'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { answer, suggestPrompts, type Answer, type AskState } from './intents'

export interface Msg extends Partial<Answer> {
  id: number
  role: 'user' | 'assistant'
  text: string
  /** words revealed so far (assistant, while streaming) */
  shown?: string
  streaming?: boolean
  suggestions?: string[]
  /** action indexes the user already ran (shown as done, never auto-run) */
  ran?: number[]
}

export const chat = reactive({ messages: [] as Msg[], thinking: false })
let seq = 1
let generation = 0

export function askState(): AskState {
  const pj = useProject()
  const rt = useRuntime()
  return {
    doc: pj.doc, liveDoc: pj.liveDoc, pcs: rt.pcs, distribution: rt.distribution, mode: pj.mode, pending: pj.pending,
    primary: rt.primary, clock: (k, id) => rt.play[`${k}:${id}`]?.time ?? 0,
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function ask(q: string) {
  const text = q.trim()
  if (!text) return
  const gen = generation
  chat.messages.push({ id: seq++, role: 'user', text })
  chat.thinking = true
  await wait(600 + Math.random() * 800)
  if (gen !== generation) return
  const a = answer(text, askState())
  chat.thinking = false
  chat.messages.push({ id: seq++, role: 'assistant', text: a.text, card: a.card, actions: a.actions, shown: '', streaming: true, ran: [] })
  const msg = chat.messages[chat.messages.length - 1] // the reactive proxy
  const parts = a.text.split(/(\s+)/)
  for (let i = 0; i < parts.length; i += 2) {
    if (gen !== generation) return
    msg.shown = parts.slice(0, i + 1).join('')
    await wait(18 + Math.random() * 22)
  }
  msg.shown = a.text
  msg.streaming = false
  msg.suggestions = suggestPrompts(askState(), chat.messages.filter((m) => m.role === 'user').map((m) => m.text))
}

export function clearChat() {
  generation++
  chat.messages = []
  chat.thinking = false
}
