import { test } from "node:test"
import assert from "node:assert/strict"
import { parseDiff } from "./diffview"

const text = (segs: { text: string }[]) => segs.map((s) => s.text).join("")
const changed = (segs: { text: string; changed: boolean }[]) =>
  segs.filter((s) => s.changed).map((s) => s.text.trim())

test("parses hunks and line kinds", () => {
  const h = parseDiff("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -9,1 +9,1 @@\n-x\n+y")
  assert.equal(h.length, 2)
  assert.deepEqual(
    h[0].lines.map((l) => l.kind),
    ["ctx", "del", "add", "ctx"],
  )
  assert.equal(h[0].header, "@@ -1,3 +1,3 @@")
  assert.equal(h[1].lines.length, 2)
})

test("changed words are marked inside paired lines", () => {
  const [h] = parseDiff(
    "@@ -1,1 +1,1 @@\n-Quartz is a fast, batteries-included static site generator\n+Quartz is a fast static site generator",
  )
  const [del, add] = h.lines
  assert.equal(text(del.segments), "Quartz is a fast, batteries-included static site generator")
  assert.equal(text(add.segments), "Quartz is a fast static site generator")
  assert.ok(changed(del.segments).join(" ").includes("batteries"))
  assert.deepEqual(changed(add.segments), [])
})

test("completely different lines stay plain, unequal blocks pair line by line", () => {
  const [h] = parseDiff("@@ -1,2 +1,1 @@\n-abc\n-def ghi\n+xyz")
  assert.ok(h.lines.every((l) => l.segments.every((s) => !s.changed)))
  const [h2] = parseDiff("@@ -1,2 +1,1 @@\n-one two\n-three\n+one 2")
  assert.ok(h2.lines[0].segments.some((s) => s.changed))
  assert.equal(h2.lines[1].segments.length, 1)
})

test("ignores the no-newline marker and an empty diff", () => {
  assert.deepEqual(parseDiff(""), [])
  const [h] = parseDiff("@@ -1,1 +1,1 @@\n-a\n\\ No newline at end of file\n+b")
  assert.equal(h.lines.length, 2)
})
