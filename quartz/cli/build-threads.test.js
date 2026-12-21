import test, { describe } from "node:test"
import assert from "node:assert"
import fs from "fs"
import os from "os"
import path from "path"
import {
  buildThreadCount,
  countMarkdownFiles,
  parseThreadCount,
  renderThreadCount,
  takePrestartedPool,
} from "./build-threads.js"

describe("parseThreadCount", () => {
  test("without --concurrency: a thread per 10 files, at most 8, none for a small site", () => {
    assert.strictEqual(parseThreadCount(16, undefined, 16), 1)
    assert.strictEqual(parseThreadCount(24, undefined, 16), 1)
    assert.strictEqual(parseThreadCount(32, undefined, 16), 3)
    assert.strictEqual(parseThreadCount(64, undefined, 16), 6)
    assert.strictEqual(parseThreadCount(123, undefined, 16), 8)
    assert.strictEqual(parseThreadCount(5000, undefined, 16), 8)
    assert.strictEqual(parseThreadCount(5000, undefined, 2), 2)
  })

  test("never more threads than CPU cores or files", () => {
    assert.strictEqual(parseThreadCount(123, 32, 16), 16)
    assert.strictEqual(parseThreadCount(3, 8, 16), 3)
    assert.strictEqual(parseThreadCount(0, 8, 16), 1)
  })
})

describe("renderThreadCount", () => {
  test("a thread per 150 pages, by default at most 8, and none for one", () => {
    assert.strictEqual(renderThreadCount(1220, undefined, 16), 8)
    assert.strictEqual(renderThreadCount(450, undefined, 16), 3)
    assert.strictEqual(renderThreadCount(299, undefined, 16), 0)
    assert.strictEqual(renderThreadCount(3166, 1, 16), 0)
    assert.strictEqual(renderThreadCount(3166, 16, 16), 16)
  })
})

describe("buildThreadCount", () => {
  test("the threads parsing and rendering share, none when both use the main thread", () => {
    assert.strictEqual(buildThreadCount(20, undefined, 16), 0)
    assert.strictEqual(buildThreadCount(122, undefined, 16), 8)
    assert.strictEqual(buildThreadCount(122, 1, 16), 0)
    assert.strictEqual(buildThreadCount(3000, 4, 16), 4)
    assert.strictEqual(buildThreadCount(3000, undefined, 4), 4)
  })
})

describe("countMarkdownFiles", () => {
  test("counts .md files in subfolders, not in dot-folders or node_modules", async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "quartz-count-"))
    try {
      const write = async (rel) => {
        await fs.promises.mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
        await fs.promises.writeFile(path.join(dir, rel), "")
      }
      for (const rel of [
        "a.md",
        "folder/b.md",
        "folder/deeper/c.md",
        "folder/image.png",
        ".obsidian/d.md",
        "node_modules/x/e.md",
      ])
        await write(rel)
      assert.strictEqual(await countMarkdownFiles(dir), 3)
      assert.strictEqual(await countMarkdownFiles(path.join(dir, "missing")), 0)
    } finally {
      await fs.promises.rm(dir, { recursive: true })
    }
  })
})

describe("takePrestartedPool", () => {
  test("hands the started pool over once", () => {
    const started = { pool: {}, threads: 4 }
    globalThis[Symbol.for("quartz.prestartedWorkerPool")] = started
    assert.strictEqual(takePrestartedPool(), started)
    assert.strictEqual(takePrestartedPool(), undefined)
  })
})
