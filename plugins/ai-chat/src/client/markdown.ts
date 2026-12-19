/**
 * A small, safe markdown subset for the assistant's answers. It parses to plain data; the dialog
 * builds DOM nodes from that with textContent only, so nothing the model writes can become markup
 * (raw HTML stays literal text, links are limited to http(s) and mailto).
 */
export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "br" }

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | { t: "ul" | "ol"; items: Inline[][] }
  | { t: "quote"; c: Inline[] }
  | { t: "pre"; lang: string; v: string }

export function safeHref(href: string): string | null {
  return /^(https?:\/\/|mailto:)[^\s<>"']+$/i.test(href) ? href : null
}

const isWord = (c: string | undefined) => !!c && /[A-Za-z0-9]/.test(c)

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let buf = ""
  const flush = () => {
    if (buf) out.push({ t: "text", v: buf })
    buf = ""
  }
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === "`") {
      const j = s.indexOf("`", i + 1)
      if (j > i + 1) {
        flush()
        out.push({ t: "code", v: s.slice(i + 1, j) })
        i = j + 1
        continue
      }
    } else if (c === "*" && s[i + 1] === "*") {
      let j = s.indexOf("**", i + 2)
      // in a run of stars (`***`) the last two close the bold, the rest belong to the inside
      while (j > 0 && s[j + 2] === "*") j++
      if (j > i + 2) {
        flush()
        out.push({ t: "strong", c: parseInline(s.slice(i + 2, j)) })
        i = j + 2
        continue
      }
    } else if (c === "*" || c === "_") {
      // `_` only starts emphasis at a word boundary, so snake_case stays as it is
      if (c === "*" || !isWord(s[i - 1])) {
        let j = i + 1
        while (j < s.length) {
          j = s.indexOf(c, j)
          if (j < 0 || (s[j + 1] !== c && (c === "*" || !isWord(s[j + 1])))) break
          j += s[j + 1] === c ? 2 : 1
        }
        if (j > i + 1 && s[i + 1] !== " " && s[j - 1] !== " ") {
          flush()
          out.push({ t: "em", c: parseInline(s.slice(i + 1, j)) })
          i = j + 1
          continue
        }
      }
    } else if (c === "[") {
      if (s[i + 1] === "[") {
        // [[wikilink|alias]]: show what the page would show
        const close = s.indexOf("]]", i + 2)
        if (close > i + 2 && !s.slice(i, close).includes("\n")) {
          const inner = s.slice(i + 2, close)
          buf += inner.slice(inner.lastIndexOf("|") + 1)
          i = close + 2
          continue
        }
      }
      // the target may contain one level of parentheses: (https://x.y/a_(b))
      const m = /^\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/.exec(s.slice(i))
      if (m) {
        const href = safeHref(m[2])
        flush()
        if (href) out.push({ t: "link", href, c: parseInline(m[1]) })
        else out.push({ t: "text", v: m[1] }) // javascript:, data:, relative … stay plain text
        i += m[0].length
        continue
      }
    }
    buf += c
    i++
  }
  flush()
  return out
}

/** lines inside one paragraph/quote: a newline is a line break */
function inlineLines(lines: string[]): Inline[] {
  const out: Inline[] = []
  lines.forEach((l, k) => {
    if (k > 0) out.push({ t: "br" })
    out.push(...parseInline(l.trim()))
  })
  return out
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n")
  const blocks: Block[] = []
  let i = 0
  const startsBlock = (l: string) =>
    /^\s*```/.test(l) || /^#{1,6}\s/.test(l) || /^\s*([-*+]|\d+[.)])\s+/.test(l) || /^\s*>/.test(l)

  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === "") {
      i++
      continue
    }
    const fence = /^\s*```\s*([\w+-]*)/.exec(line)
    if (fence) {
      const code: string[] = []
      i++
      // an unclosed fence (the answer is still streaming) runs to the end
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++])
      i++
      blocks.push({ t: "pre", lang: fence[1], v: code.join("\n") })
      continue
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (h) {
      blocks.push({ t: "h", level: h[1].length, c: parseInline(h[2]) })
      i++
      continue
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/.exec(line)
    if (li) {
      const ordered = /\d/.test(li[1])
      const items: Inline[][] = []
      while (i < lines.length) {
        const m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i])
        if (!m || /\d/.test(m[1]) !== ordered) break
        const parts = [m[2]]
        i++
        // continuation lines of the item (indented, not a new item or block)
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i]) &&
          !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])
        ) {
          parts.push(lines[i++])
        }
        items.push(inlineLines(parts))
      }
      blocks.push({ t: ordered ? "ol" : "ul", items })
      continue
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""))
      blocks.push({ t: "quote", c: inlineLines(q) })
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      (para.length === 0 || !startsBlock(lines[i]))
    ) {
      para.push(lines[i++])
    }
    blocks.push({ t: "p", c: inlineLines(para) })
  }
  return blocks
}
