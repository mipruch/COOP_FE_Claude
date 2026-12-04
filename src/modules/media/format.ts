// One-line technical summary of an asset, as in the Figma list items ("3840×2160 · 60 fps · HAP").
import type { Asset } from '@/core/model'
import { currentVersion } from '@/core/resolve'

export function assetMeta(a: Asset | undefined): string {
  const v = a && currentVersion(a)
  if (!a || !v) return 'Missing source'
  if (a.kind === 'audio') return [v.sampleRate && `${+(v.sampleRate / 1000).toFixed(1)} kHz`, v.audioChannels && `${v.audioChannels} ch`, v.codec].filter(Boolean).join(' · ')
  const res = v.width ? `${v.width}×${v.height}` : ''
  if (a.kind === 'image') return [res, v.codec].filter(Boolean).join(' · ')
  return [res, v.fps && `${+v.fps.toFixed(2)} fps`, v.codec].filter(Boolean).join(' · ')
}
