import { createHash } from "crypto"
import { mkdir, readdir, readFile, writeFile } from "fs/promises"
import path from "path"
import { recordDiagnostic } from "./diagnostics"

/**
 * Offline builds (util/offline.ts) also bundle what pages load from the internet: stylesheets
 * and scripts with an `https://` URL (KaTeX's CSS, a plugin's CDN script …), and the files a
 * downloaded stylesheet refers to with `url(…)` (fonts, images, imported stylesheets). They are
 * saved in `static/offline/` and the pages point to them. Downloads are kept in
 * `.quartz-cache/offline-assets/`, so a rebuild doesn't fetch them again, and one that fails
 * (no network) leaves its URL in place with a warning.
 *
 * Scripts also load resources at runtime (the graph inserts `<script src>` for d3 and pixi.js
 * from a CDN). Complete CDN URLs of `.js` / `.css` files in the emitted scripts are bundled too,
 * and `static/offline/assets.js`, which pages load first, maps them to the local copies: a
 * `<script>` or stylesheet `<link>` with such a URL is pointed to its copy as it is inserted, and
 * loses its `integrity` (a localized stylesheet's bytes differ).
 *
 * Google Fonts are handled by the Fonts plugin, which self-hosts them in offline builds.
 */
export const OFFLINE_ASSETS_DIR = "static/offline"
export const OFFLINE_ASSETS_SCRIPT = `${OFFLINE_ASSETS_DIR}/assets.js`
const CACHE_DIR = path.join(".quartz-cache", "offline-assets")
const FETCH_TIMEOUT_MS = 30_000

/** `<link>` and `<script>` tags; their attributes are read separately (any order). */
const TAG = /<(link|script)\b([^>]*)>/g
const ATTR = (name: string) => new RegExp(`\\s${name}="([^"]*)"`)
const REMOTE = /^https?:\/\//
/** `url(…)` and `@import "…"` in CSS. */
const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/g

/** Complete CDN URLs of scripts and stylesheets, as string literals in a script. */
const CDN_URL =
  /(["'`])(https:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)\/[^"'`\s]+?\.(?:js|css))\1/g

/** The body of a `<script>` without `src`. */
const INLINE_SCRIPT = /<script\b(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g

const decodeAttr = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
const encodeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")

/** The local file name of a downloaded URL: a hash of the URL, then its own name. */
export function offlineAssetName(url: string, fallbackExt: string): string {
  const { pathname } = new URL(url)
  const base = pathname.split("/").pop() || "asset"
  const ext = path.extname(base) || fallbackExt
  const stem = path
    .basename(base, path.extname(base))
    .replace(/[^\w.-]/g, "_")
    .slice(0, 40)
  const hash = createHash("sha256").update(url).digest("hex").slice(0, 10)
  return `${hash}-${stem}${ext}`
}

/** What a tag loads from the internet and should be bundled, as [attribute, URL]. */
export function remoteResource(tag: string, attrs: string): [string, string] | undefined {
  if (tag === "script") {
    const src = attrs.match(ATTR("src"))?.[1]
    return src && REMOTE.test(src) ? ["src", src] : undefined
  }
  const href = attrs.match(ATTR("href"))?.[1]
  if (!href || !REMOTE.test(href)) return undefined
  const rel = attrs.match(ATTR("rel"))?.[1]?.toLowerCase().split(/\s+/) ?? []
  const as = attrs.match(ATTR("as"))?.[1]?.toLowerCase()
  if (rel.includes("stylesheet")) return ["href", href]
  if (rel.includes("preload") && (as === "style" || as === "script" || as === "font"))
    return ["href", href]
  return undefined
}

type Fetcher = (url: string) => Promise<Buffer>

async function fetchCached(url: string, fetcher: Fetcher): Promise<Buffer> {
  const cached = path.join(CACHE_DIR, createHash("sha256").update(url).digest("hex"))
  try {
    return await readFile(cached)
  } catch {
    const body = await fetcher(url)
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(cached, body)
    return body
  }
}

const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return Buffer.from(await res.arrayBuffer())
}

/**
 * Bundles the internet resources the pages in `output` load (see above) and points the pages to
 * them. Returns the URLs it bundled.
 */
export async function bundleOfflineAssets(
  output: string,
  fetcher: Fetcher = defaultFetcher,
): Promise<string[]> {
  const assetsDir = path.join(output, OFFLINE_ASSETS_DIR)
  // URL → its file name in static/offline, or null when it couldn't be downloaded
  const saved = new Map<string, Promise<string | null>>()

  const save = (url: string, fallbackExt: string, depth = 0): Promise<string | null> => {
    let pending = saved.get(url)
    if (!pending) {
      pending = (async () => {
        let body: Buffer
        try {
          body = await fetchCached(url, fetcher)
        } catch (err) {
          recordDiagnostic({
            severity: "warning",
            area: "offline",
            message: `Couldn't download ${url} for the offline site (${(err as Error).message}); pages keep loading it from the internet.`,
          })
          return null
        }
        const name = offlineAssetName(url, fallbackExt)
        if (name.endsWith(".css") && depth < 3) {
          body = Buffer.from(await localizeCss(body.toString("utf8"), url, depth))
        }
        await mkdir(assetsDir, { recursive: true })
        await writeFile(path.join(assetsDir, name), body)
        return name
      })()
      saved.set(url, pending)
    }
    return pending
  }

  /** A stylesheet's `url(…)` and `@import` targets, downloaded next to it. */
  const localizeCss = async (css: string, cssUrl: string, depth: number): Promise<string> => {
    const targets = new Map<string, string>()
    for (const m of css.matchAll(CSS_URL)) {
      const ref = m[2] ?? m[4]
      if (!ref || ref.startsWith("data:") || ref.startsWith("#")) continue
      let absolute: string
      try {
        absolute = new URL(ref, cssUrl).href
      } catch {
        continue
      }
      if (!REMOTE.test(absolute)) continue
      const isCss = m[4] !== undefined || /\.css(\?|$)/.test(absolute)
      const name = await save(absolute, isCss ? ".css" : "", depth + 1)
      if (name) targets.set(ref, name)
    }
    return css.replace(CSS_URL, (whole, q1: string, ref1: string, q2: string, ref2: string) => {
      const ref = ref1 ?? ref2
      const name = ref && targets.get(ref)
      if (!name) return whole
      return ref1 !== undefined ? `url(${q1}${name}${q1})` : `@import ${q2}${name}${q2}`
    })
  }

  const entries = await readdir(output, { recursive: true, withFileTypes: true })
  // CDN resources scripts load at runtime (see above)
  const runtime = new Map<string, string>()
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".js") || entry.name === "contentIndex.js") continue
    const file = path.join(entry.parentPath, entry.name)
    if (path.relative(output, file).split(path.sep).join("/").startsWith(OFFLINE_ASSETS_DIR))
      continue
    for (const m of (await readFile(file, "utf8")).matchAll(CDN_URL)) {
      const name = await save(m[2], path.extname(m[2]))
      if (name) runtime.set(m[2], `${OFFLINE_ASSETS_DIR}/${name}`)
    }
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".html")) continue
    const file = path.join(entry.parentPath, entry.name)
    const html = await readFile(file, "utf8")
    // CDN URLs in the page's inline scripts (offline, plugins' module scripts stay inline)
    for (const script of html.matchAll(INLINE_SCRIPT)) {
      for (const m of script[1].matchAll(CDN_URL)) {
        const name = await save(m[2], path.extname(m[2]))
        if (name) runtime.set(m[2], `${OFFLINE_ASSETS_DIR}/${name}`)
      }
    }
    const found: [string, string, string][] = [] // [whole tag, attribute, URL]
    for (const m of html.matchAll(TAG)) {
      const resource = remoteResource(m[1], m[2])
      if (resource) found.push([m[0], ...resource])
    }
    if (found.length === 0) continue
    const toRoot = path.relative(path.dirname(file), output).split(path.sep).join("/") || "."
    let out = html
    for (const [tag, attr, raw] of found) {
      const url = decodeAttr(raw)
      const name = await save(url, attr === "src" ? ".js" : ".css")
      if (!name) continue
      const local = `${toRoot}/${OFFLINE_ASSETS_DIR}/${name}`
      // integrity no longer matches a stylesheet whose urls were rewritten; crossorigin is moot
      const localTag = tag
        .replace(`${attr}="${raw}"`, `${attr}="${encodeAttr(local)}"`)
        .replace(/\s(integrity|crossorigin)(="[^"]*")?/gi, "")
      out = out.replace(tag, localTag)
    }
    if (out !== html) await writeFile(file, out)
  }

  await mkdir(assetsDir, { recursive: true })
  await writeFile(path.join(output, OFFLINE_ASSETS_SCRIPT), offlineAssetsRuntime(runtime))

  const bundled: string[] = []
  for (const [url, pending] of saved) if (await pending) bundled.push(url)
  return bundled
}

/**
 * `static/offline/assets.js`: CDN URL → the local copy (from the site's root), and the hook that
 * points scripts and stylesheets inserted with such a URL to their copy.
 */
export function offlineAssetsRuntime(map: ReadonlyMap<string, string>): string {
  return `(() => {
  // for plugins: this page was built with --offline (opened from disk, maybe without a network)
  window.quartzOffline = true
  const assets = ${JSON.stringify(Object.fromEntries(map)).replace(/</g, "\\u003c")}
  if (Object.keys(assets).length === 0) return
  const root = new URL("../../", document.currentScript.src)
  const local = (el) => {
    const attr = el instanceof HTMLScriptElement ? "src" : el instanceof HTMLLinkElement ? "href" : null
    const file = attr && assets[el.getAttribute(attr)]
    if (!file) return
    el.setAttribute(attr, new URL(file, root).href)
    el.removeAttribute("integrity")
    el.removeAttribute("crossorigin")
  }
  const fix = (nodes) => {
    for (const node of nodes) if (node instanceof Element) local(node)
    return nodes
  }
  const wrap = (proto, name, pick) => {
    const original = proto[name]
    proto[name] = function (...args) {
      fix(pick(args))
      return original.apply(this, args)
    }
  }
  wrap(Node.prototype, "appendChild", (a) => [a[0]])
  wrap(Node.prototype, "insertBefore", (a) => [a[0]])
  wrap(Node.prototype, "replaceChild", (a) => [a[0]])
  for (const name of ["append", "prepend", "before", "after", "replaceWith"]) {
    wrap(Element.prototype, name, (a) => a)
  }
})()
`
}
