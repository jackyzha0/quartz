import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { checkIndex, checkOutput, checkSource } from "../scripts/prepublish-guard.mjs"
import { checkLinks, externalLinks, publicAddress } from "../scripts/check-external-links.mjs"

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "garden-guard-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  put("content/index.md", "---\npublish: true\n---\nPublic")
  put("public/index.html", "<article>Home</article>")
  put("public/static/contentIndex.json", JSON.stringify({ index: { filePath: "index.md" } }))
  return { root, put, source: join(root, "content"), output: join(root, "public") }
}

test("CLI exits non-zero without dumping note bodies or paths", (t) => {
  const { root, put } = fixture(t)
  const cli = fileURLToPath(new URL("../scripts/prepublish-guard.mjs", import.meta.url))
  const run = (mode) => spawnSync(process.execPath, [cli, mode], { cwd: root, encoding: "utf8" })
  for (const mode of ["source", "output"]) assert.equal(run(mode).status, 0)
  put("content/Private/hidden-name.md", "hidden-body")
  put(
    "public/static/contentIndex.json",
    JSON.stringify({ index: { links: ["Spaces/Private/hidden-name"] } }),
  )
  for (const mode of ["source", "output"]) {
    const result = run(mode)
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stderr + result.stdout, /hidden-/)
  }
})

test("reject restricted files and raw assets at any depth, independent of gitignore", (t) => {
  const { source, put } = fixture(t)
  for (const file of [
    "Private/x.png",
    "Spaces/pRiVaTe/note.md",
    "a/secrets重要/x.txt",
    "Daily.md",
    "Calendar/Daily notes/2023/entry.md",
    "Calendar/Daily-notes/y.md",
    "other/Daily/z.md",
    "Spaces/1-Project/拓扑灵犀/a.base",
    "x/AI-Agent公司3个月运维开发贡献计划.md",
    "Spaces/4-Archive/x.jpg",
    "Spaces/3-Resource/账号密码/a.base",
    "Atlas/new.CaNvAs",
    "Atlas/diagram#2.canvas",
    "note.excalidraw.md",
  ]) {
    put("content/" + file, "---\npublish: true\n---\nfile")
    assert.throws(() => checkSource(source), /restricted path/)
    rmSync(join(source, file.split("/")[0]), { recursive: true, force: true })
  }
})

test("frontmatter, private aliases, unpublished transclusions and encoded references fail closed", (t) => {
  const { source, put } = fixture(t)
  for (const text of [
    "---\npublish: false\n---",
    "\uFEFF---\r\npublish: 'False'\r\n---\r\nbody",
    "---\npublish: true\npublic: false\n---",
    "---\npublish: true\ndraft: true\n---",
    "---\npublish: [true]\n---",
    "---\npublish: true\naliases: [private]\n---",
    "---\npublish: [\n---",
    "no header",
    ...[
      "![[not-exported#Section]]",
      "![[Private\\x]]",
      "[bad](Spaces%252FPrivate%252Fdoc)",
      "[[secrets重要/hidden]]",
      "[[old.canvas|alias]]",
      "![[2023-01-06]]",
    ].map((s) => "---\npublish: true\n---\n" + s),
  ]) {
    put("content/index.md", text)
    assert.throws(() => checkSource(source), /Publication blocked/)
  }
  put("content/index.md", "---\npublish: true\n---\n![[post#Title]]")
  put("content/topic/post.md", "---\npublish: true\n---\nDaily Notes\nA public workflow article.")
  assert.equal(checkSource(source).notes, 2)
})

test("index validates keys, paths, links, nested metadata, HTML and normalized slugs", () => {
  for (const data of [
    {},
    [],
    { "calendar/daily-notes/entry": {} },
    { "Spaces/Private": {} },
    { a: { filePath: "Atlas/new.canvas" } },
    { a: { links: ["private%2Fdoc"] } },
    { a: { links: ["x/4-Archive/project"] } },
    { a: { richContent: "<a href='Calendar&#47;Daily%20notes/entry'>link</a>" } },
    { a: { content: "拓扑灵犀" } },
    { a: { tags: ["AI-Agent公司"] } },
    { a: { frontmatter: { publish: false } } },
    { a: { content: "publish: false" } },
  ])
    assert.throws(() => checkIndex(data), /Publication blocked/)
  assert.equal(checkIndex({ "cards/daily-note": { content: "Daily Notes\nWorkflow" } }), 1)
})

test("reject empty deploys and stale files outside the index", (t) => {
  const { output, put } = fixture(t)
  put("public/static/contentIndex.json", '{"tags/index":{}}')
  assert.throws(() => checkOutput(output), /homepage/)
  put("public/static/contentIndex.json", '{"index":{},"topic":{}}')
  assert.throws(() => checkOutput(output), /indexed page missing/)
  put("public/static/contentIndex.json", '{"index":{}}')
  put("public/orphan.html", '<a href="/Private/a">link</a>')
  assert.throws(() => checkOutput(output), /restricted reference/)
  put("public/orphan.html", "public")
  put("public/old.canvas", "{}")
  assert.throws(() => checkOutput(output), /unreviewed/)
})

test("deduplicate rendered links and fail on confirmed 404 or 410, tracking other failures separately", async (t) => {
  const { output, put } = fixture(t)
  put(
    "public/index.html",
    '<a href="/local">A</a><a href="https://example.org/a#one">B</a><a href="https://example.org/a#two">C</a><img src="//example.org/b"><a href="https://example.org/c">D</a>',
  )
  const urls = externalLinks(output)
  const result = await checkLinks(
    urls,
    async (url) => ({ "/a": 404, "/b": 410, "/c": 503 })[url.pathname],
  )
  assert.equal(result.total, 3)
  assert.equal(result.broken.length, 2)
  assert.equal(result.unverified, 1)
  assert.ok(result.broken.every((entry) => !JSON.stringify(entry).includes("example.org")))
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.2",
    "169.254.169.254",
    "::1",
  ])
    assert.equal(publicAddress(address), false)
})
