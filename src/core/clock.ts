// Single rAF clock advancing every playing transport (timelines, playlists, region feeds).
import { byId, sourceDuration, timelineLength } from './resolve'
import { useProject } from './store/project'
import { useRuntime } from './store/runtime'
import type { ClockFn } from './resolve'

let started = false
export function startClock() {
  if (started) return
  started = true
  const rt = useRuntime()
  const pj = useProject()
  let last = performance.now()
  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    const doc = pj.liveDoc
    for (const [key, st] of Object.entries(rt.play)) {
      if (!st.playing) continue
      let t = st.time + dt * st.rate
      const [kind, id] = key.split(':') as [string, string]
      let len = 0
      let loop = true
      if (kind === 'timeline') { const tl = byId(doc.timelines, id); len = tl ? timelineLength(tl) : 0; loop = !!tl?.loop }
      else if (kind === 'playlist') { const p = byId(doc.playlists, id); len = p ? sourceDuration(doc, { kind: 'playlist', id }) : 0; loop = !!p?.loop }
      if (len && t >= len) {
        if (loop) t %= len
        else { t = len; st.playing = false }
      }
      st.time = t
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

/** clock lookup used by resolve.regionStack; region/group feeds auto-run (they loop) */
export function useClockFn(): ClockFn {
  const rt = useRuntime()
  return (kind, id) => {
    const key = `${kind}:${id}`
    if (kind === 'region' && !rt.play[key]) rt.play[key] = { playing: true, time: 0, rate: 1 }
    return rt.play[key]?.time ?? 0
  }
}
