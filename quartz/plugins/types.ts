import type { IncomingMessage, ServerResponse } from "node:http"
import { PluggableList } from "unified"
import { StaticResources } from "../util/resources"
import { ProcessedContent, QuartzPluginData } from "./vfile"
import {
  QuartzComponent,
  QuartzComponentConstructor,
  QuartzComponentProps,
} from "../components/types"
import { FilePath, FullSlug, SimpleSlug } from "../util/path"
import { BuildCtx } from "../util/ctx"
import { GlobalConfiguration } from "../cfg"
import { VFile } from "vfile"
import { Root } from "hast"

export interface PluginTypes {
  transformers: QuartzTransformerPluginInstance[]
  filters: QuartzFilterPluginInstance[]
  emitters: QuartzEmitterPluginInstance[]
  pageTypes?: PageTypePluginEntry[]
}

type OptionType = object | undefined
type ExternalResourcesFn = (ctx: BuildCtx) => Partial<StaticResources> | undefined

/** One page's entry in `static/contentIndex.json` (built-in content index). */
export type ContentDetails = {
  slug: FullSlug
  filePath: FilePath
  title: string
  links: SimpleSlug[]
  tags: string[]
  content: string
  richContent?: string
  /**
   * The page's date (see `defaultDateType`). Written to contentIndex.json as an ISO 8601
   * string, and only for pages that have a date.
   */
  date?: Date
  /** RSS / sitemap only — not written to contentIndex.json. */
  description?: string
  /** Fields added by plugins through `extendContentIndex`. */
  [extra: string]: unknown
}

/**
 * Optional hook available on every plugin instance: return extra JSON-serialisable fields for a
 * page's entry in `static/contentIndex.json`. Core fields cannot be overridden.
 * See quartz/plugins/builtins/contentIndex.ts.
 */
export type ContentIndexExtension = (args: {
  ctx: BuildCtx
  fileData: QuartzPluginData
  entry: Readonly<ContentDetails>
}) => Record<string, unknown> | undefined | void

interface PluginHooks {
  extendContentIndex?: ContentIndexExtension
}
export type QuartzTransformerPlugin<Options extends OptionType = undefined> = (
  opts?: Options,
) => QuartzTransformerPluginInstance
export type QuartzTransformerPluginInstance = PluginHooks & {
  name: string
  textTransform?: (ctx: BuildCtx, src: string) => string
  markdownPlugins?: (ctx: BuildCtx) => PluggableList
  htmlPlugins?: (ctx: BuildCtx) => PluggableList
  /**
   * rehype plugins for the pages that page types render from files (`.base`, `.canvas`, …).
   * Those pages are rendered at emit time and never pass through `htmlPlugins`; these plugins
   * run on each one's rendered body (with the page's vfile, so `file.data.frontmatter` and
   * `file.data.referencedBy` are available) after the site's filters published it, and the page
   * shows the resulting tree. `content` is the published content. Quartz 5.1+.
   */
  virtualPageHtmlPlugins?: (ctx: BuildCtx, content: ProcessedContent[]) => PluggableList
  /**
   * Transforms of a page's content tree when the page is rendered, when the content of other
   * pages (and allFiles) is available. `before` runs before transclusions are inlined and page
   * types' `treeTransforms` run (e.g. bases are filled in), `after` runs on the finished content.
   * E.g. encrypted-pages swaps its page's content in `before` and encrypts the finished content in
   * `after`. Each transform gets the page's own tree (a copy), slug and component data.
   * Quartz 5.2+.
   */
  renderTransforms?: (ctx: BuildCtx) => RenderTransforms
  externalResources?: ExternalResourcesFn
}

/** A transformer's render-time transforms (see `renderTransforms`). */
export interface RenderTransforms {
  before?: TreeTransform[]
  after?: TreeTransform[]
}

/**
 * The transforms renderPage runs on a page's content, in order: the transformers' `before`, then
 * (after transclusions are inlined) the page types' `treeTransforms`, then the transformers'
 * `after`.
 */
export interface PageTreeTransforms {
  before: TreeTransform[]
  treeTransforms: TreeTransform[]
  after: TreeTransform[]
}

export type QuartzFilterPlugin<Options extends OptionType = undefined> = (
  opts?: Options,
) => QuartzFilterPluginInstance
export type QuartzFilterPluginInstance = PluginHooks & {
  name: string
  shouldPublish(ctx: BuildCtx, content: ProcessedContent): boolean
}

export type ChangeEvent = {
  type: "add" | "change" | "delete"
  path: FilePath
  file?: VFile
}

export type QuartzEmitterPlugin<Options extends OptionType = undefined> = (
  opts?: Options,
) => QuartzEmitterPluginInstance
/**
 * A route a plugin adds to the dev server (`quartz build --serve`). The path is relative to the
 * site's base directory and must start with `/__`, so it can't shadow a page.
 */
export type ServerRoute = {
  method: "GET" | "POST"
  path: `/__${string}`
  handler: (req: IncomingMessage, res: ServerResponse, ctx: BuildCtx) => Promise<void>
}

export type QuartzEmitterPluginInstance = PluginHooks & {
  name: string
  emit: (
    ctx: BuildCtx,
    content: ProcessedContent[],
    resources: StaticResources,
  ) => Promise<FilePath[]> | AsyncGenerator<FilePath>
  partialEmit?: (
    ctx: BuildCtx,
    content: ProcessedContent[],
    resources: StaticResources,
    changeEvents: ChangeEvent[],
  ) => Promise<FilePath[]> | AsyncGenerator<FilePath> | null
  /**
   * Returns the components (if any) that are used in rendering the page.
   * This helps Quartz optimize the page by only including necessary resources
   * for components that are actually used.
   */
  getQuartzComponents?: (ctx: BuildCtx) => QuartzComponent[]
  /**
   * Dev server only (`--serve`): HTTP routes this plugin handles before the static files are
   * served. Never called for a production build.
   */
  serverRoutes?: (ctx: BuildCtx) => ServerRoute[]
  externalResources?: ExternalResourcesFn
}

// ============================================================================
// PageType Plugin Types
// ============================================================================

export type PageMatcher = (args: {
  slug: string
  fileData: QuartzPluginData
  cfg: GlobalConfiguration
  [key: string]: unknown
}) => boolean

export interface VirtualPage {
  slug: string
  title: string
  data: Partial<QuartzPluginData> & Record<string, unknown>
}

export type PageGenerator = (args: {
  content: ProcessedContent[]
  cfg: GlobalConfiguration
  ctx: BuildCtx
  [key: string]: unknown
}) => VirtualPage[] | Promise<VirtualPage[]>

/** A function that mutates a HAST tree at render time, when allFiles is available. */
export type TreeTransform = (
  root: Root,
  slug: FullSlug,
  componentData: QuartzComponentProps,
) => void

export type QuartzPageTypePlugin<Options extends OptionType = undefined> = (
  opts?: Options,
) => QuartzPageTypePluginInstance

export interface QuartzPageTypePluginInstance extends PluginHooks {
  name: string
  priority?: number
  fileExtensions?: string[]
  match: PageMatcher
  generate?: PageGenerator
  layout: string
  /** Optional page frame name (e.g. "default", "full-width", "minimal"). Defaults to "default". */
  frame?: string
  body: QuartzComponentConstructor
  /** Optional render-time HAST tree transforms (e.g. resolving inline codeblocks). */
  treeTransforms?: (ctx: BuildCtx) => TreeTransform[]
}

// Structural supertype accepted in plugin configuration arrays.
// Community plugins use a differently-branded FullSlug in their PageMatcher,
// making them incompatible with the internal PageMatcher under strict
// function-parameter contravariance. This wider entry type avoids forcing
// casts in quartz.ts while the dispatcher safely calls match/generate
// with the correct arguments at runtime.
export interface PageTypePluginEntry {
  name: string
  priority?: number
  fileExtensions?: string[]
  match: (...args: never[]) => boolean
  generate?: (...args: never[]) => VirtualPage[] | Promise<VirtualPage[]>
  layout: string
  /** Optional page frame name (e.g. "default", "full-width", "minimal"). Defaults to "default". */
  frame?: string
  body: QuartzComponentConstructor
  treeTransforms?: (...args: never[]) => TreeTransform[]
}
