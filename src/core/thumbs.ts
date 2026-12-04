// Poster-frame thumbnails: decode once off-screen, cache a small JPEG data URL per media URL.
import { reactive } from 'vue'
const cache = reactive(new Map<string, string>())
const pending = new Set<string>()

export function thumbFor(url: string | undefined, at = 0.15): string | undefined {
  if (!url) return undefined
  if (/\.(png|jpe?g|webp|gif)$/i.test(url) || url.startsWith('data:image')) return url
  const hit = cache.get(url)
  if (hit || pending.has(url)) return hit
  pending.add(url)
  const v = document.createElement('video')
  v.muted = true
  v.preload = 'auto'
  v.crossOrigin = 'anonymous'
  v.src = url
  v.addEventListener('loadedmetadata', () => { v.currentTime = Math.min(v.duration * at, Math.max(0, v.duration - 0.1)) || 0 }, { once: true })
  v.addEventListener('seeked', () => {
    try {
      const c = document.createElement('canvas')
      c.width = 160; c.height = 90
      c.getContext('2d')!.drawImage(v, 0, 0, 160, 90)
      cache.set(url, c.toDataURL('image/jpeg', 0.7))
    } catch { /* tainted / not decodable → no thumb */ }
    v.removeAttribute('src'); v.load()
  }, { once: true })
  v.addEventListener('error', () => pending.delete(url), { once: true })
  return undefined
}
