import { describe, test } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { glob, sortPaths } from "./glob"

describe("glob", () => {
  test("returns the files in the same order on every call", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quartz-glob-"))
    try {
      for (const folder of ["c", "a", "b", "a/z", "a/y"]) {
        fs.mkdirSync(path.join(dir, folder), { recursive: true })
        for (const name of ["note.md", "Other.md", "x.base"]) {
          fs.writeFileSync(path.join(dir, folder, name), "")
        }
      }
      const first = await glob("**/*.*", dir, [])
      assert.deepStrictEqual(first, sortPaths([...first]))
      for (let i = 0; i < 5; i++) assert.deepStrictEqual(await glob("**/*.*", dir, []), first)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("sortPaths", () => {
  test("orders by code unit, whatever the locale", () => {
    assert.deepStrictEqual(sortPaths(["b.md", "a/b.md", "B.md", "é.md", "a.md"]), [
      "B.md",
      "a.md",
      "a/b.md",
      "b.md",
      "é.md",
    ])
  })
})
