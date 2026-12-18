import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test, { after, before, describe } from "node:test"
import {
  bundleOfflineAssets,
  OFFLINE_ASSETS_SCRIPT,
  offlineAssetName,
  remoteResource,
} from "./offlineAssets"
import { getDiagnostics, resetDiagnostics } from "./diagnostics"

const tag = (html: string) => {
  const m = html.match(/^<(link|script)\b([^>]*)>/)!
  return remoteResource(m[1], m[2])
}

describe("remoteResource", () => {
  test("stylesheets, style/script/font preloads and scripts from the internet", () => {
    assert.deepEqual(tag('<link rel="stylesheet" href="https://cdn/a.css">'), [
      "href",
      "https://cdn/a.css",
    ])
    assert.deepEqual(tag('<link href="https://cdn/a.css" as="style" rel="preload">'), [
      "href",
      "https://cdn/a.css",
    ])
    assert.deepEqual(tag('<script src="https://cdn/a.js" type="module">'), [
      "src",
      "https://cdn/a.js",
    ])
  })
  test("not links to pages, preconnects, local files or inline scripts", () => {
    assert.equal(tag('<link rel="canonical" href="https://site/a">'), undefined)
    assert.equal(tag('<link rel="preconnect" href="https://fonts.googleapis.com">'), undefined)
    assert.equal(tag('<link rel="stylesheet" href="./index.css">'), undefined)
    assert.equal(tag("<script>"), undefined)
  })
})

test("offlineAssetName: a hash of the URL, then its file name", () => {
  const a = offlineAssetName("https://cdn/npm/katex/dist/katex.min.css?v=1", ".css")
  assert.match(a, /^[0-9a-f]{10}-katex\.min\.css$/)
  assert.notEqual(a, offlineAssetName("https://cdn/npm/katex/dist/katex.min.css?v=2", ".css"))
  assert.match(offlineAssetName("https://fonts.example/css2?family=A", ".css"), /-css2\.css$/)
})

describe("bundleOfflineAssets", () => {
  let dir: string
  let cwd: string
  const served: Record<string, string> = {
    "https://cdn.example/lib/style.css":
      '@import "more.css"; .a { background: url(img/bg.png) } .b { src: url("data:font/woff2;base64,AA") }',
    "https://cdn.example/lib/more.css": ".m { src: url('../font.woff2') }",
    "https://cdn.example/lib/img/bg.png": "PNG",
    "https://cdn.example/font.woff2": "WOFF2",
    "https://cdn.jsdelivr.net/npm/lib@1/lib.min.js": "window.lib = 1",
    "https://cdn.example/app.js": "app()",
  }
  const fetched: string[] = []
  const fetcher = async (url: string) => {
    fetched.push(url)
    if (!(url in served)) throw new Error("404 Not Found")
    return Buffer.from(served[url])
  }

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "offline-assets-"))
    // the download cache is relative to the working directory
    cwd = process.cwd()
    process.chdir(dir)
    const out = path.join(dir, "public")
    await mkdir(path.join(out, "notes"), { recursive: true })
    await writeFile(
      path.join(out, "notes", "a.html"),
      '<head><link rel="stylesheet" href="https://cdn.example/lib/style.css" integrity="sha384-x" crossorigin="anonymous">' +
        '<script src="https://cdn.example/app.js"></script>' +
        '<link rel="stylesheet" href="https://cdn.example/missing.css">' +
        "<script type=\"module\">load('https://cdn.jsdelivr.net/npm/lib@1/lib.min.js')</script></head>" +
        "<p>Text mentioning https://cdn.jsdelivr.net/npm/other@1/other.js is left alone.</p>",
    )
    await writeFile(path.join(out, "index.html"), "<p>No resources.</p>")
    resetDiagnostics()
    await bundleOfflineAssets(out, fetcher)
  })
  after(async () => {
    process.chdir(cwd)
    await rm(dir, { recursive: true, force: true })
  })

  test("points pages to the local copies, without integrity", async () => {
    const html = await readFile(path.join(dir, "public", "notes", "a.html"), "utf8")
    assert.match(
      html,
      /<link rel="stylesheet" href="\.\.\/static\/offline\/[0-9a-f]{10}-style\.css">/,
    )
    assert.match(html, /<script src="\.\.\/static\/offline\/[0-9a-f]{10}-app\.js">/)
    // a download that failed keeps its URL, with a warning
    assert.match(html, /href="https:\/\/cdn\.example\/missing\.css"/)
    assert.equal(getDiagnostics().filter((d) => d.area === "offline").length, 1)
  })

  test("downloads what stylesheets refer to and points them to it", async () => {
    const offline = path.join(dir, "public", "static", "offline")
    const name = (url: string, ext: string) => offlineAssetName(url, ext)
    const style = await readFile(
      path.join(offline, name("https://cdn.example/lib/style.css", ".css")),
      "utf8",
    )
    assert.ok(style.includes(`@import "${name("https://cdn.example/lib/more.css", ".css")}"`))
    assert.ok(style.includes(`url(${name("https://cdn.example/lib/img/bg.png", "")})`))
    assert.ok(style.includes('url("data:font/woff2;base64,AA")'))
    const more = await readFile(
      path.join(offline, name("https://cdn.example/lib/more.css", ".css")),
      "utf8",
    )
    assert.ok(more.includes(`url('${name("https://cdn.example/font.woff2", "")}')`))
  })

  test("maps CDN scripts that page scripts load to their copies, and marks the site offline", async () => {
    const runtime = await readFile(path.join(dir, "public", OFFLINE_ASSETS_SCRIPT), "utf8")
    assert.ok(runtime.includes("window.quartzOffline = true"))
    assert.ok(runtime.includes('"https://cdn.jsdelivr.net/npm/lib@1/lib.min.js":"static/offline/'))
    // only URLs in scripts, not in a page's text
    assert.ok(!fetched.includes("https://cdn.jsdelivr.net/npm/other@1/other.js"))
  })

  test("downloads each URL once, and a rebuild uses the cache", async () => {
    assert.equal(fetched.filter((u) => u === "https://cdn.example/app.js").length, 1)
    const before = fetched.length
    await bundleOfflineAssets(path.join(dir, "public"), fetcher)
    // only the missing stylesheet is tried again
    assert.deepEqual(fetched.slice(before), ["https://cdn.example/missing.css"])
  })
})
