// Palette ranking: fuzzy subsequence match (case/diacritics-insensitive) + in-memory MRU.
const fold = (c: string) => c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** score > 0 and the matched character indexes in `text`, or null. Spaces in the query are ignored. */
export function fuzzy(query: string, text: string): { score: number; idx: number[] } | null {
  const q = fold(query).replace(/\s+/g, '')
  if (!q) return { score: 0, idx: [] }
  const chars = [...text]
  const t = chars.map((c) => fold(c)[0] ?? '')
  // word start: after a separator, or a camelCase hump
  const wordStart = (i: number) => i === 0 || /[^a-z0-9]/.test(t[i - 1]) || (chars[i] !== chars[i].toLowerCase() && chars[i - 1] === chars[i - 1].toLowerCase())
  const flat = t.join('')
  // contiguous hit is best; at a word start better still
  let at = flat.indexOf(q)
  if (at >= 0) {
    for (let k = at; k >= 0; k = flat.indexOf(q, k + 1)) if (wordStart(k)) { at = k; break }
    const bonus = at === 0 ? 1000 : wordStart(at) ? 800 : 600
    return { score: bonus + q.length * 10 - at, idx: [...Array(q.length).keys()].map((k) => at + k) }
  }
  // subsequence; first try preferring word starts, then plain greedy
  const pass = (prefer: boolean) => {
    const idx: number[] = []
    let score = 100
    let i = 0
    for (const c of q) {
      let j = t.indexOf(c, i)
      if (j < 0) return null
      const consecutive = idx.length > 0 && j === idx[idx.length - 1] + 1
      if (prefer && !consecutive && !wordStart(j)) for (let k = j + 1; k < t.length; k++) if (t[k] === c && wordStart(k)) { j = k; break }
      score += wordStart(j) ? 8 : consecutive ? 5 : 0
      score -= (j - i) * 0.5
      idx.push(j)
      i = j + 1
    }
    return { score, idx }
  }
  return pass(true) ?? pass(false)
}

// ---------- most recently used commands (session only) ----------
const mru: string[] = []
export function touch(key: string) {
  const i = mru.indexOf(key)
  if (i >= 0) mru.splice(i, 1)
  mru.unshift(key)
  if (mru.length > 30) mru.pop()
}
/** lower = more recent; unknown = Infinity */
export const recency = (key: string) => { const i = mru.indexOf(key); return i < 0 ? Infinity : i }
