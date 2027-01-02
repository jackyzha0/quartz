import { render } from "preact-render-to-string"
import { QuartzComponent, QuartzComponentProps } from "./types"
import BodyConstructor from "./Body"
import {
  CSSResource,
  JSResource,
  JSResourceToScriptElement,
  StaticResources,
} from "../util/resources"
import { FullSlug, RelativeURL, joinSegments, normalizeHastElement } from "../util/path"
import { clone } from "../util/clone"
import { Root, Element, ElementContent } from "hast"
import { GlobalConfiguration } from "../cfg"
import { defaultTranslation, i18n, TRANSLATIONS, ValidLocale } from "../i18n"
import { styleText } from "util"
import { resolveFrame } from "./frames"
import type { TreeTransform } from "../plugins/types"
import type { BuildCtx } from "../util/ctx"
import { READ_LATER_LIMIT } from "./scripts/readLaterStorage"
import { READING_TRAIL_LIMIT } from "./scripts/readingTrailStorage"
import { formatBasesDatesInHtml } from "../util/basesDates"

interface RenderComponents {
  head: QuartzComponent
  header: QuartzComponent[]
  beforeBody: QuartzComponent[]
  pageBody: QuartzComponent
  afterBody: QuartzComponent[]
  left: QuartzComponent[]
  right: QuartzComponent[]
  footer: QuartzComponent[]
  frame?: string
}

const headerRegex = new RegExp(/h[1-6]/)

export function resolvePageLocale(language: unknown, fallback: ValidLocale): ValidLocale {
  if (typeof language !== "string") return fallback
  if (Object.hasOwn(TRANSLATIONS, language)) return language as ValidLocale

  const normalized = language.toLowerCase()
  if (fallback.toLowerCase().startsWith(`${normalized}-`)) return fallback

  return (
    (Object.keys(TRANSLATIONS).find((locale) => {
      const candidate = locale.toLowerCase()
      return candidate === normalized || candidate.startsWith(`${normalized}-`)
    }) as ValidLocale | undefined) ?? fallback
  )
}

export function readLaterTriggerLabels(
  trigger: (variables: { count: number }) => string,
): readonly string[] {
  return Array.from({ length: READ_LATER_LIMIT + 1 }, (_, count) => trigger({ count }))
}

export function readingTrailTriggerLabels(
  trigger: (variables: { count: number }) => string,
): readonly string[] {
  return Array.from({ length: READING_TRAIL_LIMIT + 1 }, (_, count) => trigger({ count }))
}

export function pageResources(
  baseDir: FullSlug | RelativeURL,
  staticResources: StaticResources,
  ctx?: BuildCtx,
): StaticResources {
  const hashedNames = ctx?.hashedResourceNames
  const cssFile = hashedNames?.["index.css"] ?? "index.css"
  const prescriptFile = hashedNames?.["prescript.js"] ?? "prescript.js"
  const postscriptFile = hashedNames?.["postscript.js"] ?? "postscript.js"

  const componentCssResources: CSSResource[] = []
  if (ctx?.componentCssMap) {
    const seen = new Set<string>()
    for (const filename of ctx.componentCssMap.values()) {
      if (seen.has(filename)) continue
      seen.add(filename)
      componentCssResources.push({ content: joinSegments(baseDir, filename) })
    }
  }

  const extracted = ctx?.extractedInlineResources
  const resolvedCss: CSSResource[] = staticResources.css.map((resource) => {
    if (!(resource.inline ?? false) || !extracted) return resource
    const filename = extracted.get(resource.content)
    if (!filename) return resource
    return { content: joinSegments(baseDir, filename) }
  })

  const resolvedJs: JSResource[] = staticResources.js.map((resource) => {
    if (resource.contentType !== "inline" || !extracted) return resource
    const filename = extracted.get(resource.script)
    if (!filename) return resource
    return {
      src: joinSegments(baseDir, filename),
      loadTime: resource.loadTime,
      contentType: "external" as const,
      moduleType: resource.moduleType,
      spaPreserve: resource.spaPreserve,
    }
  })

  const contentIndexPath = joinSegments(baseDir, "static/contentIndex.json")
  const contentIndexScript = `const fetchData = fetch("${contentIndexPath}").then(data => data.json())`

  const resources: StaticResources = {
    css: [
      {
        content: joinSegments(baseDir, cssFile),
      },
      ...componentCssResources,
      ...resolvedCss,
    ],
    js: [
      {
        src: joinSegments(baseDir, prescriptFile),
        loadTime: "beforeDOMReady",
        contentType: "external",
      },
      {
        loadTime: "beforeDOMReady",
        contentType: "inline",
        spaPreserve: true,
        script: contentIndexScript,
      },
      ...resolvedJs,
    ],
    additionalHead: staticResources.additionalHead,
  }

  resources.js.push({
    src: joinSegments(baseDir, postscriptFile),
    loadTime: "afterDOMReady",
    moduleType: "module",
    contentType: "external",
  })

  return resources
}

/** @internal Exported for testing only. */
export function renderTranscludes(
  root: Root,
  cfg: GlobalConfiguration,
  slug: FullSlug,
  componentData: QuartzComponentProps,
  visited: Set<FullSlug>,
) {
  // Walk the tree manually instead of using visit() so we can track the
  // ancestor chain for cycle detection. visit() runs the callback before
  // descending into replaced children, so a Set-based guard there falsely
  // rejects sibling transclusions of the same target.
  function walk(node: Element | Root) {
    const children = (node as Root).children ?? []
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (child?.type !== "element") continue
      const el = child as Element

      if (el.tagName !== "blockquote") {
        walk(el)
        continue
      }

      const classNames = (el.properties?.className ?? []) as string[]
      if (!classNames.includes("transclude")) {
        walk(el)
        continue
      }

      const inner = el.children[0] as Element
      const transcludeTarget = (inner.properties["data-slug"] ?? slug) as FullSlug
      if (visited.has(transcludeTarget)) {
        console.warn(
          styleText(
            "yellow",
            `Warning: Skipping circular transclusion: ${slug} -> ${transcludeTarget}`,
          ),
        )
        el.children = [
          {
            type: "element",
            tagName: "p",
            properties: { style: "color: var(--secondary);" },
            children: [
              {
                type: "text",
                value: `Circular transclusion detected: ${transcludeTarget}`,
              },
            ],
          },
        ]
        continue
      }

      visited.add(transcludeTarget)

      let page = componentData.allFiles.find((f) => f.slug === transcludeTarget)
      if (!page) {
        const dotIdx = transcludeTarget.lastIndexOf(".")
        const slashIdx = transcludeTarget.lastIndexOf("/")
        if (dotIdx > slashIdx + 1) {
          const stripped = transcludeTarget.slice(0, dotIdx) as FullSlug
          page = componentData.allFiles.findLast((f) => f.slug === stripped)
        }
      }
      if (!page) {
        visited.delete(transcludeTarget)
        continue
      }

      let blockRef = el.properties.dataBlock as string | undefined
      if (blockRef?.startsWith("#^")) {
        // block transclude
        blockRef = blockRef.slice("#^".length)
        let blockNode = page.blocks?.[blockRef]
        if (blockNode) {
          if (blockNode.tagName === "li") {
            blockNode = {
              type: "element",
              tagName: "ul",
              properties: {},
              children: [blockNode],
            }
          }

          el.children = [
            normalizeHastElement(blockNode, slug, transcludeTarget),
            {
              type: "element",
              tagName: "a",
              properties: {
                href: inner.properties?.href,
                class: ["internal", "internal-link", "transclude-src"],
              },
              children: [
                { type: "text", value: i18n(cfg.locale).components.transcludes.linkToOriginal },
              ],
            },
          ]
        }
      } else if (blockRef?.startsWith("#") && page.htmlAst) {
        // header transclude
        blockRef = blockRef.slice(1)
        let startIdx = undefined
        let startDepth = undefined
        let endIdx = undefined
        for (const [i, htmlEl] of page.htmlAst.children.entries()) {
          if (!(htmlEl.type === "element" && htmlEl.tagName.match(headerRegex))) continue
          const depth = Number(htmlEl.tagName.substring(1))

          if (startIdx === undefined || startDepth === undefined) {
            if (htmlEl.properties?.id === blockRef) {
              startIdx = i
              startDepth = depth
            }
          } else if (depth <= startDepth) {
            endIdx = i
            break
          }
        }

        if (startIdx === undefined) {
          visited.delete(transcludeTarget)
          continue
        }

        el.children = [
          ...(page.htmlAst.children.slice(startIdx, endIdx) as ElementContent[]).map((c) =>
            normalizeHastElement(c as Element, slug, transcludeTarget),
          ),
          {
            type: "element",
            tagName: "a",
            properties: {
              href: inner.properties?.href,
              class: ["internal", "internal-link", "transclude-src"],
            },
            children: [
              { type: "text", value: i18n(cfg.locale).components.transcludes.linkToOriginal },
            ],
          },
        ]
      } else if (page.htmlAst) {
        // page transclude
        el.children = [
          {
            type: "element",
            tagName: "h1",
            properties: {},
            children: [
              {
                type: "text",
                value:
                  page.frontmatter?.title ??
                  i18n(cfg.locale).components.transcludes.transcludeOf({
                    targetSlug: page.slug!,
                  }),
              },
            ],
          },
          ...(page.htmlAst.children as ElementContent[]).map((c) =>
            normalizeHastElement(c as Element, slug, transcludeTarget),
          ),
          {
            type: "element",
            tagName: "a",
            properties: {
              href: inner.properties?.href,
              class: ["internal", "internal-link", "transclude-src"],
            },
            children: [
              { type: "text", value: i18n(cfg.locale).components.transcludes.linkToOriginal },
            ],
          },
        ]
      }

      // Recurse into the replaced children to resolve nested transclusions,
      // then remove from visited so sibling embeds of the same target work.
      walk(el)
      visited.delete(transcludeTarget)
    }
  }

  walk(root)
}

export function renderPage(
  cfg: GlobalConfiguration,
  slug: FullSlug,
  componentData: QuartzComponentProps,
  components: RenderComponents,
  pageResources: StaticResources,
  treeTransforms?: TreeTransform[],
): string {
  // make a deep copy of the tree so we don't remove the transclusion references
  // for the file cached in contentMap in build.ts
  const root = clone(componentData.tree) as Root
  const visited = new Set<FullSlug>([slug])
  renderTranscludes(root, cfg, slug, componentData, visited)

  // Run plugin-provided tree transforms (e.g. resolving inline bases codeblocks)
  if (treeTransforms) {
    for (const transform of treeTransforms) {
      transform(root, slug, componentData)
    }
  }

  // set componentData.tree to the edited html that has transclusions rendered
  componentData.tree = root

  const {
    head: Head,
    header,
    beforeBody,
    pageBody: Content,
    afterBody,
    left,
    right,
    footer,
    frame: frameName,
  } = components
  const Body = BodyConstructor()
  const frame = resolveFrame(frameName)

  const lang = componentData.fileData.frontmatter?.lang ?? cfg.locale?.split("-")[0] ?? "en"
  const direction = i18n(cfg.locale).direction ?? "ltr"
  const pageLocale = resolvePageLocale(lang, cfg.locale)
  const fallbackHeadingPermalink = TRANSLATIONS[defaultTranslation].components.headingPermalink
  const headingPermalink = i18n(pageLocale).components.headingPermalink ?? fallbackHeadingPermalink
  const fallbackQuoteLink = TRANSLATIONS[defaultTranslation].components.quoteLink
  const quoteLink = i18n(pageLocale).components.quoteLink ?? fallbackQuoteLink
  const fallbackReadLater = TRANSLATIONS[defaultTranslation].components.readLater
  const readLater = i18n(pageLocale).components.readLater ?? fallbackReadLater
  const fallbackResumeReading = TRANSLATIONS[defaultTranslation].components.resumeReading
  const resumeReading = i18n(pageLocale).components.resumeReading ?? fallbackResumeReading
  const fallbackRandomWander = TRANSLATIONS[defaultTranslation].components.randomWander
  const randomWander = i18n(pageLocale).components.randomWander ?? fallbackRandomWander
  const fallbackLocalLinkWander = TRANSLATIONS[defaultTranslation].components.localLinkWander
  const localLinkWander = i18n(pageLocale).components.localLinkWander ?? fallbackLocalLinkWander
  const fallbackNoteShare = TRANSLATIONS[defaultTranslation].components.noteShare
  const noteShare = i18n(pageLocale).components.noteShare ?? fallbackNoteShare
  const fallbackSearch = TRANSLATIONS[defaultTranslation].components.search
  const searchI18n = i18n(pageLocale).components.search
  const searchNoResults = searchI18n.noResults ?? fallbackSearch.noResults ?? "No results."
  const searchNoResultsHint =
    searchI18n.noResultsHint ?? fallbackSearch.noResultsHint ?? "Try another search term?"
  const searchResultList = searchI18n.resultList ?? fallbackSearch.resultList ?? "Search results"
  const searchResultShown =
    searchI18n.resultShown ?? fallbackSearch.resultShown ?? "Showing {count} result"
  const searchResultsShown =
    searchI18n.resultsShown ?? fallbackSearch.resultsShown ?? "Showing {count} results"
  const fallbackWideContentScroll = TRANSLATIONS[defaultTranslation].components.wideContentScroll
  const wideContentScroll =
    i18n(pageLocale).components.wideContentScroll ?? fallbackWideContentScroll
  const fallbackTableMarkdown = TRANSLATIONS[defaultTranslation].components.tableMarkdown
  const tableMarkdown = i18n(pageLocale).components.tableMarkdown ?? fallbackTableMarkdown
  const fallbackCodeFolding = TRANSLATIONS[defaultTranslation].components.codeFolding
  const codeFolding = i18n(pageLocale).components.codeFolding ?? fallbackCodeFolding
  const fallbackReadingComfort = TRANSLATIONS[defaultTranslation].components.readingComfort
  const readingComfort = i18n(pageLocale).components.readingComfort ?? fallbackReadingComfort
  const fallbackReadingTrail = TRANSLATIONS[defaultTranslation].components.readingTrail
  const readingTrail = i18n(pageLocale).components.readingTrail ?? fallbackReadingTrail
  // During local dev (--serve), the dev server serves from root without the
  // baseUrl subpath, so basePath must be empty to avoid broken links.
  const basePath =
    componentData.ctx.argv.serve || !cfg.baseUrl
      ? ""
      : new URL(`https://${cfg.baseUrl}`).pathname.replace(/\/$/, "")
  const doc = (
    <html lang={lang} dir={direction}>
      <Head {...componentData} />
      <body
        data-slug={slug}
        data-basepath={basePath}
        data-heading-permalink-label={headingPermalink.title}
        data-heading-permalink-copied-title={headingPermalink.copiedTitle}
        data-heading-permalink-copied-label={headingPermalink.copiedLabel}
        data-quote-link-title={quoteLink.title}
        data-quote-link-copied={quoteLink.copied}
        data-quote-link-failed={quoteLink.failed}
        data-quote-link-open={quoteLink.open}
        data-read-later-title={readLater.title}
        data-read-later-trigger={JSON.stringify(readLaterTriggerLabels(readLater.trigger))}
        data-read-later-save={readLater.save}
        data-read-later-remove-current={readLater.removeCurrent}
        data-read-later-remove-item={readLater.removeItem({ title: "{title}" })}
        data-read-later-close={readLater.close}
        data-read-later-empty={readLater.empty}
        data-read-later-saved={readLater.saved}
        data-read-later-removed={readLater.removed}
        data-read-later-failed={readLater.failed}
        data-read-later-export={readLater.exportList}
        data-read-later-exported={readLater.exported}
        data-read-later-export-failed={readLater.exportFailed}
        data-resume-reading-continue={resumeReading.continueFrom}
        data-resume-reading-dismiss={resumeReading.dismiss}
        data-resume-reading-region={resumeReading.region}
        data-random-wander-label={randomWander.title}
        data-local-link-wander-label={localLinkWander.title}
        data-note-share-title={noteShare.title}
        data-note-share-shared={noteShare.shared}
        data-note-share-copied={noteShare.copied}
        data-note-share-failed={noteShare.failed}
        data-note-share-copy-markdown={noteShare.copyMarkdown}
        data-note-share-markdown-copied={noteShare.markdownCopied}
        data-note-share-markdown-failed={noteShare.markdownFailed}
        data-reading-trail-title={readingTrail.title}
        data-reading-trail-trigger={JSON.stringify(readingTrailTriggerLabels(readingTrail.trigger))}
        data-reading-trail-close={readingTrail.close}
        data-reading-trail-clear={readingTrail.clear}
        data-reading-trail-empty={readingTrail.empty}
        data-reading-trail-cleared={readingTrail.cleared}
        data-reading-trail-failed={readingTrail.failed}
        data-search-no-results={searchNoResults}
        data-search-no-results-hint={searchNoResultsHint}
        data-search-result-list={searchResultList}
        data-search-result-shown={searchResultShown}
        data-search-results-shown={searchResultsShown}
        data-wide-content-table={wideContentScroll.table}
        data-wide-content-code={wideContentScroll.code}
        data-table-markdown-title={tableMarkdown.title}
        data-table-markdown-copied={tableMarkdown.copied}
        data-table-markdown-failed={tableMarkdown.failed}
        data-code-folding-expand={codeFolding.expand}
        data-code-folding-collapse={codeFolding.collapse}
        data-reading-comfort-title={readingComfort.title}
        data-reading-comfort-smaller={readingComfort.smaller}
        data-reading-comfort-reset={readingComfort.reset}
        data-reading-comfort-larger={readingComfort.larger}
        data-reading-comfort-value={readingComfort.value}
        data-reading-comfort-failed={readingComfort.failed}
      >
        {frame.css && <style dangerouslySetInnerHTML={{ __html: frame.css }} />}
        <div id="quartz-root" class="page" data-frame={frame.name}>
          <Body {...componentData}>
            {[
              frame.render({
                componentData,
                head: Head,
                header,
                beforeBody,
                pageBody: Content,
                afterBody,
                left,
                right,
                footer,
              }),
            ]}
          </Body>
        </div>
      </body>
      {pageResources.js
        .filter((resource) => resource.loadTime === "afterDOMReady")
        .map((res) => JSResourceToScriptElement(res, true))}
    </html>
  )

  return formatBasesDatesInHtml("<!DOCTYPE html>\n" + render(doc))
}
