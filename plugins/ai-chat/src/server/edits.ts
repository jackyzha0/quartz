import { parse as parseYaml } from "yaml"

/** one change the model proposes: replace a unique piece of text, or insert after a unique anchor */
export type Edit = { find: string; replace: string } | { insertAfter: string; text: string }

export const MAX_EDITS = 50
export const MAX_EDIT_CHARS = 100_000

export type EditsResult =
  { ok: true; content: string; frontmatterChanged: boolean } | { ok: false; error: string }

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** Checks the (untrusted) tool input of `propose_edits`. */
export function parseProposal(
  input: unknown,
): { ok: true; summary: string; edits: Edit[] } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return fail("The tool input must be an object")
  const o = input as Record<string, unknown>
  const summary = typeof o.summary === "string" ? o.summary.trim() : ""
  if (!Array.isArray(o.edits) || o.edits.length === 0)
    return fail("`edits` must be a non-empty array")
  if (o.edits.length > MAX_EDITS) return fail(`At most ${MAX_EDITS} edits per proposal`)
  const edits: Edit[] = []
  let size = 0
  for (const [i, raw] of o.edits.entries()) {
    const e = (raw ?? {}) as Record<string, unknown>
    const label = `Edit ${i + 1}`
    if (typeof e.find === "string" && typeof e.replace === "string") {
      if (e.find === "") return fail(`${label}: \`find\` must not be empty`)
      size += e.find.length + e.replace.length
      edits.push({ find: e.find, replace: e.replace })
    } else if (typeof e.insertAfter === "string" && typeof e.text === "string") {
      if (e.insertAfter === "") return fail(`${label}: \`insertAfter\` must not be empty`)
      size += e.insertAfter.length + e.text.length
      edits.push({ insertAfter: e.insertAfter, text: e.text })
    } else {
      return fail(`${label}: use {find, replace} or {insertAfter, text}`)
    }
  }
  if (size > MAX_EDIT_CHARS) return fail("The proposal is too large")
  return { ok: true, summary: summary || "Proposed change", edits }
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/

/** the YAML text of the frontmatter block (LF-normalised), or null */
export function frontmatterOf(lf: string): string | null {
  const m = FRONTMATTER.exec(lf)
  return m ? m[1] : null
}

/**
 * Applies the edits to the source. Every `find` / `insertAfter` must occur exactly once in the
 * *current* source and edits must not overlap, so the result never depends on their order. Works
 * on LF text and restores CRLF files afterwards.
 */
export function applyEdits(source: string, edits: Edit[]): EditsResult {
  const crlf = source.includes("\r\n") && !/(^|[^\r])\n/.test(source)
  const lf = (s: string) => s.replace(/\r\n/g, "\n")
  const text = lf(source)

  const spans: { start: number; end: number; insert: string; n: number }[] = []
  for (const [i, e] of edits.entries()) {
    const n = i + 1
    const needle = lf("find" in e ? e.find : e.insertAfter)
    const first = text.indexOf(needle)
    if (first < 0) {
      return fail(
        `Edit ${n}: the text to ${"find" in e ? "replace" : "insert after"} was not found. It must match the page exactly, character for character (whitespace, markdown syntax and all), and must not include line-number prefixes.`,
      )
    }
    if (text.indexOf(needle, first + 1) >= 0) {
      return fail(
        `Edit ${n}: the text occurs more than once. Include more surrounding text so it is unique.`,
      )
    }
    if ("find" in e)
      spans.push({ start: first, end: first + needle.length, insert: lf(e.replace), n })
    else
      spans.push({
        start: first + needle.length,
        end: first + needle.length,
        insert: lf(e.text),
        n,
      })
  }

  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end)
  for (let i = 1; i < sorted.length; i++) {
    if (
      sorted[i].start < sorted[i - 1].end ||
      (sorted[i].start === sorted[i - 1].start && sorted[i].end === sorted[i - 1].end)
    ) {
      return fail(`Edits ${sorted[i - 1].n} and ${sorted[i].n} overlap. Merge them into one edit.`)
    }
  }

  let out = ""
  let pos = 0
  for (const s of sorted) {
    out += text.slice(pos, s.start) + s.insert
    pos = s.end
  }
  out += text.slice(pos)

  if (out === text) return fail("The edits do not change the page")

  const before = frontmatterOf(text)
  const after = frontmatterOf(out)
  const frontmatterChanged = before !== after
  if (frontmatterChanged && after !== null) {
    try {
      parseYaml(after)
    } catch (e) {
      return fail(
        `The change would break the YAML frontmatter: ${(e as Error).message.split("\n")[0]}`,
      )
    }
  }
  if (frontmatterChanged && before !== null && after === null) {
    return fail("The change would remove the frontmatter block")
  }

  return { ok: true, content: crlf ? out.replace(/\n/g, "\r\n") : out, frontmatterChanged }
}
