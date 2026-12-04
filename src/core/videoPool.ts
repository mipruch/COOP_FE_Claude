// Shared pool of hidden <video>/<img> elements. Canvas textures, Details previews and
// node thumbnails all sample these, so each visible clip instance decodes once.
// ponytail: LRU by last use; ceiling ≈ MAX simultaneous decoders – raise if a show needs more.
const MAX = 12
type Media = HTMLVideoElement | HTMLImageElement
interface Slot { el: Media; url: string; used: number }
const pool = new Map<string, Slot>()

function make(url: string): Media {
  if (/\.(png|jpe?g|webp|gif)(\?|$)/i.test(url) || url.startsWith('data:image')) {
    const img = new Image()
    img.src = url
    return img
  }
  const v = document.createElement('video')
  v.src = url
  v.muted = true // ponytail: prototype is silent; volume shown in UI only
  v.playsInline = true
  v.preload = 'auto'
  v.crossOrigin = 'anonymous'
  return v
}

/** get (or create) the element for `url`; `slot` separates simultaneous instances of the same file */
export function acquire(url: string, slot = 'main', kind?: 'image'): Media {
  const key = `${url}|${slot}`
  let s = pool.get(key)
  if (!s) {
    if (pool.size >= MAX) evict()
    s = { el: kind === 'image' ? Object.assign(new Image(), { src: url }) : make(url), url, used: performance.now() }
    pool.set(key, s)
  }
  s.used = performance.now()
  return s.el
}

function evict() {
  let oldest: [string, Slot] | null = null
  for (const e of pool) if (!oldest || e[1].used < oldest[1].used) oldest = e
  if (!oldest) return
  const el = oldest[1].el
  if (el instanceof HTMLVideoElement) { el.pause(); el.removeAttribute('src'); el.load() }
  pool.delete(oldest[0])
}

/** keep a video at `time`, playing/paused like the transport; seeks only on drift */
export function sync(el: Media, time: number, playing: boolean, rate = 1) {
  if (!(el instanceof HTMLVideoElement)) return
  if (el.readyState >= 1) {
    const d = el.duration || Infinity
    const t = Math.min(Math.max(time, 0), Math.max(0, d - 0.05))
    if (Math.abs(el.currentTime - t) > (playing ? 0.25 : 0.04)) el.currentTime = t
  }
  if (el.playbackRate !== rate && rate > 0) el.playbackRate = rate
  if (playing && el.paused) el.play().catch(() => {})
  else if (!playing && !el.paused) el.pause()
}

export const isReady = (el: Media) => (el instanceof HTMLVideoElement ? el.readyState >= 2 : el.complete && el.naturalWidth > 0)
