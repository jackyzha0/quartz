import { readdir, readFile, writeFile } from "fs/promises"
import path from "path"
import { options, type VNode } from "preact"
import { FullSlug } from "./path"

/**
 * Offline builds (`quartz build --offline`): a site that works opened straight from disk
 * (`file://`), without a server. A browser there opens files as they are named, and blocks
 * `fetch()` and module scripts loaded from files, so an offline build
 *
 * - links to `.html` files (`notes/a` → `notes/a.html`, `folder/` → `folder/index.html`): in
 *   pages as they render (this module), and in links scripts create (`offlineLinksScript`);
 * - loads its scripts as classic scripts, keeps plugins' module scripts inline, and loads the
 *   content index with a `<script>` instead of `fetch()` (`static/contentIndex.js`);
 * - turns off SPA navigation, popovers and prefetching, which fetch pages;
 * - draws icons inline rather than from the shared icon file.
 */
export function isOffline(argv: { offline?: boolean } | undefined): boolean {
  return argv?.offline === true
}

/** The global the offline content index (`static/contentIndex.js`) sets. */
export const OFFLINE_CONTENT_INDEX_GLOBAL = "__quartzContentIndex"

const SCHEME = /^[a-zA-Z][a-zA-Z\d+.-]*:/

/**
 * The link to a page's file: `href` (relative to the page `from`) with `.html` added, or
 * `index.html` for a folder. Unchanged for anchors, URLs with a scheme, root-relative and
 * protocol-relative links, and links to files (a last segment with an extension that isn't a
 * page's slug).
 */
export function offlineHref(href: string, from: FullSlug, slugs: ReadonlySet<string>): string {
  if (href === "" || href.startsWith("#") || href.startsWith("/") || SCHEME.test(href)) return href
  const cut = href.search(/[?#]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const rest = cut === -1 ? "" : href.slice(cut)
  if (path === "") return href
  if (path.endsWith("/")) return `${path}index.html${rest}`
  const last = path.slice(path.lastIndexOf("/") + 1)
  if (last === "." || last === "..") return `${path}/index.html${rest}`
  if (last.endsWith(".html")) return href
  const target = resolve(from, path)
  if (slugs.has(target)) return `${path}.html${rest}`
  if (slugs.has(`${target}/index`)) return `${path}/index.html${rest}`
  // a page Quartz makes without a source file (tag pages …) has no dot in its last segment;
  // anything else with an extension is a file
  return /\.[A-Za-z\d]+$/.test(last) ? href : `${path}.html${rest}`
}

/** `path` (relative to the page `from`) as a slug, decoded. */
function resolve(from: FullSlug, path: string): string {
  const parts = from.split("/").slice(0, -1)
  for (const segment of path.split("/")) {
    if (segment === "..") parts.pop()
    else if (segment !== "." && segment !== "") parts.push(segment)
  }
  try {
    return decodeURI(parts.join("/"))
  } catch {
    return parts.join("/")
  }
}

// The page being rendered offline. Rendering is synchronous, so this is set only for the
// duration of one render.
let active: { from: FullSlug; slugs: ReadonlySet<string> } | undefined
const slugSets = new WeakMap<object, { count: number; slugs: ReadonlySet<string> }>()

/**
 * Every page's slug: the source pages' and the virtual pages' (tag and folder pages …), whose
 * files a link has to name (`tags/a` may be `tags/a/index.html`). Read without touching a virtual
 * page's tree (item 0), which a render thread decodes only on demand.
 */
export function pageSlugs(ctx: {
  allSlugs: readonly string[]
  virtualPages: ReadonlyArray<readonly [unknown, { data: { slug?: string } }]>
}): ReadonlySet<string> {
  const count = ctx.allSlugs.length + ctx.virtualPages.length
  const known = slugSets.get(ctx.allSlugs)
  if (known && known.count === count) return known.slugs
  const slugs = new Set<string>(ctx.allSlugs)
  for (const page of ctx.virtualPages) {
    const slug = page[1]?.data?.slug
    if (slug) slugs.add(slug)
  }
  slugSets.set(ctx.allSlugs, { count, slugs })
  return slugs
}

const previousVnodeHook = options.vnode
options.vnode = (vnode: VNode) => {
  if (active && vnode.type === "a") {
    const props = vnode.props as Record<string, unknown>
    if (typeof props.href === "string")
      props.href = offlineHref(props.href, active.from, active.slugs)
  }
  previousVnodeHook?.(vnode)
}

/** Runs `fn` (a synchronous render of the page `slug`) with its links pointing to `.html` files. */
export function withOfflineLinks<T>(
  offline: boolean,
  slug: FullSlug,
  slugs: ReadonlySet<string>,
  fn: () => T,
): T {
  if (!offline) return fn()
  const outer = active
  active = { from: slug, slugs }
  try {
    return fn()
  } finally {
    active = outer
  }
}

/** A redirect page (alias, moved page): small, with a refresh. */
const REDIRECT = 'http-equiv="refresh"'
const REDIRECT_URLS = [
  /(<link rel="canonical" href=")([^"]*)(")/g,
  /(location\.replace\()("(?:[^"\\]|\\.)*")()/g,
  /(content="\d+; ?url=)([^"]*)(")/g,
]

/**
 * Points the redirect pages in `output` to `.html` files. Emitters write them as finished files
 * (alias-redirects writes its own), so this runs over the output after an offline build.
 */
export async function rewriteOfflineRedirects(
  output: string,
  allSlugs: readonly string[],
): Promise<number> {
  const slugs = new Set(allSlugs)
  let rewritten = 0
  const entries = await readdir(output, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".html")) continue
    const file = path.join(entry.parentPath, entry.name)
    const html = await readFile(file, "utf8")
    if (html.length > 4096 || !html.includes(REDIRECT)) continue
    const from = path.relative(output, file).split(path.sep).join("/").slice(0, -".html".length)
    const fix = (href: string) => offlineHref(href, from as FullSlug, slugs)
    let out = html
    for (const pattern of REDIRECT_URLS) {
      out = out.replace(pattern, (_m, before: string, url: string, after: string) =>
        url.startsWith('"')
          ? `${before}${JSON.stringify(fix(JSON.parse(url) as string)).replace(/</g, "\\u003c")}${after}`
          : `${before}${fix(url)}${after}`,
      )
    }
    if (out !== html) {
      await writeFile(file, out)
      rewritten++
    }
  }
  return rewritten
}

/**
 * The client side of offline links, for links scripts create (the explorer, search results, the
 * graph's navigation): a click on a link to a page without `.html`, and `spaNavigate`, go to the
 * page's file. Pages are recognized by the content index once it has loaded, else by a last
 * segment without a dot.
 */
export const offlineLinksScript = `
const siteRoot = () => {
  const depth = (document.body.dataset.slug || "").split("/").length - 1
  return new URL(depth > 0 ? "../".repeat(depth) : "./", location.href)
}
const pageFile = (href) => {
  const root = siteRoot()
  let url = new URL(href, location.href)
  if (url.protocol !== "file:") return url.href
  if (!url.pathname.startsWith(root.pathname)) {
    // a root-absolute site path (base path + slug, as scripts build them): on disk "/" is the
    // disk's root, so it is mapped onto the site's folder
    const base = document.body.dataset.basepath || ""
    let path = url.pathname
    if (base && (path === base || path.startsWith(base + "/"))) path = path.slice(base.length)
    while (path.startsWith("/")) path = path.slice(1)
    const onDisk = new URL(path, root)
    onDisk.search = url.search
    onDisk.hash = url.hash
    url = onDisk
  }
  if (url.pathname.endsWith(".html")) return url.href
  if (url.pathname.endsWith("/")) { url.pathname += "index.html"; return url.href }
  let slug = url.pathname.slice(root.pathname.length)
  try { slug = decodeURI(slug) } catch {}
  const index = window.${OFFLINE_CONTENT_INDEX_GLOBAL}
  const last = url.pathname.slice(url.pathname.lastIndexOf("/") + 1)
  if (index && index[slug + "/index"]) url.pathname += "/index.html"
  else if ((index && index[slug]) || !last.includes(".")) url.pathname += ".html"
  return url.href
}
const isPageLink = (href) =>
  href && !href.startsWith("#") && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) && !href.startsWith("//")
// links scripts add (the explorer's, search results …) point to the page's file at once, so that
// opening one in a new tab or copying it works too
const fixLinks = (root) => {
  const links = root.matches?.("a[href]") ? [root] : root.querySelectorAll?.("a[href]") ?? []
  for (const a of links) {
    const href = a.getAttribute("href")
    if (!isPageLink(href)) continue
    const file = pageFile(href)
    if (file !== a.href) a.setAttribute("href", file)
  }
}
new MutationObserver((records) => {
  for (const r of records) for (const node of r.addedNodes) if (node.nodeType === 1) fixLinks(node)
}).observe(document.documentElement, { childList: true, subtree: true })
document.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null
  if (!a || a.target === "_blank") return
  const href = a.getAttribute("href")
  if (!href || href.startsWith("#") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return
  a.href = pageFile(href)
}, true)
window.spaNavigate = (url) => window.location.assign(pageFile(url))
`
