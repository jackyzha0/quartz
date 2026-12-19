import type { SourceRange, WireAnnotation } from "./types"

/**
 * Maps a passage the browser saw (rendered text) back to a line range of the markdown source.
 * Order: exact unique match → match with markdown syntax normalised away (disambiguated with
 * prefix/suffix) → fuzzy match of the quote's start and end inside the heading's section.
 * Returns null when nothing is found with confidence: the caller then sends the passage unlocated
 * instead of guessing.
 */
export function locate(
  source: string,
  a: Pick<WireAnnotation, "quote" | "prefix" | "suffix" | "headingId">,
): SourceRange | null {
  const quote = a.quote.trim()
  if (!quote) return null

  // (a) exact, unique
  const exact = allIndexes(source, quote)
  if (exact.length === 1) return range(source, exact[0], exact[0] + quote.length, "exact")

  // (b) normalised
  const norm = normalise(source)
  const q = collapse(quote)
  const hits = allIndexes(norm.text, q)
  if (hits.length > 0) {
    const pick = hits.length === 1 ? hits[0] : disambiguate(norm.text, hits, q, a)
    if (pick !== null) {
      const start = norm.map[pick]
      const end = norm.map[pick + q.length - 1] + 1
      return range(source, start, end, exact.length === 0 ? "normalised" : "exact")
    }
  }

  // (c) fuzzy: first and last words of the quote, inside the section of the heading
  const section = sectionBounds(source, a.headingId)
  const head = q.slice(0, 40)
  const tail = q.slice(-24)
  if (head.length < 12) return null
  const from = norm.fromSource(section.start)
  const to = norm.fromSource(section.end)
  const hs = allIndexes(norm.text, head).filter((i) => i >= from && i < to)
  if (hs.length !== 1) return null
  const te = norm.text.indexOf(tail, hs[0])
  if (te < 0 || te + tail.length > to) return null
  const start = norm.map[hs[0]]
  const end = norm.map[te + tail.length - 1] + 1
  return range(source, start, end, "fuzzy")
}

function allIndexes(hay: string, needle: string): number[] {
  const out: number[] = []
  if (!needle) return out
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) out.push(i)
  return out
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim()

function range(
  source: string,
  start: number,
  end: number,
  confidence: SourceRange["confidence"],
): SourceRange {
  const line = (offset: number) => {
    let n = 1
    for (let i = 0; i < offset && i < source.length; i++) if (source.charCodeAt(i) === 10) n++
    return n
  }
  return { startLine: line(start), endLine: line(Math.max(start, end - 1)), confidence }
}

function disambiguate(
  text: string,
  hits: number[],
  q: string,
  a: Pick<WireAnnotation, "prefix" | "suffix">,
): number | null {
  const prefix = collapse(a.prefix).slice(-30)
  const suffix = collapse(a.suffix).slice(0, 30)
  if (!prefix && !suffix) return null
  const score = (i: number) => {
    let s = 0
    const before = text.slice(Math.max(0, i - prefix.length - 4), i)
    const after = text.slice(i + q.length, i + q.length + suffix.length + 4)
    if (prefix && collapse(before).endsWith(prefix.slice(-Math.min(prefix.length, 12)))) s += 1
    if (suffix && collapse(after).startsWith(suffix.slice(0, Math.min(suffix.length, 12)))) s += 1
    return s
  }
  const scored = hits.map((i) => ({ i, s: score(i) })).sort((x, y) => y.s - x.s)
  if (scored[0].s === 0) return null
  if (scored.length > 1 && scored[1].s === scored[0].s) return null
  return scored[0].i
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
}

export type Normalised = {
  text: string
  /** map[i] = offset in the source of normalised char i */
  map: number[]
  /** first normalised index at or after a source offset */
  fromSource(offset: number): number
}

/**
 * Removes what markdown hides when rendered (emphasis, code ticks, link targets, wikilink
 * targets, heading/list/quote markers, entities) and collapses whitespace, keeping a map back to
 * source offsets.
 */
export function normalise(src: string): Normalised {
  const chars: string[] = []
  const map: number[] = []
  const push = (c: string, at: number) => {
    if (/\s/.test(c)) {
      if (chars.length === 0 || chars[chars.length - 1] === " ") return
      chars.push(" ")
    } else chars.push(c)
    map.push(at)
  }

  const skipClose = new Set<number>()
  let i = 0
  let lineStart = true
  while (i < src.length) {
    const c = src[i]
    if (lineStart) {
      const m = /^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)+/.exec(
        src.slice(i, i + 80),
      )
      if (m && m[0].length > 0) {
        i += m[0].length
        continue
      }
    }
    lineStart = false
    if (c === "\n") {
      lineStart = true
      push(" ", i)
      i++
      continue
    }
    if (c === "]" && src[i + 1] === "]" && skipClose.has(i)) {
      i += 2
      continue
    }
    if (c === "[" && src[i + 1] === "[") {
      const close = src.indexOf("]]", i + 2)
      if (close > 0 && !src.slice(i, close).includes("\n")) {
        const bar = src.lastIndexOf("|", close)
        // only the shown text stays (the alias, or the target when there is none)
        i = bar > i ? bar + 1 : i + 2
        skipClose.add(close)
        continue
      }
    }
    if (c === "]" && src[i + 1] === "(") {
      const close = src.indexOf(")", i + 2)
      if (close > 0 && !src.slice(i, close).includes("\n")) {
        i = close + 1
        continue
      }
    }
    if (c === "&") {
      const m = /^&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/.exec(src.slice(i, i + 12))
      if (m) {
        let dec: string | undefined
        if (m[1][0] === "#") {
          const code =
            m[1][1] === "x" || m[1][1] === "X"
              ? parseInt(m[1].slice(2), 16)
              : parseInt(m[1].slice(1), 10)
          if (Number.isFinite(code) && code > 0 && code < 0x110000) dec = String.fromCodePoint(code)
        } else dec = ENTITIES[m[1]]
        if (dec !== undefined) {
          push(dec, i)
          i += m[0].length
          continue
        }
      }
    }
    if (c === "\\" && i + 1 < src.length && /[\\`*_{}\[\]()#+\-.!|~>]/.test(src[i + 1])) {
      push(src[i + 1], i + 1)
      i += 2
      continue
    }
    if (
      c === "*" ||
      c === "_" ||
      c === "`" ||
      c === "~" ||
      c === "[" ||
      (c === "!" && src[i + 1] === "[")
    ) {
      // emphasis / code ticks / strike / link and image openers are invisible when rendered
      i++
      continue
    }
    if (c === "=" && src[i + 1] === "=") {
      i += 2
      continue
    }
    push(c, i)
    i++
  }
  const text = chars.join("")
  return {
    text,
    map,
    fromSource(offset) {
      let lo = 0
      let hi = map.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (map[mid] < offset) lo = mid + 1
        else hi = mid
      }
      return lo
    },
  }
}

/** the same slugs Quartz gives headings (github-slugger rules, simplified) */
export function headingSlugs(source: string): { slug: string; offset: number; level: number }[] {
  const out: { slug: string; offset: number; level: number }[] = []
  const seen = new Map<string, number>()
  let fence: string | null = null
  let offset = 0
  for (const line of source.split("\n")) {
    const f = /^\s*(```+|~~~+)/.exec(line)
    if (f) fence = fence ? (f[1][0] === fence[0] ? null : fence) : f[1]
    else if (!fence) {
      const m = /^(#{1,6})[ \t]+(.+?)[ \t#]*\r?$/.exec(line)
      if (m) {
        const base = slugify(m[2])
        const n = seen.get(base) ?? 0
        seen.set(base, n + 1)
        out.push({ slug: n === 0 ? base : `${base}-${n}`, offset, level: m[1].length })
      }
    }
    offset += line.length + 1
  }
  return out
}

function slugify(heading: string): string {
  return heading
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/ /g, "-")
}

function sectionBounds(source: string, headingId?: string): { start: number; end: number } {
  const all = headingSlugs(source)
  const idx = headingId ? all.findIndex((h) => h.slug === headingId) : -1
  if (idx < 0) return { start: 0, end: source.length }
  const next = all.slice(idx + 1).find((h) => h.level <= all[idx].level)
  return { start: all[idx].offset, end: next ? next.offset : source.length }
}
