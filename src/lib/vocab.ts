/**
 * Vocabularies of words the user has used before (photo tags, custom field names), counted from
 * their own data. Because they're derived from items and photos, they sync with them and need no
 * storage of their own; a word nobody uses any more simply drops out.
 */

export interface VocabEntry {
  /** The spelling shown: the one used most often. */
  value: string
  count: number
  /** For field names: the type used most often with it. */
  type?: string
}

/** Lowercase, letters and digits only, so "Serial No." and "serial no" count as the same word. */
export const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Counts uses case-insensitively, most used first. `types` gives a type per use, aligned with `values`. */
export function countVocabulary(values: string[], types?: (string | undefined)[]): VocabEntry[] {
  const groups = new Map<string, { spellings: Map<string, number>; types: Map<string, number>; count: number }>()
  values.forEach((raw, i) => {
    const value = raw.trim()
    const key = normalize(value)
    if (!key) return
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { spellings: new Map(), types: new Map(), count: 0 }))
    g.count++
    g.spellings.set(value, (g.spellings.get(value) ?? 0) + 1)
    const t = types?.[i]
    if (t) g.types.set(t, (g.types.get(t) ?? 0) + 1)
  })
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
  return [...groups.values()]
    .map((g) => ({ value: top(g.spellings)!, count: g.count, ...(g.types.size ? { type: top(g.types) } : {}) }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/** Edit distance where swapping two neighbouring letters counts as one typo. Capped: returns max+1 once exceeded. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], before[j - 2] + 1)
      best = Math.min(best, cur[j])
    }
    if (best > max) return max + 1
    before = prev
    prev = cur
  }
  return prev[b.length]
}

/** Distance from what's typed so far to the closest-length start of a word. */
function prefixDistance(q: string, word: string, max: number) {
  let best = max + 1
  for (let len = Math.max(1, q.length - max); len <= q.length + max; len++) best = Math.min(best, distance(q, word.slice(0, len), max))
  return best
}

/** How many typos still count as "probably meant": 1 for short words, 2 for longer ones. */
const tolerance = (len: number) => (len <= 3 ? 0 : len <= 6 ? 1 : 2)

/**
 * The existing word the user probably meant, if `typed` isn't already one: the same word in other
 * case or punctuation ("serial no." → "Serial No"), or a close misspelling ("Warrenty" → "Warranty").
 */
export function closeMatch(typed: string, vocab: VocabEntry[]): VocabEntry | undefined {
  const t = typed.trim()
  const n = normalize(t)
  if (!n) return undefined
  if (vocab.some((v) => v.value === t)) return undefined
  const same = vocab.find((v) => normalize(v.value) === n)
  if (same) return same
  const tol = tolerance(n.length)
  let best: { v: VocabEntry; d: number } | undefined
  for (const v of vocab) {
    const d = distance(n, normalize(v.value), tol)
    if (d <= tol && (!best || d < best.d || (d === best.d && v.count > best.v.count))) best = { v, d }
  }
  return best?.v
}

/**
 * Suggestions for what's typed so far: words starting with it, then containing it, then close
 * misspellings, each group most used first. With nothing typed, the most used words.
 */
export function rankSuggestions(query: string, vocab: VocabEntry[], exclude: string[] = [], limit = 8): VocabEntry[] {
  const skip = new Set(exclude.map(normalize))
  const pool = vocab.filter((v) => !skip.has(normalize(v.value)))
  const q = normalize(query)
  if (!q) return pool.slice(0, limit)
  const prefix: VocabEntry[] = []
  const contains: VocabEntry[] = []
  const near: VocabEntry[] = []
  const tol = tolerance(q.length)
  for (const v of pool) {
    const n = normalize(v.value)
    if (n.startsWith(q)) prefix.push(v)
    else if (n.includes(q)) contains.push(v)
    else if (tol && prefixDistance(q, n, tol) <= tol) near.push(v)
  }
  return [...prefix, ...contains, ...near].slice(0, limit)
}
