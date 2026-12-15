import { describe, test } from "node:test"
import assert from "node:assert"
import { BuildCtx, copyFileData, trieFromAllFiles, workerCtx } from "./ctx"
import { FullSlug, FilePath } from "./path"

describe("workerCtx", () => {
  const ctx = {
    buildId: "b",
    argv: { directory: "content" },
    cfg: { configuration: {} },
    allSlugs: ["index", "elsewhere/moved"] as FullSlug[],
    allFiles: ["index.md", "Moved.md"] as FilePath[],
    permalinks: { "Moved.md": "elsewhere/moved" as FullSlug },
    aliases: { "old-name": "index" as FullSlug },
    incremental: false,
    virtualPages: [],
    trie: {},
  } as unknown as BuildCtx

  test("carries permalinks to worker threads (#2644)", () => {
    assert.deepStrictEqual(workerCtx(ctx).permalinks, { "Moved.md": "elsewhere/moved" })
  })

  test("carries aliases to worker threads", () => {
    assert.deepStrictEqual(workerCtx(ctx).aliases, { "old-name": "index" })
  })

  test("holds plain data only, and survives structured cloning", () => {
    const worker = workerCtx(ctx)
    assert.ok(!("cfg" in worker) && !("trie" in worker))
    assert.deepStrictEqual(structuredClone(worker), worker)
    assert.deepStrictEqual(worker.virtualPages, [])
  })
})

describe("copyFileData", () => {
  test("copies like a spread, but keeps accessors (a page's tree decoded on demand)", () => {
    let reads = 0
    const data = { slug: "a", frontmatter: { title: "A" } } as Record<string, unknown>
    Object.defineProperty(data, "htmlAst", {
      enumerable: true,
      configurable: true,
      get: () => {
        reads++
        return { type: "root", children: [] }
      },
    })
    const copy = copyFileData(data)
    assert.equal(reads, 0)
    assert.equal(copy.slug, "a")
    assert.deepEqual(copy.htmlAst, { type: "root", children: [] })
    assert.equal(reads, 1)
  })

  test("building the folder trie doesn't read a page's tree", () => {
    let reads = 0
    const file = {
      slug: "folder/a",
      relativePath: "folder/a.md",
      filePath: "content/folder/a.md",
      frontmatter: { title: "A" },
    } as Record<string, unknown>
    Object.defineProperty(file, "htmlAst", {
      enumerable: true,
      get: () => {
        reads++
        return undefined
      },
    })
    const trie = trieFromAllFiles([file as never])
    assert.equal(reads, 0)
    assert.equal(trie.findNode(["folder", "a"])?.data?.title, "A")
  })
})
