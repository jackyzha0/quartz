import { diffWordsWithSpace } from "diff"

export type Segment = { text: string; changed: boolean }
export type DiffLine = { kind: "add" | "del" | "ctx"; segments: Segment[] }
export type DiffHunk = { header: string; lines: DiffLine[] }

const MAX_WORD_DIFF_CHARS = 2000

/**
 * Parses the server's unified diff (hunks only) into a display model. Inside a block of deleted
 * lines followed by a block of added lines, line i of one is paired with line i of the other and
 * the words that differ are marked, so a small edit in a long line stands out.
 */
export function parseDiff(diff: string): DiffHunk[] {
  type Raw = { kind: DiffLine["kind"]; text: string }
  const parsed: { header: string; raw: Raw[] }[] = []
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) {
      parsed.push({ header: line, raw: [] })
      continue
    }
    const cur = parsed[parsed.length - 1]
    if (!cur || line.startsWith("\\")) continue // "\ No newline at end of file"
    if (line[0] === "+") cur.raw.push({ kind: "add", text: line.slice(1) })
    else if (line[0] === "-") cur.raw.push({ kind: "del", text: line.slice(1) })
    else if (line[0] === " ") cur.raw.push({ kind: "ctx", text: line.slice(1) })
  }

  return parsed.map(({ header, raw }) => {
    const lines: DiffLine[] = raw.map((l) => ({
      kind: l.kind,
      segments: [{ text: l.text, changed: false }],
    }))
    let i = 0
    while (i < raw.length) {
      if (raw[i].kind !== "del") {
        i++
        continue
      }
      let d = i
      while (d < raw.length && raw[d].kind === "del") d++
      let a = d
      while (a < raw.length && raw[a].kind === "add") a++
      for (let k = 0; k < Math.min(d - i, a - d); k++) {
        const oldText = raw[i + k].text
        const newText = raw[d + k].text
        if (oldText.length > MAX_WORD_DIFF_CHARS || newText.length > MAX_WORD_DIFF_CHARS) continue
        const parts = diffWordsWithSpace(oldText, newText)
        // a line that is entirely different reads better as a plain removed/added line
        const same = parts
          .filter((p) => !p.added && !p.removed)
          .reduce((n, p) => n + p.value.length, 0)
        if (same === 0) continue
        lines[i + k].segments = parts
          .filter((p) => !p.added)
          .map((p) => ({ text: p.value, changed: !!p.removed }))
        lines[d + k].segments = parts
          .filter((p) => !p.removed)
          .map((p) => ({ text: p.value, changed: !!p.added }))
      }
      i = a
    }
    return { header, lines }
  })
}
