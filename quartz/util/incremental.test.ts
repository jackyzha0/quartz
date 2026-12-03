import test from "node:test"
import assert from "node:assert"
import {
  addressesKey,
  clearChangeRecord,
  ChangeRecord,
  filesAfterChanges,
  markAllMarkdownChanged,
} from "./incremental"
import type { FilePath } from "./path"

test("clearChangeRecord clears the existing record", () => {
  const changes = {
    ["first.md" as FilePath]: "change",
    ["asset.png" as FilePath]: "delete",
  } satisfies ChangeRecord
  const originalRecord = changes

  clearChangeRecord(changes)

  assert.strictEqual(changes, originalRecord)
  assert.deepStrictEqual(changes, {})
})

test("filesAfterChanges applies adds and deletes to the previous files (#2740)", () => {
  const changes = {
    ["new.md" as FilePath]: "add",
    ["old.md" as FilePath]: "delete",
    ["kept.md" as FilePath]: "change",
  } satisfies ChangeRecord
  assert.deepStrictEqual(filesAfterChanges(["kept.md", "old.md", "image.png"], changes), [
    "kept.md",
    "image.png",
    "new.md",
  ])
})

test("addressesKey changes with a permalink or an alias, not with their order", () => {
  const before = addressesKey({ "a.md": "x", "b.md": "y" }, { old: "a" })
  assert.strictEqual(addressesKey({ "b.md": "y", "a.md": "x" }, { old: "a" }), before)
  assert.notStrictEqual(addressesKey({ "a.md": "x2", "b.md": "y" }, { old: "a" }), before)
  assert.notStrictEqual(addressesKey({ "a.md": "x", "b.md": "y" }, {}), before)
  assert.strictEqual(addressesKey(undefined, undefined), addressesKey({}, {}))
})

test("markAllMarkdownChanged keeps recorded changes and adds every other note", () => {
  const changes: ChangeRecord = { ["a.md" as FilePath]: "add" }
  markAllMarkdownChanged(["a.md", "b.md", "image.png"], changes)
  assert.deepStrictEqual(changes, { "a.md": "add", "b.md": "change" })
})
