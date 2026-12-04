// Imperative dialogs (confirm / choice) rendered by DialogHost. Used e.g. by UF2's
// "new version has a different duration" decision.
import { ref } from 'vue'
export interface DialogChoice { id: string; label: string; description?: string; variant?: 'primary' | 'default' | 'danger' }
export interface DialogSpec { title: string; body?: string; list?: string[]; choices: DialogChoice[]; tone?: 'warning' | 'danger' | 'info'; testid?: string; input?: { value: string; placeholder?: string } }
export const activeDialog = ref<(DialogSpec & { resolve: (id: string | null) => void }) | null>(null)
export function choose(spec: DialogSpec): Promise<string | null> {
  return new Promise((resolve) => { activeDialog.value = { ...spec, resolve } })
}
export async function confirm(title: string, body?: string, ok = 'OK', danger = false) {
  return (await choose({ title, body, choices: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: ok, variant: danger ? 'danger' : 'primary' }] })) === 'ok'
}
/** text prompt (window.prompt is not available in Electron); resolves to the text, or null if cancelled */
export async function askText(title: string, value = '', ok = 'Rename') {
  const input = { value }
  const id = await choose({ title, tone: 'info', input, testid: 'dialog-text', choices: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: ok, variant: 'primary' }] })
  return id === 'ok' && input.value.trim() ? input.value.trim() : null
}
