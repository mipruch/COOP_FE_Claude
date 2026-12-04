import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './style.css'
import { startClock } from './core/clock'
import { installShortcuts } from './core/shortcuts'
import { registerCoreCommands } from './shell/coreCommands'
import { useRuntime } from './core/store/runtime'
import { useProject } from './core/store/project'
import { resolveSignal } from './core/resolve'
import { runCommand } from './core/commands'
import * as media from './modules/media'
import * as timeline from './modules/timeline'
import * as playlist from './modules/playlist'
import * as canvas from './modules/canvas'
import * as mapping from './modules/mapping'
import * as devices from './modules/devices'
import * as palette from './modules/palette'
import * as assistant from './modules/assistant'

const app = createApp(App)
app.use(createPinia())
registerCoreCommands()
for (const m of [media, timeline, playlist, canvas, mapping, devices, palette, assistant]) m.register()
const rt = useRuntime()
installShortcuts(() => rt.focusedPanel)
startClock()
app.mount('#app')
// test/debug handle (Playwright assertions read state through this). `signal()` is what the
// outputs show right now (live document + PC status); `run` reaches the command registry.
const pj = useProject()
;(window as unknown as { __coop: unknown }).__coop = { rt, pj, signal: () => resolveSignal(pj.liveDoc, rt.pcStatus), run: runCommand }
