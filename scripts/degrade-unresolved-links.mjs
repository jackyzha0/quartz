import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fromHtml } from "hast-util-from-html"

export const UNPUBLISHED_LINK_CLASS = "unpublished-link"
export const UNPUBLISHED_LINK_TITLE = "该关联笔记暂未公开"

const SITE_ORIGIN = "https://garden.oldwinter.top"
const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+\-.]*:/
const VAULT_ROOT_PREFIX_RE =
  /^(?:atlas|spaces|sources|calendar|cards|extras|_system|private|4-archive|daily(?:[ _-]+notes)?|🍀[ -]花园导览)\//iu

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
}

function unescapeHtml(value) {
  return value
    .replaceAll("&#039;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&")
}

function normalizePosixPath(value) {
  return value.normalize("NFC").replaceAll("\\", "/").replace(/^\/+/, "")
}

function normalizeForPathMatch(value) {
  return value
    .normalize("NFKC")
    .replaceAll("\\", "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.md$/i, "")
    .replace(/\s+/g, "-")
    .toLowerCase()
}

export function collectEmittedFiles(root = "public") {
  const files = new Set()
  const walk = (rel) => {
    const dir = rel ? join(root, rel) : root
    for (const name of readdirSync(dir)) {
      const next = rel ? `${rel}/${name}` : name
      const stat = lstatSync(join(root, next))
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) walk(next)
      else if (stat.isFile()) files.add(next.normalize("NFC"))
    }
  }
  walk("")
  return files
}

export function resolveTargetPathInEmitted(rawPath, emittedFiles) {
  const clean = normalizePosixPath(rawPath)
  if (clean === "" || clean.endsWith("/")) {
    const indexCandidate = clean + "index.html"
    return emittedFiles.has(indexCandidate) ? indexCandidate : null
  }
  if (emittedFiles.has(clean)) return clean
  if (!clean.endsWith(".html")) {
    const htmlCandidate = clean + ".html"
    if (emittedFiles.has(htmlCandidate)) return htmlCandidate
    const indexCandidate = clean + "/index.html"
    if (emittedFiles.has(indexCandidate)) return indexCandidate
  }
  return null
}

export function resolveInternalLinkTarget(fromHtmlFile, rawHref, emittedFiles) {
  if (typeof rawHref !== "string") return { kind: "empty", exists: true }
  const href = rawHref.trim()
  if (href === "") return { kind: "empty", exists: true }
  if (href.startsWith("#")) return { kind: "hash", exists: true }
  if (href.startsWith("//") || URI_SCHEME_RE.test(href)) {
    return { kind: "external", exists: true }
  }

  const normalizedFrom = normalizePosixPath(fromHtmlFile)
  const encodedFrom = normalizedFrom
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")

  let resolved
  try {
    resolved = new URL(href, `${SITE_ORIGIN}/${encodedFrom}`)
  } catch {
    return { kind: "internal", exists: false, cleanPath: href }
  }

  if (resolved.origin !== SITE_ORIGIN) {
    return { kind: "external", exists: true }
  }

  let decodedPath
  try {
    decodedPath = decodeURIComponent(resolved.pathname)
  } catch {
    decodedPath = resolved.pathname
  }

  const cleanPath = normalizePosixPath(decodedPath)
  const target = resolveTargetPathInEmitted(cleanPath, emittedFiles)
  return {
    kind: "internal",
    exists: target !== null,
    target,
    cleanPath,
  }
}

function sanitizeUnpublishedLinkText(rawText, cleanPath = "", dataSlug = "") {
  if (!/[\\/]/.test(rawText)) return null
  const trimmed = rawText.trim()
  const normalizedText = normalizeForPathMatch(trimmed)
  const normalizedClean = normalizeForPathMatch(cleanPath)
  const normalizedSlug = typeof dataSlug === "string" ? normalizeForPathMatch(dataSlug) : ""

  const matchesTargetPath =
    (normalizedClean.length > 0 &&
      (normalizedText === normalizedClean ||
        normalizedClean.endsWith("/" + normalizedText) ||
        normalizedText.endsWith("/" + normalizedClean))) ||
    (normalizedSlug.length > 0 &&
      (normalizedText === normalizedSlug ||
        normalizedSlug.endsWith("/" + normalizedText) ||
        normalizedText.endsWith("/" + normalizedSlug)))

  if (!matchesTargetPath && !VAULT_ROOT_PREFIX_RE.test(trimmed.replaceAll("\\", "/"))) {
    return null
  }

  const segments = trimmed
    .replaceAll("\\", "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean)
  if (segments.length === 0) return ""
  return segments[segments.length - 1].replace(/\.md$/i, "")
}

function getClassList(node) {
  const cls = node.properties?.className
  if (Array.isArray(cls)) return cls.map(String)
  if (typeof cls === "string") return cls.split(/\s+/).filter(Boolean)
  return []
}

function stripBrokenClassFromOpenTag(openTag) {
  return openTag.replace(/(\bclass\s*=\s*)(["'])([^"']*)\2/i, (full, prefix, quote, value) => {
    const tokens = value.split(/\s+/).filter((token) => token && token !== "broken")
    if (tokens.length === 0) return ""
    return `${prefix}${quote}${tokens.join(" ")}${quote}`
  })
}

function findOpenTagEnd(html, node) {
  const start = node.position.start.offset
  const end = node.position.end.offset
  if (node.children && node.children.length > 0) {
    const firstChildStart = node.children[0].position?.start?.offset
    if (typeof firstChildStart === "number" && firstChildStart >= start && firstChildStart <= end) {
      return firstChildStart
    }
  }
  const closeIdx = html.lastIndexOf("</", end)
  return closeIdx >= start ? closeIdx : end
}

function extractInnerHtml(html, node) {
  if (!node.children || node.children.length === 0) return ""
  const firstStart = node.children[0].position?.start?.offset
  const lastEnd = node.children[node.children.length - 1].position?.end?.offset
  if (typeof firstStart === "number" && typeof lastEnd === "number" && lastEnd >= firstStart) {
    return html.slice(firstStart, lastEnd)
  }
  return ""
}

export function degradeHtmlContent(html, fromHtmlFile, emittedFiles, options = {}) {
  const tree = fromHtml(html, { fragment: options.fragment === true })
  const edits = []
  let degradedCount = 0
  let fixedBrokenClassCount = 0
  let validInternalCount = 0

  const walk = (node, insideReplacedAnchor) => {
    if (node.type === "element" && node.tagName === "a") {
      if (insideReplacedAnchor) return
      const start = node.position?.start?.offset
      const end = node.position?.end?.offset
      if (typeof start !== "number" || typeof end !== "number") return

      const rawHref = typeof node.properties?.href === "string" ? node.properties.href : ""
      const res = resolveInternalLinkTarget(fromHtmlFile, rawHref, emittedFiles)

      if (res.kind === "internal") {
        if (res.exists) {
          validInternalCount++
          const classes = getClassList(node)
          if (classes.includes("broken")) {
            const openTagEnd = findOpenTagEnd(html, node)
            const openTag = html.slice(start, openTagEnd)
            const cleanedOpenTag = stripBrokenClassFromOpenTag(openTag)
            if (cleanedOpenTag !== openTag) {
              edits.push({ start, end: openTagEnd, replacement: cleanedOpenTag })
              fixedBrokenClassCount++
            }
          }
          return
        }

        const allTextChildren =
          Array.isArray(node.children) &&
          node.children.length > 0 &&
          node.children.every((child) => child.type === "text")

        let innerHtml
        if (allTextChildren) {
          const rawText = node.children.map((child) => child.value).join("")
          const cleanedText = sanitizeUnpublishedLinkText(
            rawText,
            res.cleanPath,
            node.properties?.dataSlug,
          )
          innerHtml = cleanedText !== null ? escapeHtml(cleanedText) : extractInnerHtml(html, node)
        } else {
          innerHtml = extractInnerHtml(html, node)
        }

        edits.push({
          start,
          end,
          replacement: `<span class="${UNPUBLISHED_LINK_CLASS}" title="${UNPUBLISHED_LINK_TITLE}">${innerHtml}</span>`,
        })
        degradedCount++
        return
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child, insideReplacedAnchor)
      }
    }
  }

  walk(tree, false)

  if (edits.length === 0) {
    return { html, degradedCount, fixedBrokenClassCount, validInternalCount }
  }

  edits.sort((a, b) => b.start - a.start)
  let output = html
  for (const edit of edits) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end)
  }

  return { html: output, degradedCount, fixedBrokenClassCount, validInternalCount }
}

export function cleanContentIndex(index, emittedFiles) {
  let deadIndexLinksRemoved = 0
  let richContentDegraded = 0
  let modified = false

  for (const [slug, entry] of Object.entries(index)) {
    if (!entry || typeof entry !== "object") continue

    if (Array.isArray(entry.links)) {
      const kept = []
      for (const link of entry.links) {
        if (typeof link === "string" && resolveTargetPathInEmitted(link, emittedFiles) !== null) {
          kept.push(link)
        } else {
          deadIndexLinksRemoved++
          modified = true
        }
      }
      if (kept.length !== entry.links.length) {
        entry.links = kept
      }
    }

    if (typeof entry.richContent === "string" && entry.richContent.length > 0) {
      const unescaped = unescapeHtml(entry.richContent)
      const res = degradeHtmlContent(unescaped, `${slug}.html`, emittedFiles, { fragment: true })
      if (res.degradedCount > 0 || res.fixedBrokenClassCount > 0) {
        entry.richContent = escapeHtml(res.html)
        richContentDegraded += res.degradedCount
        modified = true
      }
    }
  }

  return { modified, deadIndexLinksRemoved, richContentDegraded }
}

export function findBrokenInternalLinks(root = "public", emittedFiles = collectEmittedFiles(root)) {
  const broken = []
  for (const file of emittedFiles) {
    if (!file.endsWith(".html")) continue
    const html = readFileSync(join(root, file), "utf8")
    const tree = fromHtml(html)
    const walk = (node) => {
      if (node.type === "element" && node.tagName === "a") {
        const rawHref = typeof node.properties?.href === "string" ? node.properties.href : ""
        const res = resolveInternalLinkTarget(file, rawHref, emittedFiles)
        if (res.kind === "internal" && !res.exists) {
          broken.push({ file, href: rawHref, cleanPath: res.cleanPath })
        }
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) walk(child)
      }
    }
    walk(tree)
  }
  return broken
}

export function findDeadContentIndexLinks(index, emittedFiles) {
  const dead = []
  for (const [slug, entry] of Object.entries(index)) {
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.links)) continue
    for (const link of entry.links) {
      if (typeof link !== "string" || resolveTargetPathInEmitted(link, emittedFiles) === null) {
        dead.push({ slug, link })
      }
    }
  }
  return dead
}

export function degradeUnresolvedLinks(root = "public") {
  const emittedFiles = collectEmittedFiles(root)
  let filesScanned = 0
  let filesModified = 0
  let degradedLinks = 0
  let fixedValidBrokenLinks = 0
  let validInternalLinks = 0

  for (const file of emittedFiles) {
    if (!file.endsWith(".html")) continue
    filesScanned++
    const fullPath = join(root, file)
    const original = readFileSync(fullPath, "utf8")
    const result = degradeHtmlContent(original, file, emittedFiles)
    validInternalLinks += result.validInternalCount
    if (result.degradedCount > 0 || result.fixedBrokenClassCount > 0) {
      writeFileSync(fullPath, result.html, "utf8")
      filesModified++
      degradedLinks += result.degradedCount
      fixedValidBrokenLinks += result.fixedBrokenClassCount
    }
  }

  let deadIndexLinksRemoved = 0
  let richContentDegraded = 0
  const indexPath = join(root, "static", "contentIndex.json")
  if (existsSync(indexPath)) {
    const index = JSON.parse(readFileSync(indexPath, "utf8"))
    const cleaned = cleanContentIndex(index, emittedFiles)
    deadIndexLinksRemoved = cleaned.deadIndexLinksRemoved
    richContentDegraded = cleaned.richContentDegraded
    if (cleaned.modified) {
      writeFileSync(indexPath, JSON.stringify(index), "utf8")
    }
  }

  return {
    filesScanned,
    filesModified,
    degradedLinks,
    fixedValidBrokenLinks,
    validInternalLinks,
    deadIndexLinksRemoved,
    richContentDegraded,
  }
}

if (import.meta.main) {
  const root = process.argv[2] ?? "public"
  const summary = degradeUnresolvedLinks(root)
  console.log("Degraded unresolved internal links:", summary)
}
