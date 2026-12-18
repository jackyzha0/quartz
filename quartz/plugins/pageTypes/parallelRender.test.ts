import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { registerHooks } from "node:module"
import test, { after, describe } from "node:test"
import { h } from "preact"
import type { BuildCtx } from "../../util/ctx"
import type { QuartzComponent, QuartzComponentProps } from "../../components/types"
import type { QuartzPageTypePluginInstance } from "../types"
import type { FilePath, FullSlug } from "../../util/path"
import type { StaticResources } from "../../util/resources"
import type { Root } from "hast"
import { toHtml } from "hast-util-to-html"

// Rendering a page imports components with SCSS and inline browser scripts, which esbuild bundles
// in a real build; under tsx they are stubbed out.
registerHooks({
  load(url, context, next) {
    if (url.endsWith(".scss") || /\.inline\.ts$/.test(url)) {
      return { format: "module", source: "export default ''", shortCircuit: true }
    }
    return next(url, context)
  },
})
const { PageTypeDispatcher, generateVirtualPages, getPageTypes, populateVirtualPageHtmlAst } =
  await import("./dispatcher")
const { encodeSite, pageJobs, renderPages, renderThreads, renderVirtualBodies } =
  await import("./parallelRender")
const { defaultProcessedContent } = await import("../vfile")

const Head: QuartzComponent = ({ fileData }: QuartzComponentProps) =>
  h("head", null, h("title", null, String(fileData.frontmatter?.title ?? "")))

/** A body that reads another page's tree (`htmlAst`), as transclusion does. */
const NoteBody: QuartzComponent = ({ fileData, allFiles }: QuartzComponentProps) => {
  const other = allFiles.find((f) => f.slug === "b")
  const children = (other?.htmlAst as Root | undefined)?.children.length
  return h("article", null, `${fileData.slug} sees b with ${children} nodes`)
}

/** Virtual pages: `virtual/b`'s body reads the body of `virtual/a`, generated before it. */
const VirtualBody: QuartzComponent = ({ fileData, allFiles }: QuartzComponentProps) => {
  if (fileData.slug !== "virtual/b") return h("section", null, `body of ${fileData.slug}`)
  const a = allFiles.find((f) => f.slug === "virtual/a")
  return h(
    "section",
    null,
    a?.htmlAst ? `embeds ${toHtml(a.htmlAst as Root).length} chars` : "a not rendered",
  )
}

const pageTypes = [
  {
    name: "notes",
    layout: "notes",
    match: ({ slug }) => !slug.startsWith("virtual/"),
    body: () => NoteBody,
  },
  {
    name: "virtual",
    layout: "virtual",
    match: () => false,
    body: () => VirtualBody,
    generate: () => [
      { slug: "virtual/a" as FullSlug, title: "A", data: {} },
      { slug: "virtual/b" as FullSlug, title: "B", data: {} },
    ],
  },
] as QuartzPageTypePluginInstance[]

const dirs: string[] = []
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), "quartz-parallel-render-"))
  dirs.push(output)
  const dispatcher = PageTypeDispatcher({ defaults: { head: Head } })
  const ctx = {
    buildId: "test",
    // the main thread renders the dispatcher's own pages (one thread)
    argv: { output, serve: false, directory: "content", concurrency: 1 },
    cfg: {
      configuration: { baseUrl: "example.com", locale: "en-US" },
      plugins: { pageTypes, transformers: [], emitters: [dispatcher] },
    },
    allSlugs: [],
    allFiles: [],
    virtualPages: [],
  } as unknown as BuildCtx
  return { ctx, output, dispatcher }
}

function content() {
  return ["a", "b", "folder/c"].map((slug) =>
    defaultProcessedContent({
      slug: slug as FullSlug,
      relativePath: `${slug}.md` as FilePath,
      filePath: `content/${slug}.md` as FilePath,
      frontmatter: { title: slug, tags: [] },
    }),
  )
}

/** Each page's tree is also its `htmlAst` (rehype-obsidian sets it so). */
function withHtmlAst(pages: ReturnType<typeof content>) {
  for (const [tree, file] of pages) {
    ;(tree as Root).children = [{ type: "text", value: `text of ${file.data.slug}` }]
    file.data.htmlAst = tree as Root
  }
  return pages
}

const resources: StaticResources = { css: [], js: [], additionalHead: [] }

function files(dir: string) {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name)
      if (fs.statSync(p).isDirectory()) walk(p)
      else out[path.relative(dir, p).split(path.sep).join("/")] = fs.readFileSync(p, "utf8")
    }
  }
  walk(dir)
  return out
}

describe("rendering pages from the worker threads' snapshot of the site", () => {
  test("gives the same files as rendering in the main thread", async () => {
    // main thread: the dispatcher's own loop
    const main = setup()
    for await (const _ of main.dispatcher.emit(
      main.ctx,
      withHtmlAst(content()),
      resources,
    ) as AsyncIterable<unknown>);

    // worker path, in this thread: the same steps, then the pages from the encoded snapshot
    const workers = setup()
    const site = withHtmlAst(content())
    const types = [...getPageTypes(workers.ctx)].sort(
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    )
    const virtual = await generateVirtualPages(types, site, workers.ctx, { head: Head }, {})
    const allFiles = [...site.map(([, f]) => f.data), ...virtual.map((ve) => ve.vfile.data)]
    const toEmit = populateVirtualPageHtmlAst(virtual, workers.ctx, allFiles, resources, site)
    const { shared, siteKey } = encodeSite(workers.ctx, site, virtual)
    const jobs = pageJobs(workers.ctx, site, virtual, toEmit, types)
    const written = await renderPages(workers.ctx.cfg, shared, siteKey, jobs)

    assert.equal(written.length, 5)
    const expected = files(main.output)
    assert.deepEqual(Object.keys(files(workers.output)).sort(), Object.keys(expected).sort())
    assert.deepEqual(files(workers.output), expected)
    // a page read another page's tree, decoded on demand from the snapshot
    assert.match(expected["a.html"]!, /a sees b with 1 nodes/)
    assert.match(expected["virtual/b.html"]!, /embeds 36 chars/)
  })
})

describe("virtual page bodies rendered in worker threads", () => {
  test("a body that reads an earlier virtual page is flagged and rendered again in order", async () => {
    const { ctx } = setup()
    const site = withHtmlAst(content())
    const types = [...getPageTypes(ctx)].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    const virtual = await generateVirtualPages(types, site, ctx, { head: Head }, {})
    const { shared, siteKey } = encodeSite(ctx, site, virtual)
    const bodies = new Map(await renderVirtualBodies(ctx.cfg, shared, siteKey, [0, 1]))

    assert.equal(bodies.get(0)!.readsEarlier, false)
    assert.equal(bodies.get(1)!.readsEarlier, true)
    // in the worker, virtual/a's body wasn't rendered yet
    assert.match(toHtml(bodies.get(1)!.htmlAst!), /a not rendered/)

    const allFiles = [...site.map(([, f]) => f.data), ...virtual.map((ve) => ve.vfile.data)]
    const prerendered = new Map(virtual.map((ve, i) => [ve, bodies.get(i)!]))
    populateVirtualPageHtmlAst(virtual, ctx, allFiles, resources, site, prerendered)
    assert.equal(toHtml(virtual[0]!.vfile.data.htmlAst!), "<section>body of virtual/a</section>")
    // rendered again in the main thread, after virtual/a's body
    assert.equal(toHtml(virtual[1]!.vfile.data.htmlAst!), "<section>embeds 36 chars</section>")
  })
})

describe("renderThreads", () => {
  const ctx = (concurrency?: number) => ({ argv: { concurrency } }) as unknown as BuildCtx
  test("one thread per 150 pages, up to the CPU cores and at most 8", () => {
    assert.equal(renderThreads(ctx(), 1220, 16), 8)
    assert.equal(renderThreads(ctx(), 3166, 16), 8)
    assert.equal(renderThreads(ctx(), 3166, 4), 4)
  })
  test("a small site, or --concurrency 1, renders in the main thread", () => {
    assert.equal(renderThreads(ctx(), 136, 16), 0)
    assert.equal(renderThreads(ctx(), 299, 16), 0)
    assert.equal(renderThreads(ctx(1), 3166, 16), 0)
  })
  test("--concurrency sets the most threads, beyond the default 8", () => {
    assert.equal(renderThreads(ctx(4), 3166, 16), 4)
    assert.equal(renderThreads(ctx(16), 3166, 16), 16)
  })
})

describe("virtual page bodies of pages that stand for files", () => {
  test("come back with their HTML, for processVirtualPageHtml to compare with", async () => {
    const { ctx } = setup()
    const fileBacked = {
      name: "files",
      layout: "files",
      match: () => false,
      fileExtensions: [".base"],
      body: () => VirtualBody,
      generate: () => [{ slug: "file.base" as FullSlug, title: "File", data: {} }],
    } as unknown as QuartzPageTypePluginInstance
    ;(ctx.cfg.plugins as { pageTypes: unknown[] }).pageTypes = [...pageTypes, fileBacked]
    // a transformer that processes such pages (as encrypted-pages does)
    ;(ctx.cfg.plugins as { transformers: unknown[] }).transformers = [
      { name: "Noop", virtualPageHtmlPlugins: () => [] },
    ]
    const site = withHtmlAst(content())
    const types = [...getPageTypes(ctx)].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    const virtual = await generateVirtualPages(types, site, ctx, { head: Head }, {})
    const { shared, siteKey } = encodeSite(ctx, site, virtual)
    const indices = virtual.map((_, i) => i)
    const bodies = new Map(await renderVirtualBodies(ctx.cfg, shared, siteKey, indices))

    const file = virtual.findIndex((ve) => ve.vpSlug === "file.base")
    assert.equal(bodies.get(file)!.html, toHtml(bodies.get(file)!.htmlAst!))
    // pages that don't stand for files aren't processed: no HTML needed
    for (const [i, ve] of virtual.entries()) {
      if (!ve.fileBacked) assert.equal(bodies.get(i)!.html, undefined)
    }
  })
})
