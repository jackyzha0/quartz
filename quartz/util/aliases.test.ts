import { describe, test } from "node:test"
import assert from "node:assert"
import { collectAliases } from "./aliases"
import { FullSlug } from "./path"

describe("collectAliases", () => {
  const files = [
    "index.md",
    "getting-started/upgrading.md",
    "guide.md",
    "notes/how-to.md",
    "moved.md",
    "img/how-to.png",
  ]
  const frontmatter: Record<string, string[]> = {
    "getting-started/upgrading.md": ["upgrading", "getting-started/upgrading"],
    "guide.md": ["how-to", "guide-old", "notes/how-to", "img/how-to.png"],
    "moved.md": ["guide-old", "previous"],
  }
  const aliases = collectAliases({
    files,
    aliasesOf: (file) => (frontmatter[file] ?? []) as FullSlug[],
    permalinks: { "moved.md": "elsewhere/moved" as FullSlug },
  })

  test("maps each alias to the page that has it, at its published address", () => {
    assert.deepStrictEqual(aliases, {
      upgrading: "getting-started/upgrading",
      "how-to": "guide",
      "guide-old": "guide",
      previous: "elsewhere/moved",
    })
  })

  test("a page's address is never an alias: its own path, another page's or a file's", () => {
    for (const slug of ["getting-started/upgrading", "notes/how-to", "img/how-to.png"]) {
      assert.ok(!Object.hasOwn(aliases, slug), slug)
    }
  })

  test("of two notes with an alias, the first keeps it", () => {
    assert.strictEqual(aliases["guide-old"], "guide")
  })
})
