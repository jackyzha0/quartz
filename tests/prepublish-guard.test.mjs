import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  checkIndex,
  checkOutput,
  checkSource,
  loadCanvasAllowlist,
} from "../scripts/prepublish-guard.mjs"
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

test("allowlisted clean personal canvas passes source, index, output, and CLI checks", (t) => {
  const { root, source, output, put } = fixture(t)
  const allowlistPath = join(root, "canvas-allowlist.json")
  const canvasPath = "Atlas/Canvas/Personal Map.canvas"
  const canvasSlug = "atlas/canvas/personal-map.canvas"

  put("canvas-allowlist.json", JSON.stringify({ version: 1, canvases: [canvasPath] }, null, 2))
  put("content/Notes/public-topic.md", "---\npublish: true\n---\nPublic topic note")
  put(
    "content/" + canvasPath,
    JSON.stringify({
      nodes: [
        { id: "n1", type: "text", text: "# Personal Knowledge Map\nClean visual note" },
        { id: "n2", type: "group", label: "Core Ideas" },
        { id: "n3", type: "link", url: "https://example.org/guide" },
        { id: "n4", type: "file", file: "Notes/public-topic.md" },
      ],
      edges: [{ id: "e1", fromNode: "n1", toNode: "n4", label: "references" }],
    }),
  )
  put(
    `public/${canvasSlug}.html`,
    `<article class="canvas-page"><a href="./personal-map.canvas">Map</a></article>`,
  )
  put("public/atlas/canvas/index.html", `<a href="./personal-map.canvas">Personal Map</a>`)
  put(
    "public/sitemap.xml",
    `<urlset><url><loc>https://garden.oldwinter.top/${canvasSlug}</loc></url></urlset>`,
  )
  put(
    "public/static/contentIndex.json",
    JSON.stringify({
      index: { filePath: "index.md", links: [canvasSlug] },
      [canvasSlug]: { filePath: canvasPath, slug: canvasSlug, title: "Personal Map" },
    }),
  )

  const srcResult = checkSource(source, { allowlistPath, requireAllAllowlisted: true })
  assert.equal(srcResult.canvases, 1)
  assert.equal(srcResult.notes, 2)

  const outResult = checkOutput(output, { allowlistPath })
  assert.equal(outResult.canvasPages, 1)

  const cli = fileURLToPath(new URL("../scripts/prepublish-guard.mjs", import.meta.url))
  for (const mode of ["source", "output"]) {
    const res = spawnSync(process.execPath, [cli, mode], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GARDEN_CANVAS_ALLOWLIST: allowlistPath },
    })
    assert.equal(res.status, 0, res.stderr + res.stdout)
  }
})

test("non-allowlisted canvas fails closed with exit 1 in source, index, output, and CLI", (t) => {
  const { root, source, output, put } = fixture(t)
  const allowlistPath = join(root, "canvas-allowlist.json")
  put(
    "canvas-allowlist.json",
    JSON.stringify({ version: 1, canvases: ["Atlas/Canvas/Allowed.canvas"] }),
  )
  put(
    "content/Atlas/Canvas/Unlisted.canvas",
    JSON.stringify({ nodes: [{ id: "1", type: "text", text: "Hello" }], edges: [] }),
  )

  assert.throws(() => checkSource(source, { allowlistPath }), /restricted path or unreviewed file/)

  const cli = fileURLToPath(new URL("../scripts/prepublish-guard.mjs", import.meta.url))
  const res = spawnSync(process.execPath, [cli, "source"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GARDEN_CANVAS_ALLOWLIST: allowlistPath },
  })
  assert.equal(res.status, 1)

  assert.throws(
    () =>
      checkIndex(
        { "atlas/canvas/unlisted.canvas": { filePath: "Atlas/Canvas/Unlisted.canvas" } },
        { allowlistPath },
      ),
    /restricted path or unreviewed file/,
  )

  put("public/atlas/canvas/unlisted.canvas.html", "<article>Unlisted</article>")
  assert.throws(() => checkOutput(output, { allowlistPath }), /restricted path or unreviewed file/)
})

test("allowlisted canvas with forbidden path, company/secret keyword, or non-public file node fails (exit 1)", (t) => {
  const { root, source, put } = fixture(t)
  const allowlistPath = join(root, "canvas-allowlist.json")
  const canvasPath = "Atlas/Canvas/Vetted.canvas"
  put("canvas-allowlist.json", JSON.stringify({ version: 1, canvases: [canvasPath] }))

  const forbiddenPayloads = [
    { nodes: [{ id: "1", type: "text", text: "See Spaces/Private/notes.md" }] },
    { nodes: [{ id: "1", type: "text", text: "Backup in secrets重要" }] },
    { nodes: [{ id: "1", type: "text", text: "Calendar/Daily notes/2025-01-01.md" }] },
    { nodes: [{ id: "1", type: "text", text: "Spaces/1-Project/拓扑灵犀 architecture" }] },
    { nodes: [{ id: "1", type: "text", text: "Old Spaces/4-Archive/legacy" }] },
    { nodes: [{ id: "1", type: "text", text: "ingtube service map" }] },
    { nodes: [{ id: "1", type: "text", text: "账号密码 清单" }] },
    { nodes: [{ id: "1", type: "text", text: "密码管理.base" }] },
    { nodes: [{ id: "1", type: "text", text: "映兔内部系统" }] },
    { nodes: [{ id: "1", type: "text", text: "golumo backend" }] },
    { nodes: [{ id: "1", type: "group", label: "拓扑灵犀" }] },
    { nodes: [{ id: "1", type: "text", text: "lev8 cluster" }] },
    { nodes: [{ id: "1", type: "text", text: "minishop api" }] },
    { nodes: [{ id: "1", type: "text", text: "117集群拓扑" }] },
    { nodes: [{ id: "1", type: "text", text: "key=sk-proj-1234567890" }] },
    { nodes: [{ id: "1", type: "text", text: "token ghp_abcdef123456" }] },
    { nodes: [{ id: "1", type: "text", text: "AKIAIOSFODNN7EXAMPLE" }] },
    { nodes: [{ id: "1", type: "text", text: "quotio-local-dev-key" }] },
    { nodes: [{ id: "1", type: "link", url: "https://example.com/ingtube/docs" }] },
    { nodes: [{ id: "1", type: "link", url: "file:///etc/passwd" }] },
    {
      nodes: [{ id: "1", type: "text", text: "Clean" }],
      edges: [{ id: "e1", fromNode: "1", toNode: "1", label: "映兔" }],
    },
    { nodes: [{ id: "1", type: "file", file: "Notes/not-in-content.md" }] },
    { nodes: [{ id: "1", type: "file", file: "Atlas/Canvas/Unlisted.canvas" }] },
  ]

  for (const payload of forbiddenPayloads) {
    put("content/" + canvasPath, JSON.stringify(payload))
    assert.throws(() => checkSource(source, { allowlistPath }), /Publication blocked/)
  }

  // Malformed JSON in an allowlisted canvas must also fail.
  put("content/" + canvasPath, "{ not valid json")
  assert.throws(() => checkSource(source, { allowlistPath }), /Publication blocked/)

  // CLI exit code verification for a forbidden keyword inside an allowlisted canvas.
  put(
    "content/" + canvasPath,
    JSON.stringify({ nodes: [{ id: "1", type: "text", text: "sk-live-secret-value" }] }),
  )
  const cli = fileURLToPath(new URL("../scripts/prepublish-guard.mjs", import.meta.url))
  const res = spawnSync(process.execPath, [cli, "source"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GARDEN_CANVAS_ALLOWLIST: allowlistPath },
  })
  assert.equal(res.status, 1)
  assert.doesNotMatch(res.stderr + res.stdout, /sk-live-secret-value/)
})

test("reject former-company and password-vault leakage in published markdown, index, and output HTML", (t) => {
  const { source, output, put } = fixture(t)
  for (const term of [
    "映兔",
    "ingtube",
    "拓扑灵犀",
    "密码管理",
    "golumo",
    "lev8",
    "minishop",
    "117集群",
  ]) {
    put("content/index.md", `---\npublish: true\n---\n- [[∑ ${term}]]`)
    assert.throws(() => checkSource(source), /restricted reference/)
    assert.throws(() => checkIndex({ index: { content: `note ${term}` } }), /restricted reference/)
    put("public/index.html", `<article><p>${term}</p></article>`)
    assert.throws(() => checkOutput(output), /restricted reference/)
  }
})

test("repository canvas allowlist is bounded (15-20), valid, and matches content/", () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url))
  const allowlist = loadCanvasAllowlist()
  assert.ok(
    allowlist.rawPaths.length >= 15 && allowlist.rawPaths.length <= 20,
    `Expected 15-20 allowlisted canvases, got ${allowlist.rawPaths.length}`,
  )
  const summary = checkSource(join(repoRoot, "content"), { requireAllAllowlisted: true })
  assert.equal(summary.canvases, allowlist.rawPaths.length)
})
