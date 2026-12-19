import { test } from "node:test"
import assert from "node:assert/strict"
import { headingSlugs, locate, normalise } from "./anchor"

const ann = (quote: string, extra: object = {}) => ({ quote, prefix: "", suffix: "", ...extra })

test("exact unique match gives the line range", () => {
  const src = "# T\n\nfirst line\nsecond line\nthird\n"
  assert.deepEqual(locate(src, ann("second line")), {
    startLine: 4,
    endLine: 4,
    confidence: "exact",
  })
  assert.deepEqual(locate(src, ann("first line\nsecond line")), {
    startLine: 3,
    endLine: 4,
    confidence: "exact",
  })
})

test("markdown syntax is normalised away", () => {
  const src = "Intro\n\nSee [[Other page|the **other** page]] and `code` &amp; more.\n"
  const r = locate(src, ann("the other page and code & more."))
  assert.equal(r?.confidence, "normalised")
  assert.equal(r?.startLine, 3)
})

test("links, emphasis and CRLF", () => {
  const src = "a\r\nSee [the docs](https://x.y/z) for *details*.\r\nend"
  const r = locate(src, ann("See the docs for details."))
  assert.deepEqual(r && [r.startLine, r.endLine], [2, 2])
})

test("repeated quotes are disambiguated by prefix/suffix", () => {
  const src = "alpha beta\n\ngamma beta\n\ndelta beta epsilon\n"
  assert.equal(locate(src, ann("beta"))?.startLine, undefined)
  assert.equal(locate(src, ann("beta", { prefix: "gamma ", suffix: "" }))?.startLine, 3)
  assert.equal(locate(src, ann("beta", { prefix: "delta ", suffix: " epsilon" }))?.startLine, 5)
})

test("unlocatable passages return null instead of guessing", () => {
  assert.equal(locate("hello world", ann("table of contents")), null)
  assert.equal(locate("hello", ann("   ")), null)
})

test("fuzzy match inside the heading's section", () => {
  const src =
    "# A\n\nstuff\n\n## Part\n\nThe quick brown fox jumps over the lazy dog and keeps running far away.\n"
  const r = locate(
    src,
    ann("The quick brown fox jumps over the lazy dog, then keeps running far away.", {
      headingId: "part",
    }),
  )
  assert.equal(r?.confidence, "fuzzy")
  assert.equal(r?.startLine, 7)
})

test("normalise maps back to source offsets", () => {
  const src = "x **bold** y"
  const n = normalise(src)
  assert.equal(n.text, "x bold y")
  assert.equal(src[n.map[2]], "b")
})

test("headingSlugs ignores code fences and numbers duplicates", () => {
  const src = "# One\n```\n# not\n```\n## Two\n## Two\n"
  assert.deepEqual(
    headingSlugs(src).map((h) => h.slug),
    ["one", "two", "two-1"],
  )
})
