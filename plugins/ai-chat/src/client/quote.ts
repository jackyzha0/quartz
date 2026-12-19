/**
 * Text-quote selectors (W3C Web Annotation style) over a flat string.
 * Pure string logic so it can be tested without a DOM.
 */

export type Quote = { quote: string; prefix: string; suffix: string }
export type Span = { start: number; end: number }

const CONTEXT_CHARS = 40

export function makeQuote(text: string, start: number, end: number): Quote {
  return {
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT_CHARS), start),
    suffix: text.slice(end, end + CONTEXT_CHARS),
  }
}

function commonSuffixLen(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++
  return i
}

function commonPrefixLen(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

/**
 * Finds the span of `q.quote` in `text`. If the quote occurs several times the occurrence whose
 * surroundings best match prefix/suffix wins (first one on ties). Returns null if not found.
 */
export function findQuote(text: string, q: Quote): Span | null {
  if (!q.quote) return null
  const hits: number[] = []
  let from = 0
  for (;;) {
    const i = text.indexOf(q.quote, from)
    if (i === -1) break
    hits.push(i)
    from = i + 1
  }
  if (hits.length === 0) return null

  let best = hits[0]
  let bestScore = -1
  for (const i of hits) {
    const before = text.slice(Math.max(0, i - CONTEXT_CHARS), i)
    const after = text.slice(i + q.quote.length, i + q.quote.length + CONTEXT_CHARS)
    const score = commonSuffixLen(before, q.prefix) + commonPrefixLen(after, q.suffix)
    if (score > bestScore) {
      best = i
      bestScore = score
    }
  }
  return { start: best, end: best + q.quote.length }
}
