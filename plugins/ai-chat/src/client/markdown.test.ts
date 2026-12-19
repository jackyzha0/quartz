import { test } from "node:test"
import assert from "node:assert/strict"
import { parseInline, parseMarkdown, safeHref } from "./markdown"

test("inline: code, bold, italic, links", () => {
  assert.deepEqual(parseInline("a `x*y*` **b** _i_ *j*"), [
    { t: "text", v: "a " },
    { t: "code", v: "x*y*" },
    { t: "text", v: " " },
    { t: "strong", c: [{ t: "text", v: "b" }] },
    { t: "text", v: " " },
    { t: "em", c: [{ t: "text", v: "i" }] },
    { t: "text", v: " " },
    { t: "em", c: [{ t: "text", v: "j" }] },
  ])
  assert.deepEqual(parseInline("see [docs](https://x.y/z)"), [
    { t: "text", v: "see " },
    { t: "link", href: "https://x.y/z", c: [{ t: "text", v: "docs" }] },
  ])
})

test("nested emphasis and unmatched markers stay text", () => {
  assert.deepEqual(parseInline("**bold *it***"), [
    {
      t: "strong",
      c: [
        { t: "text", v: "bold " },
        { t: "em", c: [{ t: "text", v: "it" }] },
      ],
    },
  ])
  assert.deepEqual(parseInline("2 * 3 and **open"), [{ t: "text", v: "2 * 3 and **open" }])
  assert.deepEqual(parseInline("snake_case_name"), [{ t: "text", v: "snake_case_name" }])
})

test("links are limited to http(s) and mailto; everything else is plain text", () => {
  assert.equal(safeHref("javascript:alert(1)"), null)
  assert.equal(safeHref("data:text/html,x"), null)
  assert.equal(safeHref("/relative"), null)
  assert.equal(safeHref("mailto:a@b.c"), "mailto:a@b.c")
  assert.deepEqual(parseInline("[x](javascript:alert(1))"), [{ t: "text", v: "x" }])
})

test("raw HTML is not interpreted: it stays literal text", () => {
  const html = "<img src=x onerror=alert(1)> <script>x</script>"
  assert.deepEqual(parseInline(html), [{ t: "text", v: html }])
  assert.deepEqual(parseMarkdown(html), [{ t: "p", c: [{ t: "text", v: html }] }])
})

test("wikilinks show their alias or target", () => {
  assert.deepEqual(parseInline("[[Page|shown]] and [[Other]]"), [
    { t: "text", v: "shown and Other" },
  ])
})

test("blocks: headings, lists, quotes, paragraphs with line breaks", () => {
  const b = parseMarkdown(
    "## Title\n\nfirst\nsecond\n\n- a\n- b\n  more\n\n1. one\n2. two\n\n> quoted\n> text",
  )
  assert.deepEqual(
    b.map((x) => x.t),
    ["h", "p", "ul", "ol", "quote"],
  )
  assert.equal((b[0] as any).level, 2)
  assert.deepEqual((b[1] as any).c, [
    { t: "text", v: "first" },
    { t: "br" },
    { t: "text", v: "second" },
  ])
  assert.equal((b[2] as any).items.length, 2)
  assert.deepEqual((b[2] as any).items[1], [
    { t: "text", v: "b" },
    { t: "br" },
    { t: "text", v: "more" },
  ])
  assert.equal((b[3] as any).items.length, 2)
})

test("fenced code keeps its text verbatim, also when unclosed (streaming)", () => {
  assert.deepEqual(parseMarkdown("before\n```ts\nconst a = *1*\n\nlet b\n```\nafter"), [
    { t: "p", c: [{ t: "text", v: "before" }] },
    { t: "pre", lang: "ts", v: "const a = *1*\n\nlet b" },
    { t: "p", c: [{ t: "text", v: "after" }] },
  ])
  assert.deepEqual(parseMarkdown("```\nopen code"), [{ t: "pre", lang: "", v: "open code" }])
})

test("a paragraph ends where a list or heading starts; empty input", () => {
  assert.deepEqual(
    parseMarkdown("text\n- item").map((x) => x.t),
    ["p", "ul"],
  )
  assert.deepEqual(parseMarkdown(""), [])
  assert.deepEqual(parseMarkdown("\n\n  \n"), [])
})
