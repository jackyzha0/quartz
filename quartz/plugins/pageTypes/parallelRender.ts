import v8 from "v8"
import { QuartzPageTypePluginInstance } from "../types"
import { FullPageLayout } from "../../cfg"
import { FilePath, FullSlug, pathToRoot } from "../../util/path"
import { ProcessedContent } from "../vfile"
import { BuildCtx, trieFromAllFiles, workerCtx } from "../../util/ctx"
import type { getStaticResourcesFromPlugins } from "../index"
import { buildPool, renderThreads } from "../../util/workerPool"

export { renderThreads }
import { render } from "preact-render-to-string"
import { fromHtml } from "hast-util-from-html"
import { toHtml } from "hast-util-to-html"
import { Root as HtmlRoot } from "hast"
import { pageResources } from "../../components/renderPage"
import { QuartzComponentProps } from "../../components/types"
import {
  RenderedBody,
  VirtualEntry,
  collectTreeTransforms,
  dispatcherOptions,
  emitPage,
  folderTrie,
  getPageTypes,
  resolveLayout,
} from "./dispatcher"

type FileData = ProcessedContent[1]["data"]

/** A page to render: a source file (`content[index]`) or a virtual page (`virtual[index]`). */
export type PageJob = { virtual: boolean; index: number; pageType: string }

/**
 * What a render worker gets, in one SharedArrayBuffer (shared, not copied): an index with every
 * page's data except its tree, then each page's tree (with `htmlAst` and `blocks`, which point into
 * it) serialized on its own. A worker decodes the index, and a page's tree only when it renders
 * the page or another page reads it (`htmlAst`, e.g. to transclude it): about 90% of the bytes.
 */
interface SiteIndex {
  ctx: Omit<BuildCtx, "cfg" | "trie" | "virtualPages">
  /** Which virtual pages are in `ctx.virtualPages`, in order. */
  ctxVirtualPages: number[]
  content: FileData[]
  virtual: {
    data: FileData
    vpSlug: FullSlug
    fileBacked: boolean
    pageType?: string
    renderedBody: boolean
  }[]
  /** Byte ranges of the pages' trees: content first, then virtual pages. */
  units: [offset: number, length: number][]
}

/** The part of a page that is decoded on demand. */
interface PageUnit {
  tree: ProcessedContent[0]
  htmlAst?: unknown
  blocks?: unknown
}

const LAZY_KEYS = ["htmlAst", "blocks"] as const

function withoutLazy(data: FileData): FileData {
  const { htmlAst: _h, blocks: _b, ...rest } = data as Record<string, unknown>
  return rest as FileData
}

/** Whether a full build renders its pages in worker threads. */
export function useRenderWorkers(ctx: BuildCtx, pages: number): boolean {
  return renderThreads(ctx, pages) > 0
}

function* chunks<T>(arr: T[], n: number) {
  for (let i = 0; i < arr.length; i += n) yield arr.slice(i, i + n)
}

let siteCounter = 0

/**
 * The serialized trees of the source pages, kept per content array: virtual page bodies and then
 * the pages are rendered from two snapshots of the same content, which differ only in the virtual
 * pages (their bodies are rendered in between).
 */
const contentUnits = new WeakMap<ProcessedContent[], { parts: Uint8Array[]; length: number }>()

/**
 * The site as a SharedArrayBuffer for the worker threads (see SiteIndex).
 * @internal Exported for testing.
 */
export function encodeSite(
  ctx: BuildCtx,
  content: ProcessedContent[],
  virtualEntries: VirtualEntry[],
): { shared: SharedArrayBuffer; siteKey: string } {
  let encoded = contentUnits.get(content)
  if (!encoded) {
    const parts = content.map(([tree, file]) => {
      const d = file.data as Record<string, unknown>
      return v8.serialize({ tree, htmlAst: d.htmlAst, blocks: d.blocks } satisfies PageUnit)
    })
    encoded = { parts, length: content.length }
    contentUnits.set(content, encoded)
  }
  const parts = [
    ...encoded.parts,
    ...virtualEntries.map((ve) => {
      const d = ve.vfile.data as Record<string, unknown>
      return v8.serialize({
        tree: ve.tree,
        htmlAst: d.htmlAst,
        blocks: d.blocks,
      } satisfies PageUnit)
    }),
  ]
  const units: [number, number][] = []
  let offset = 0
  for (const part of parts) {
    units.push([offset, part.length])
    offset += part.length
  }
  const virtualIndex = new Map(virtualEntries.map((ve, i) => [ve.vfile.data, i]))
  const { virtualPages: _vp, ...ctxRest } = workerCtx(ctx)
  const index: SiteIndex = {
    ctx: {
      ...ctxRest,
      removedPages: ctx.removedPages,
      hashedResourceNames: ctx.hashedResourceNames,
      componentCssMap: ctx.componentCssMap,
      extractedInlineResources: ctx.extractedInlineResources,
      iconSprite: ctx.iconSprite,
    },
    ctxVirtualPages: ctx.virtualPages.flatMap(([, vfile]) => {
      const i = virtualIndex.get(vfile.data)
      return i === undefined ? [] : [i]
    }),
    content: content.map(([, file]) => withoutLazy(file.data)),
    virtual: virtualEntries.map((ve) => ({
      data: withoutLazy(ve.vfile.data),
      vpSlug: ve.vpSlug,
      fileBacked: ve.fileBacked,
      pageType: ve.pageType,
      renderedBody: ve.layout.pageBody === RenderedBody,
    })),
    units,
  }
  const head = v8.serialize(index)
  const shared = new SharedArrayBuffer(8 + head.length + offset)
  const view = new Uint8Array(shared)
  new DataView(shared).setFloat64(0, head.length)
  view.set(head, 8)
  let at = 8 + head.length
  for (const part of parts) {
    view.set(part, at)
    at += part.length
  }
  return { shared, siteKey: `${ctx.buildId}:${++siteCounter}` }
}

/** A virtual page's body rendered in a worker (wave 1 of populateVirtualPageHtmlAst). */
export type PrerenderedBody = {
  htmlAst?: HtmlRoot
  /**
   * The body's HTML (`toHtml` of `htmlAst`) for a page that stands for a file, when a transformer
   * processes such pages: processVirtualPageHtml compares it with the HTML after the transformers'
   * `virtualPageHtmlPlugins`, and serializing a large body (a base) is slow.
   */
  html?: string
  /** Rendering the body threw: the page keeps no htmlAst, as in the main thread. */
  failed: boolean
  /** It read the body of a virtual page before it, which wasn't rendered yet in the worker. */
  readsEarlier: boolean
}

/**
 * Main thread: render the virtual pages' bodies in worker threads. The main thread renders them in
 * order, and a body can embed the body of a virtual page before it (a canvas embedding a base), so
 * a body that read an earlier virtual page is rendered again in the main thread, in order
 * (populateVirtualPageHtmlAst); every other body is the same either way.
 */
export async function renderVirtualBodiesInWorkers(
  ctx: BuildCtx,
  content: ProcessedContent[],
  virtualEntries: VirtualEntry[],
): Promise<Map<VirtualEntry, PrerenderedBody>> {
  const { shared, siteKey } = encodeSite(ctx, content, virtualEntries)
  const threads = renderThreads(ctx, content.length + virtualEntries.length)
  const pool = await buildPool(threads)
  const indices = virtualEntries.map((_, i) => i)
  // bodies differ a lot in cost (a base with many views, a tag page): small chunks
  const size = Math.max(1, Math.ceil(indices.length / (threads * 3)))
  const results = await Promise.all(
    Array.from(chunks(indices, size), (chunk) =>
      pool.exec("renderVirtualBodies", [shared, siteKey, chunk]),
    ),
  )
  const prerendered = new Map<VirtualEntry, PrerenderedBody>()
  for (const [i, body] of (results as [number, PrerenderedBody][][]).flat()) {
    prerendered.set(virtualEntries[i]!, body)
  }
  return prerendered
}

/**
 * The pages a full build emits, as in the dispatcher's own loop: each source page with the first
 * matching page type (in priority order), then the virtual pages left to emit.
 * @internal Exported for testing.
 */
export function pageJobs(
  ctx: BuildCtx,
  content: ProcessedContent[],
  virtualEntries: VirtualEntry[],
  entriesToEmit: VirtualEntry[],
  pageTypes: QuartzPageTypePluginInstance[],
): PageJob[] {
  const cfg = ctx.cfg.configuration
  const jobs: PageJob[] = []
  content.forEach(([, file], index) => {
    const slug = file.data.slug!
    const pt = pageTypes.find((pt) => pt.match({ slug, fileData: file.data, cfg }))
    if (pt) jobs.push({ virtual: false, index, pageType: pt.name })
  })
  const toEmit = new Set(entriesToEmit)
  virtualEntries.forEach((ve, index) => {
    if (toEmit.has(ve)) jobs.push({ virtual: true, index, pageType: ve.pageType ?? "" })
  })
  return jobs
}

/** Main thread: render the pages in worker threads; yields the files written. */
export async function* renderPagesInWorkers(
  ctx: BuildCtx,
  content: ProcessedContent[],
  virtualEntries: VirtualEntry[],
  entriesToEmit: VirtualEntry[],
  pageTypes: QuartzPageTypePluginInstance[],
): AsyncGenerator<FilePath> {
  const jobs = pageJobs(ctx, content, virtualEntries, entriesToEmit, pageTypes)

  const { shared, siteKey } = encodeSite(ctx, content, virtualEntries)
  const threads = renderThreads(ctx, jobs.length)
  const pool = await buildPool(threads)
  {
    const size = Math.max(1, Math.ceil(jobs.length / (threads * 4)))
    const pending = Array.from(chunks(jobs, size), (chunk) =>
      pool.exec("renderPages", [shared, siteKey, chunk]),
    )
    for (const result of pending) {
      for (const file of (await result) as FilePath[]) yield file
    }
  }
}

/** Worker thread: the virtual pages whose body or tree the body being rendered read. */
let virtualReads: Set<number> | undefined

/** Worker thread: the site, decoded once per build (page trees on demand). */
let site:
  | {
      key: string
      ctx: BuildCtx
      contentData: FileData[]
      virtual: SiteIndex["virtual"]
      unit: (i: number) => PageUnit
      /** Drop a decoded tree (it is decoded again if read again). */
      forget: (i: number) => void
      allFiles: FileData[]
      resources: ReturnType<typeof getStaticResourcesFromPlugins>
      treeTransforms: ReturnType<typeof collectTreeTransforms>
      layout: (pageType: string, renderedBody: boolean) => FullPageLayout
      /** A transformer processes the bodies of pages that stand for files (processVirtualPageHtml). */
      serializeBodies: boolean
    }
  | undefined

async function loadSite(cfg: BuildCtx["cfg"], shared: SharedArrayBuffer, key: string) {
  // imported here: plugins/index.ts re-exports every emitter, which the main thread's import of
  // this module (through the dispatcher) doesn't need
  const { getStaticResourcesFromPlugins } = await import("../index")
  const headLength = new DataView(shared).getFloat64(0)
  const index = v8.deserialize(Buffer.from(shared, 8, headLength)) as SiteIndex
  const base = 8 + headLength
  const decoded = new Map<number, PageUnit>()
  const unit = (i: number) => {
    let u = decoded.get(i)
    if (!u) {
      const [offset, length] = index.units[i]!
      u = v8.deserialize(Buffer.from(shared, base + offset, length)) as PageUnit
      decoded.set(i, u)
    }
    return u
  }
  // htmlAst and blocks read from the page's tree, decoded the first time they are read
  const lazy = (data: FileData, i: number) => {
    const virtual = i - index.content.length
    for (const k of LAZY_KEYS) {
      let own: { value: unknown } | undefined
      Object.defineProperty(data, k, {
        enumerable: true,
        configurable: true,
        get: () => {
          if (virtual >= 0) virtualReads?.add(virtual)
          return own ? own.value : unit(i)[k]
        },
        set: (value) => {
          own = { value }
        },
      })
    }
    return data
  }
  const contentData = index.content.map((d, i) => lazy(d, i))
  const virtualData = index.virtual.map((v, i) => lazy(v.data, index.content.length + i))

  const { hashedResourceNames, componentCssMap, extractedInlineResources, iconSprite, ...rest } =
    index.ctx
  const ctx = { ...rest, cfg, virtualPages: [] } as unknown as BuildCtx
  ctx.virtualPages = index.ctxVirtualPages.map((i) => {
    const item = [undefined, { data: virtualData[i] }] as unknown as ProcessedContent
    Object.defineProperty(item, 0, {
      enumerable: true,
      get: () => {
        virtualReads?.add(i)
        return unit(index.content.length + i).tree
      },
    })
    return item
  })
  // as in emitContent: the plugins' resources are gathered before ComponentResources runs
  const resources = getStaticResourcesFromPlugins(ctx)
  Object.assign(ctx, { hashedResourceNames, componentCssMap, extractedInlineResources, iconSprite })
  const pageTypes = [...getPageTypes(ctx)].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
  const byName = new Map(pageTypes.map((pt) => [pt.name, pt]))
  const dispatcher = cfg.plugins.emitters.find((e) => e.name === "PageTypeDispatcher")
  const opts = (dispatcher && dispatcherOptions.get(dispatcher)) ?? { defaults: {}, byPageType: {} }
  const layouts = new Map<string, FullPageLayout>()
  const layout = (name: string, renderedBody: boolean) => {
    let l = layouts.get(name)
    if (!l) {
      l = resolveLayout(byName.get(name)!, opts.defaults, opts.byPageType)
      layouts.set(name, l)
    }
    return renderedBody ? { ...l, pageBody: RenderedBody } : l
  }
  const virtualEntries = index.virtual.map((v, i) => ({
    tree: undefined,
    vfile: { data: virtualData[i] },
    vpSlug: v.vpSlug,
    fileBacked: v.fileBacked,
  })) as unknown as VirtualEntry[]
  ctx.trie = virtualEntries.some((ve) => ve.fileBacked)
    ? folderTrie(contentData, virtualEntries)
    : trieFromAllFiles(contentData)
  site = {
    key,
    ctx,
    contentData,
    virtual: index.virtual,
    unit,
    forget: (i: number) => void decoded.delete(i),
    allFiles: [...contentData, ...virtualData],
    resources,
    treeTransforms: collectTreeTransforms(ctx, pageTypes),
    layout,
    serializeBodies: (cfg.plugins.transformers ?? []).some((t) => t.virtualPageHtmlPlugins),
  }
  return site
}

/** Worker thread: render and write a chunk of pages. */
export async function renderPages(
  cfg: BuildCtx["cfg"],
  shared: SharedArrayBuffer,
  key: string,
  jobs: PageJob[],
): Promise<FilePath[]> {
  const s = site?.key === key ? site : await loadSite(cfg, shared, key)
  const written: FilePath[] = []
  for (const job of jobs) {
    if (job.virtual) {
      const v = s.virtual[job.index]!
      written.push(
        await emitPage(
          s.ctx,
          v.vpSlug,
          s.unit(s.contentData.length + job.index).tree,
          s.allFiles[s.contentData.length + job.index]!,
          s.allFiles,
          s.layout(job.pageType, v.renderedBody),
          s.resources,
          s.treeTransforms,
        ),
      )
      s.forget(s.contentData.length + job.index)
    } else {
      const data = s.contentData[job.index]!
      const tree = s.unit(job.index).tree
      written.push(
        await emitPage(
          s.ctx,
          data.slug!,
          tree,
          data,
          s.allFiles,
          s.layout(job.pageType, false),
          s.resources,
          s.treeTransforms,
        ),
      )
      // its page is written, and renderPage rendered a copy: the tree is decoded again only if
      // another page of this worker reads it (a transclusion)
      s.forget(job.index)
    }
  }
  return written
}

/** Worker thread: render virtual pages' bodies (see renderVirtualBodiesInWorkers). */
export async function renderVirtualBodies(
  cfg: BuildCtx["cfg"],
  shared: SharedArrayBuffer,
  key: string,
  indices: number[],
): Promise<[number, PrerenderedBody][]> {
  const s = site?.key === key ? site : await loadSite(cfg, shared, key)
  const cfgData = s.ctx.cfg.configuration
  return indices.map((i) => {
    const v = s.virtual[i]!
    const reads = new Set<number>()
    virtualReads = reads
    let htmlAst: HtmlRoot | undefined
    let html: string | undefined
    let failed = false
    try {
      const Body = s.layout(v.pageType ?? "", false).pageBody
      const componentData: QuartzComponentProps = {
        ctx: s.ctx,
        fileData: s.allFiles[s.contentData.length + i]!,
        externalResources: pageResources(pathToRoot(v.vpSlug), s.resources, s.ctx),
        cfg: cfgData,
        children: [],
        tree: s.unit(s.contentData.length + i).tree,
        allFiles: s.allFiles,
      }
      htmlAst = fromHtml(render(Body(componentData)), { fragment: true }) as HtmlRoot
      if (v.fileBacked && s.serializeBodies) html = toHtml(htmlAst, { allowDangerousHtml: true })
    } catch {
      failed = true
    } finally {
      virtualReads = undefined
    }
    return [i, { htmlAst, html, failed, readsEarlier: [...reads].some((j) => j < i) }]
  })
}
