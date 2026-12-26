import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test, { describe } from "node:test"
import { slugifyFilePath } from "@quartz-community/utils"
import { fromHtml } from "hast-util-from-html"
import {
  UNPUBLISHED_LINK_CLASS,
  UNPUBLISHED_LINK_TITLE,
  cleanContentIndex,
  collectEmittedFiles,
  degradeHtmlContent,
  degradeUnresolvedLinks,
  findBrokenInternalLinks,
  findDeadContentIndexLinks,
} from "../scripts/degrade-unresolved-links.mjs"
import { checkOutput, loadCanvasAllowlist } from "../scripts/prepublish-guard.mjs"

function makeSiteFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "garden-degrade-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (file, content) => {
    const full = join(root, file)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, "utf8")
  }
  return { root, put }
}

function collectElements(html, tagName) {
  const out = []
  const walk = (node) => {
    if (node.type === "element" && node.tagName === tagName) out.push(node)
    node.children?.forEach(walk)
  }
  walk(fromHtml(html))
  return out
}

function textContent(node) {
  if (node.type === "text") return node.value
  return (node.children ?? []).map(textContent).join("")
}

describe("degradeHtmlContent", () => {
  const emitted = new Set([
    "index.html",
    "cards/上下文.html",
    "🍀-花园导览/index.html",
    "🍀-花园导览/🖼️-精选知识画布画廊.html",
    "atlas/canvas/ai_agents_roadmap.canvas.html",
    "tags/todo.html",
    "tags/index.html",
    "cubox-sync.html",
    "static/icon.png",
    "assets/diagram.svg",
    "docs/guide.pdf",
  ])

  test("preserves 100% of valid internal links, anchors, assets, and external links", () => {
    const html = [
      "<!DOCTYPE html><html><body><article>",
      '<a href="./cards/上下文" class="internal internal-link" data-slug="cards/上下文">上下文</a>',
      '<a href="./cards/上下文#核心概念" class="internal internal-link" data-slug="cards/上下文">上下文锚点</a>',
      '<a href="#local-heading" class="internal">本页锚点</a>',
      '<a href="./🍀-花园导览/🖼️-精选知识画布画廊" class="internal">画布画廊</a>',
      '<a href="./🍀-花园导览/" class="internal">导览目录</a>',
      '<a href="./atlas/canvas/ai_agents_roadmap.canvas" class="internal">路线图画布</a>',
      '<a href="./tags/todo" class="tag-link internal">todo</a>',
      '<a href="./static/icon.png">图标</a>',
      '<a href="./assets/diagram.svg">架构图</a>',
      '<a href="./docs/guide.pdf#page=2">手册</a>',
      '<a href="https://example.org/docs" class="external">外链 HTTPS</a>',
      '<a href="http://example.org/legacy" class="external">外链 HTTP</a>',
      '<a href="//cdn.example.org/app.js">协议相对</a>',
      '<a href="mailto:test@example.org">邮件</a>',
      "</article></body></html>",
    ].join("\n")

    const res = degradeHtmlContent(html, "index.html", emitted)
    assert.equal(res.degradedCount, 0)
    assert.equal(res.fixedBrokenClassCount, 0)
    assert.equal(res.html, html)
    assert.equal(collectElements(res.html, "a").length, 14)
    assert.equal(collectElements(res.html, "span").length, 0)
  })

  test("degrades unresolved internal links (with or without .broken class) into clean non-clickable spans", () => {
    const html = [
      "<!DOCTYPE html><html><body><article>",
      '<p>参考 <a href="../../missing-note" class="internal internal-link broken" data-slug="missing-note">未公开笔记</a> 和 ',
      '<a href="../../missing-note#section-1" class="internal internal-link broken" data-slug="missing-note">带锚点未公开</a> 以及 ',
      '<a href="../../base-table-missing" class="internal internal-link" data-slug="base-table-missing">Base表格未公开</a> 和 ',
      '<a href="./plain-missing">普通相对死链</a>。</p>',
      '<p>含格式：<a href="./styled-missing" class="internal broken" data-slug="styled-missing"><strong>核心</strong> <code>API</code></a></p>',
      "</article></body></html>",
    ].join("")

    const res = degradeHtmlContent(html, "atlas/bases/demo.html", emitted)
    assert.equal(res.degradedCount, 5)
    assert.equal(collectElements(res.html, "a").length, 0)

    const spans = collectElements(res.html, "span")
    assert.equal(spans.length, 5)
    for (const span of spans) {
      assert.deepEqual(span.properties.className, [UNPUBLISHED_LINK_CLASS])
      assert.equal(span.properties.title, UNPUBLISHED_LINK_TITLE)
      assert.equal(span.properties.href, undefined)
      assert.equal(span.properties.dataSlug, undefined)
    }

    assert.equal(textContent(spans[0]), "未公开笔记")
    assert.equal(textContent(spans[1]), "带锚点未公开")
    assert.equal(textContent(spans[2]), "Base表格未公开")
    assert.equal(textContent(spans[3]), "普通相对死链")
    assert.ok(res.html.includes("<strong>核心</strong> <code>API</code>"))
    assert.doesNotMatch(res.html, /missing-note|base-table-missing|plain-missing|styled-missing/)
  })

  test("strips vault folder prefixes from raw path link texts while keeping aliases with slashes intact", () => {
    const html = [
      "<!DOCTYPE html><html><body><article>",
      '<a href="../../atlas/llm-wiki/queries/foo-bar" class="internal broken" data-slug="atlas/llm-wiki/queries/foo-bar">Atlas/LLM Wiki/Queries/foo bar</a>',
      '<a href="../../atlas/llm-wiki/" class="internal broken" data-slug="atlas/llm-wiki/index">atlas/llm-wiki/</a>',
      '<a href="../../spaces/3-resource/hidden-doc" class="internal broken" data-slug="spaces/3-resource/hidden-doc">CI/CD 实践</a>',
      "</article></body></html>",
    ].join("")

    const res = degradeHtmlContent(html, "atlas/bases/index.html", emitted)
    assert.equal(res.degradedCount, 3)
    const spans = collectElements(res.html, "span")
    assert.equal(textContent(spans[0]), "foo bar")
    assert.equal(textContent(spans[1]), "llm-wiki")
    assert.equal(textContent(spans[2]), "CI/CD 实践")
    assert.doesNotMatch(res.html, /Atlas\/LLM Wiki\/Queries|spaces\/3-resource/i)
  })

  test("removes spurious .broken class from valid tag, folder, and alias links", () => {
    const html = [
      "<!DOCTYPE html><html><body><article>",
      '<a href="../../tags/todo" class="tag-link internal internal-link alias broken" data-slug="tags/todo">todo</a>',
      '<a href="../../🍀-花园导览" class="internal internal-link alias broken" data-slug="🍀-花园导览">花园导览</a>',
      '<a href="../../cubox-sync" class="internal internal-link broken" data-slug="cubox-sync">cubox-sync</a>',
      "</article></body></html>",
    ].join("")

    const res = degradeHtmlContent(html, "atlas/mocs/page.html", emitted)
    assert.equal(res.degradedCount, 0)
    assert.equal(res.fixedBrokenClassCount, 3)
    const anchors = collectElements(res.html, "a")
    assert.equal(anchors.length, 3)
    for (const anchor of anchors) {
      assert.ok(!anchor.properties.className.includes("broken"))
    }
  })
})

describe("degradeUnresolvedLinks end-to-end fixture & 19 allowlisted canvases", () => {
  test("keeps all 19 allowlisted canvas links clickable, cleans contentIndex.json, and achieves 0 broken internal links", (t) => {
    const { root, put } = makeSiteFixture(t)
    const allowlist = loadCanvasAllowlist()
    assert.equal(allowlist.rawPaths.length, 19)

    const canvasSlugs = allowlist.rawPaths.map((entry) => slugifyFilePath(entry))
    for (const slug of canvasSlugs) {
      put(`${slug}.html`, `<!DOCTYPE html><html><body><article>${slug}</article></body></html>`)
    }

    const gallerySlug = "🍀-花园导览/🖼️-精选知识画布画廊"
    const galleryItems = canvasSlugs
      .map(
        (slug, i) =>
          `<li><a href="../${slug}" class="internal internal-link alias" data-slug="${slug}">画布 ${i + 1}</a></li>`,
      )
      .join("\n")

    put(
      `${gallerySlug}.html`,
      `<!DOCTYPE html><html><body><article><ul>${galleryItems}</ul><p><a href="../unpublished-draft" class="internal broken" data-slug="unpublished-draft">草稿</a></p></article></body></html>`,
    )
    put(
      "index.html",
      `<!DOCTYPE html><html><body><article><a href="./${gallerySlug}" class="internal">画布画廊</a><a href="./missing-note" class="internal broken" data-slug="missing-note">未公开</a></article></body></html>`,
    )

    const rawIndex = {
      index: {
        filePath: "index.md",
        slug: "index",
        links: [gallerySlug, "missing-note"],
        richContent: `&lt;p&gt;&lt;a href=&quot;./${gallerySlug}&quot; class=&quot;internal&quot;&gt;画布画廊&lt;/a&gt; &lt;a href=&quot;./missing-note&quot; class=&quot;internal broken&quot; data-slug=&quot;missing-note&quot;&gt;未公开&lt;/a&gt;&lt;/p&gt;`,
      },
      [gallerySlug]: {
        filePath: "🍀 花园导览/🖼️ 精选知识画布画廊.md",
        slug: gallerySlug,
        links: [...canvasSlugs, "unpublished-draft"],
      },
      ...Object.fromEntries(
        canvasSlugs.map((slug, i) => [slug, { filePath: allowlist.rawPaths[i], slug, links: [] }]),
      ),
    }
    put("static/contentIndex.json", JSON.stringify(rawIndex))

    // Before degradation: broken links fail checkOutput
    assert.ok(findBrokenInternalLinks(root).length > 0)
    assert.throws(
      () => checkOutput(root),
      /Publication blocked: (?:dead internal link|broken internal link)/,
    )

    // Run degradation
    const summary = degradeUnresolvedLinks(root)
    assert.equal(summary.degradedLinks, 2)
    assert.equal(summary.deadIndexLinksRemoved, 2)
    assert.equal(summary.richContentDegraded, 1)

    // After degradation: 0 broken internal links and guard passes
    assert.equal(findBrokenInternalLinks(root).length, 0)
    const outGuard = checkOutput(root)
    assert.equal(outGuard.canvasPages, 19)

    // Verify all 19/19 canvas links remain clickable <a> elements in gallery
    const galleryHtml = readFileSync(join(root, `${gallerySlug}.html`), "utf8")
    const galleryAnchors = collectElements(galleryHtml, "a")
    assert.equal(galleryAnchors.length, 19)
    for (const anchor of galleryAnchors) {
      assert.match(String(anchor.properties.href), /\.canvas$/i)
    }

    // Verify homepage -> gallery link remains clickable
    const homeHtml = readFileSync(join(root, "index.html"), "utf8")
    const homeAnchors = collectElements(homeHtml, "a")
    assert.equal(homeAnchors.length, 1)
    assert.equal(homeAnchors[0].properties.href, `./${gallerySlug}`)

    // Verify contentIndex.json kept 19/19 canvas links + gallery link and dropped dead slugs
    const cleanedIndex = JSON.parse(readFileSync(join(root, "static/contentIndex.json"), "utf8"))
    assert.deepEqual(cleanedIndex.index.links, [gallerySlug])
    assert.deepEqual(cleanedIndex[gallerySlug].links, canvasSlugs)
    assert.equal(findDeadContentIndexLinks(cleanedIndex, collectEmittedFiles(root)).length, 0)
    assert.match(cleanedIndex.index.richContent, /unpublished-link/)
    assert.doesNotMatch(cleanedIndex.index.richContent, /missing-note/)

    // Idempotency check: second run makes 0 changes
    const secondRun = degradeUnresolvedLinks(root)
    assert.equal(secondRun.filesModified, 0)
    assert.equal(secondRun.degradedLinks, 0)
    assert.equal(secondRun.deadIndexLinksRemoved, 0)
  })

  test("cleanContentIndex removes dead slugs and keeps root / link when index.html exists", () => {
    const emitted = new Set(["index.html", "cards/a.html"])
    const index = {
      index: { links: ["/", "cards/a", "cards/missing"] },
    }
    const res = cleanContentIndex(index, emitted)
    assert.equal(res.deadIndexLinksRemoved, 1)
    assert.deepEqual(index.index.links, ["/", "cards/a"])
  })

  test("custom.scss defines subtle theme-aware styling for .unpublished-link", () => {
    const scss = readFileSync(new URL("../quartz/styles/custom.scss", import.meta.url), "utf8")
    const block = scss.match(/\.unpublished-link\s*\{[\s\S]*?\n\}/)
    assert.ok(block, "missing .unpublished-link rule in quartz/styles/custom.scss")
    assert.match(block[0], /var\(--darkgray\)/)
    assert.match(block[0], /var\(--lightgray\)/)
    assert.match(block[0], /var\(--gray\)/)
    assert.match(block[0], /border-bottom:/)
  })
})
