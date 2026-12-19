import { test } from "node:test"
import assert from "node:assert/strict"
import { applyEdits, parseProposal } from "./edits"
import { unifiedDiff } from "./diff"

const ok = (r: ReturnType<typeof applyEdits>) => {
  assert.ok(r.ok, r.ok ? "" : r.error)
  return r as Extract<typeof r, { ok: true }>
}
const err = (r: ReturnType<typeof applyEdits>) => {
  assert.equal(r.ok, false)
  return (r as Extract<typeof r, { ok: false }>).error
}

const doc = "---\ntitle: T\n---\n# Head\n\nOne fish.\n\nTwo fish.\n"

test("replace and insertAfter", () => {
  const r = ok(
    applyEdits(doc, [
      { find: "One fish.", replace: "One red fish." },
      { insertAfter: "Two fish.", text: "\n\nThree fish." },
    ]),
  )
  assert.equal(
    r.content,
    "---\ntitle: T\n---\n# Head\n\nOne red fish.\n\nTwo fish.\n\nThree fish.\n",
  )
  assert.equal(r.frontmatterChanged, false)
})

test("edits are located in the original, in any order", () => {
  const r = ok(
    applyEdits(doc, [
      { find: "Two fish.", replace: "B" },
      { find: "One fish.", replace: "A" },
    ]),
  )
  assert.match(r.content, /A\n\nB\n$/)
})

test("not found, ambiguous, overlapping, no-op", () => {
  assert.match(err(applyEdits(doc, [{ find: "Nope", replace: "x" }])), /Edit 1: .*not found/)
  assert.match(err(applyEdits(doc, [{ find: "fish", replace: "x" }])), /more than once/)
  assert.match(
    err(
      applyEdits(doc, [
        { find: "One fish.", replace: "x" },
        { find: "fish.\n\nTwo", replace: "y" },
      ]),
    ),
    /overlap/,
  )
  assert.match(err(applyEdits(doc, [{ find: "One fish.", replace: "One fish." }])), /do not change/)
})

test("a failed edit changes nothing (all or nothing)", () => {
  const r = applyEdits(doc, [
    { find: "One fish.", replace: "x" },
    { find: "missing", replace: "y" },
  ])
  assert.equal(r.ok, false)
})

test("CRLF files keep CRLF and match LF finds", () => {
  const crlf = doc.replace(/\n/g, "\r\n")
  const r = ok(applyEdits(crlf, [{ find: "One fish.\n\nTwo fish.", replace: "Only fish." }]))
  assert.equal(r.content, "---\r\ntitle: T\r\n---\r\n# Head\r\n\r\nOnly fish.\r\n")
  assert.doesNotMatch(r.content.replace(/\r\n/g, ""), /\n/)
})

test("frontmatter: flagged when changed, rejected when it breaks YAML", () => {
  const r = ok(applyEdits(doc, [{ find: "title: T", replace: "title: New\ntags: [a]" }]))
  assert.equal(r.frontmatterChanged, true)
  assert.match(err(applyEdits(doc, [{ find: "title: T", replace: "title: [oops" }])), /YAML/)
  assert.match(
    err(applyEdits(doc, [{ find: "---\ntitle: T\n---\n", replace: "" }])),
    /remove the frontmatter/,
  )
})

test("parseProposal validates the tool input", () => {
  assert.equal(parseProposal(null).ok, false)
  assert.equal(parseProposal({ summary: "s", edits: [] }).ok, false)
  assert.equal(parseProposal({ summary: "s", edits: [{ find: "", replace: "x" }] }).ok, false)
  assert.equal(parseProposal({ summary: "s", edits: [{ replace: "x" }] }).ok, false)
  const p = parseProposal({
    summary: " s ",
    edits: [
      { find: "a", replace: "b" },
      { insertAfter: "c", text: "d" },
    ],
  })
  assert.ok(p.ok)
  assert.equal(p.ok && p.summary, "s")
})

test("unifiedDiff shows hunks, ignores CRLF differences", () => {
  const d = unifiedDiff("a\nb\nc\n", "a\nB\nc\n")
  assert.equal(d, "@@ -1,3 +1,3 @@\n a\n-b\n+B\n c")
  assert.equal(unifiedDiff("a\r\nb\r\n", "a\nb\n"), "")
})

test("a file without a final newline: appending does not mark the old last line as changed", () => {
  const before = "# Test\n\nImproved paragraph."
  const after = `${before}\n\n## Lorem ipsum\n\nLorem ipsum dolor.`
  const d = unifiedDiff(before, after)
  assert.ok(
    !d.split("\n").some((l) => l === "-Improved paragraph." || l === "+Improved paragraph."),
    d,
  )
  assert.ok(d.split("\n").includes(" Improved paragraph."), d)
  assert.ok(d.split("\n").includes("+## Lorem ipsum"), d)
})

test("only the final newline changed: still shown, not an empty diff", () => {
  assert.notEqual(unifiedDiff("a\nb", "a\nb\n"), "")
  assert.equal(unifiedDiff("a\nb\n", "a\nb\n"), "")
})
