import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs"
import { basename, join, posix } from "node:path"
import { fileURLToPath } from "node:url"
import { slugifyFilePath } from "@quartz-community/utils"
import { parse } from "yaml"
import { findBrokenInternalLinks, findDeadContentIndexLinks } from "./degrade-unresolved-links.mjs"

const DEFAULT_ALLOWLIST_PATH = fileURLToPath(new URL("./canvas-allowlist.json", import.meta.url))

const restricted =
  /(?:^|[^\p{L}\p{N}_-])(?:private|4-archive|daily(?:[ _-]+notes)?)(?=\/)|secrets重要|拓扑灵犀|ai[ _-]*agent[ _-]*公司|账号密码\/|密码管理|calendar\/daily(?:[ _-]+notes)?\b|映兔|ingtube|golumo|lev8|minishop|117集群/iu
const canvasForbidden =
  /(?:^|[^\p{L}\p{N}_-])(?:spaces\/private\/|calendar\/daily(?:[ _-]+notes)?\/|spaces\/1-project\/拓扑灵犀|spaces\/4-archive\/)|secrets重要|拓扑灵犀|ingtube|账号密码|密码管理|映兔|golumo|lev8|minishop|117集群/iu
const canvasSecretTokens = /(?:^|[^\p{L}\p{N}_-])sk-|ghp_|AKIA|quotio-local-/u
const protectedFile =
  /(?:^|\/)(?:private|4-archive|daily(?:[ _-]+notes)?|账号密码)(?:\.[^/]+)?$|\.excalidraw\.md$/i
const blockedDailyLink = /\[\[2023-01-06(?:\.md)?(?:[#|\]])/i
const falsePublish = /(?:^|[{\n,])\s*["']?publish["']?\s*:\s*["']?false\b/im

const canvasLinkPatterns = [
  /\[\[([^\]\n]+?\.canvas(?:[#|][^\]]*)?)\]\]/gi,
  /(?:href|src)=["']([^"'\n]+?\.canvas(?:\.html?)?(?:[?#][^"']*)?)["']/gi,
  /\]\(([^)\n]+?\.canvas(?:\.html?)?(?:[?#][^)]*)?)\)/gi,
  /<loc>([^<\n]+?\.canvas(?:\.html?)?(?:[?#][^<]*)?)<\/loc>/gi,
]

function normalize(value) {
  let text = value.normalize("NFKC")
  // Handle escaped separators, including double-encoded links in RSS and HTML.
  for (let i = 0; i < 3; i++) {
    const decoded = text.replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
    if (decoded === text) break
    text = decoded
  }
  return text.normalize("NFKC").replace(/\\+|&#(?:0*47|x0*2f);|&sol;/gi, "/")
}

function fail(reason) {
  // Never print frontmatter, paths, private note names, URLs, or parser errors.
  throw new Error("Publication blocked: " + reason)
}

export function loadCanvasAllowlist(options = {}) {
  let rawEntries
  if (Array.isArray(options.allowlist)) {
    rawEntries = options.allowlist
  } else if (options.allowlist && Array.isArray(options.allowlist.canvases)) {
    rawEntries = options.allowlist.canvases
  } else {
    const allowlistPath =
      options.allowlistPath ?? process.env.GARDEN_CANVAS_ALLOWLIST ?? DEFAULT_ALLOWLIST_PATH
    if (!existsSync(allowlistPath)) fail("missing canvas allowlist")
    let parsed
    try {
      parsed = JSON.parse(readFileSync(allowlistPath, "utf8").replace(/^\uFEFF/, ""))
    } catch {
      fail("malformed canvas allowlist")
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.canvases)) {
      fail("malformed canvas allowlist")
    }
    rawEntries = parsed.canvases
  }

  const paths = new Set()
  const slugs = new Set()
  const rawPaths = []

  for (const entry of rawEntries) {
    if (typeof entry !== "string" || !entry.trim()) fail("invalid canvas allowlist entry")
    if (entry.includes("\\") || entry.startsWith("/") || /(?:^|\/)\.\.(?:\/|$)/.test(entry)) {
      fail("invalid canvas allowlist entry")
    }
    const normalized = normalize(entry).trim()
    if (!/\.canvas$/i.test(normalized)) fail("invalid canvas allowlist entry")
    if (
      restricted.test(normalized) ||
      canvasForbidden.test(normalized) ||
      canvasSecretTokens.test(normalized) ||
      protectedFile.test(normalized)
    ) {
      fail("restricted canvas allowlist entry")
    }
    const canonical = normalized.toLowerCase()
    const slug = normalize(slugifyFilePath(normalized)).toLowerCase()
    paths.add(canonical)
    slugs.add(slug)
    rawPaths.push(normalized)
  }

  return { rawPaths, paths, slugs }
}

function isAllowedCanvasTarget(rawTarget, allowlist, currentFile = "") {
  let target = normalize(rawTarget).trim()
  target = target.replace(/^https?:\/\/garden\.oldwinter\.top\//i, "")
  target = target.split(/[?#|]/, 1)[0].trim()
  target = target.replace(/\.html?$/i, "")
  if (!/\.canvas$/i.test(target)) return false

  const direct = target.replace(/^\/+/, "").replace(/^\.\//, "").toLowerCase()
  if (allowlist.paths.has(direct) || allowlist.slugs.has(direct)) return true

  if (currentFile && !target.startsWith("/")) {
    const baseDir = posix.dirname(normalize(currentFile).replace(/^\/+/, ""))
    const resolved = posix
      .normalize(baseDir === "." ? target : posix.join(baseDir, target))
      .replace(/^\/+/, "")
      .toLowerCase()
    if (allowlist.paths.has(resolved) || allowlist.slugs.has(resolved)) return true
  }

  return false
}

function checkCanvasLinks(text, allowlist, currentFile = "") {
  for (const pattern of canvasLinkPatterns) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      if (!isAllowedCanvasTarget(match[1], allowlist, currentFile)) {
        fail("restricted reference")
      }
    }
  }
}

function checkPath(value, allowlist, options = {}) {
  const { allowCanvasSource = false, allowCanvasSlug = false, allowCanvasHtml = false } = options
  const path = normalize(value)
  const stripped = path.split(/[?#]/, 1)[0]
  if (restricted.test(path) || protectedFile.test(path) || protectedFile.test(stripped)) {
    fail("restricted path or unreviewed file")
  }

  for (const candidate of [path, stripped]) {
    const canonical = candidate.replace(/^\/+/, "").replace(/^\.\//, "").toLowerCase()
    if (/\.canvas\.html?$/i.test(canonical)) {
      const slug = canonical.replace(/\.html?$/i, "")
      if (!allowCanvasHtml || !allowlist.slugs.has(slug)) {
        fail("restricted path or unreviewed file")
      }
    } else if (/\.canvas$/i.test(canonical)) {
      const allowed =
        (allowCanvasSource && allowlist.paths.has(canonical)) ||
        (allowCanvasSlug && (allowlist.slugs.has(canonical) || allowlist.paths.has(canonical)))
      if (!allowed) fail("restricted path or unreviewed file")
    }
  }
}

function checkText(value, allowlist, currentFile = "") {
  const text = normalize(value)
  if (restricted.test(text) || blockedDailyLink.test(text)) fail("restricted reference")
  checkCanvasLinks(text, allowlist, currentFile)
  if (falsePublish.test(text)) fail("publish disabled")
}

function checkCanvasText(value, allowlist, currentFile = "") {
  const text = normalize(value)
  if (
    restricted.test(text) ||
    canvasForbidden.test(text) ||
    canvasSecretTokens.test(text) ||
    blockedDailyLink.test(text)
  ) {
    fail("restricted canvas content")
  }
  checkCanvasLinks(text, allowlist, currentFile)
  if (falsePublish.test(text)) fail("publish disabled")
}

function* walk(root, allowlist, pathOptions, relative = "") {
  const entry = join(root, relative)
  const stat = lstatSync(entry)
  if (stat.isSymbolicLink()) fail("symlink")
  if (relative) checkPath(relative, allowlist, pathOptions)
  if (stat.isFile()) yield relative
  else if (stat.isDirectory()) {
    for (const name of readdirSync(entry))
      yield* walk(root, allowlist, pathOptions, join(relative, name))
  } else fail("unsupported filesystem entry")
}

function checkNote(source, allowlist) {
  const header = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source)
  if (!header) fail("missing note frontmatter")
  let metadata
  try {
    metadata = parse(header[1], { logLevel: "silent" })
  } catch {
    fail("invalid note frontmatter")
  }
  if (
    ![true, "true"].includes(metadata?.publish) ||
    String(metadata?.public).toLowerCase() === "false" ||
    String(metadata?.draft).toLowerCase() === "true"
  )
    fail("note lacks publication permission")
  for (const alias of [metadata.permalink, metadata.aliases, metadata.alias].flat()) {
    if (typeof alias === "string") checkPath(alias, allowlist)
  }
}

function checkCanvasEmbeds(text, context, allowlist) {
  for (const [, ref] of text.matchAll(/!\[\[([^\]#|\n]+)/g)) {
    const target = normalize(ref.trim())
      .toLowerCase()
      .replace(/^\.?\//, "")
    if (/\.canvas$/i.test(target)) {
      if (!allowlist.paths.has(target) || !context.paths.has(target)) fail("unpublished embed")
      continue
    }
    const present = target.includes("/") ? context.paths : context.names
    if (!present.has(target) && !present.has(target + ".md")) fail("unpublished embed")
  }
}

function checkCanvasFileNode(fileRef, context, allowlist) {
  if (typeof fileRef !== "string" || !fileRef.trim()) fail("invalid canvas file node")
  const normalized = normalize(fileRef.trim())
  if (/(?:^|\/)\.\.(?:\/|$)/.test(normalized)) fail("restricted canvas content")
  checkCanvasText(normalized, allowlist)

  const target = normalized.replace(/^\/+/, "").replace(/^\.\//, "")
  const targetLower = target.toLowerCase()

  if (/\.canvas$/i.test(targetLower)) {
    if (!allowlist.paths.has(targetLower) || !context.paths.has(targetLower)) {
      fail("canvas references unallowlisted or missing file")
    }
    return
  }

  checkPath(target, allowlist)

  const hasExt = /\.[a-z0-9]+$/i.test(targetLower)
  const isMarkdown = /\.(?:md|markdown)$/i.test(targetLower) || !hasExt
  if (isMarkdown) {
    const noteSet = targetLower.includes("/") ? context.publishedNotes : context.publishedNoteNames
    if (!noteSet.has(targetLower) && !noteSet.has(targetLower + ".md")) {
      fail("canvas references unpublished or missing note")
    }
    return
  }

  const assetSet = targetLower.includes("/") ? context.paths : context.names
  if (!assetSet.has(targetLower)) fail("canvas references missing asset")
}

function checkCanvas(file, raw, context, allowlist) {
  checkCanvasText(file, allowlist)
  if (falsePublish.test(normalize(raw))) fail("publish disabled")

  let data
  try {
    data = JSON.parse(raw)
  } catch {
    fail("invalid canvas json")
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.nodes)) {
    fail("invalid canvas json")
  }
  if (data.edges !== undefined && !Array.isArray(data.edges)) {
    fail("invalid canvas json")
  }

  for (const node of data.nodes) {
    if (!node || typeof node !== "object" || Array.isArray(node)) fail("invalid canvas node")
    for (const field of ["text", "file", "url", "label", "subpath"]) {
      if (node[field] === undefined) continue
      if (typeof node[field] !== "string") fail("invalid canvas node field")
      checkCanvasText(node[field], allowlist, file)
    }
    if (node.type === "file" || node.file !== undefined) {
      checkCanvasFileNode(node.file, context, allowlist)
    }
    if (node.type === "link" || node.url !== undefined) {
      if (typeof node.url !== "string" || !/^https?:\/\//i.test(node.url.trim())) {
        fail("invalid canvas url")
      }
    }
    if (typeof node.text === "string") {
      checkCanvasEmbeds(node.text, context, allowlist)
    }
  }

  for (const edge of data.edges ?? []) {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) fail("invalid canvas edge")
    if (edge.label !== undefined) {
      if (typeof edge.label !== "string") fail("invalid canvas edge field")
      checkCanvasText(edge.label, allowlist, file)
    }
  }
}

export function checkSource(root = "content", options = {}) {
  const allowlist = loadCanvasAllowlist(options)
  const files = [...walk(root, allowlist, { allowCanvasSource: true })]
  const paths = new Set(files.map((p) => normalize(p).toLowerCase()))
  const names = new Set([...paths].map((p) => basename(p)))
  const publishedNotes = new Set()
  const publishedNoteNames = new Set()
  const canvasFiles = []
  let notes = 0

  for (const file of files) {
    if (/\.canvas$/i.test(file)) {
      canvasFiles.push(file)
      continue
    }
    if (!/\.(?:md|markdown|base|html?|txt|json|ya?ml|svg|xml)$/i.test(file)) continue
    const text = readFileSync(join(root, file), "utf8").replace(/^\uFEFF/, "")
    checkText(text, allowlist, file)
    if (!/\.(?:md|markdown)$/i.test(file)) continue
    checkNote(text, allowlist)
    notes++
    const normalizedNote = normalize(file).toLowerCase()
    publishedNotes.add(normalizedNote)
    publishedNoteNames.add(basename(normalizedNote))
    // Quartz can resolve a short embed by basename. Never transclude an
    // absent target (including notes deliberately left out of this export).
    for (const [, ref] of text.matchAll(/!\[\[([^\]#|\n]+)/g)) {
      const target = normalize(ref.trim())
        .toLowerCase()
        .replace(/^\.?\//, "")
      const present = target.includes("/") ? paths : names
      if (!present.has(target) && !present.has(target + ".md")) fail("unpublished embed")
    }
  }

  const context = { paths, names, publishedNotes, publishedNoteNames }
  for (const file of canvasFiles) {
    const raw = readFileSync(join(root, file), "utf8").replace(/^\uFEFF/, "")
    checkCanvas(file, raw, context, allowlist)
  }

  if (options.requireAllAllowlisted) {
    for (const expected of allowlist.paths) {
      if (!paths.has(expected)) fail("allowlisted canvas missing from source")
    }
  }

  if (!notes) fail("no published notes")
  return { files: files.length, notes, canvases: canvasFiles.length }
}

export function checkIndex(index, options = {}) {
  const allowlist = loadCanvasAllowlist(options)
  if (!index || typeof index !== "object" || Array.isArray(index) || !Object.keys(index).length)
    fail("empty or malformed content index")
  for (const [slug, page] of Object.entries(index)) {
    checkPath(slug, allowlist, { allowCanvasSlug: true })
    if (!page || typeof page !== "object" || Array.isArray(page)) fail("invalid index entry")
    for (const reference of [page.filePath, page.slug, ...(page.links ?? [])]) {
      if (typeof reference === "string") checkPath(reference, allowlist, { allowCanvasSlug: true })
    }
    const isCanvasEntry = /\.canvas$/i.test(normalize(slug))
    checkFields(page, allowlist, isCanvasEntry)
  }
  return Object.keys(index).length
}

function checkFields(value, allowlist, isCanvasEntry = false) {
  if (typeof value === "string") {
    if (isCanvasEntry) checkCanvasText(value, allowlist)
    else checkText(value, allowlist)
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key.toLowerCase() === "publish" && String(child).toLowerCase() === "false")
        fail("publish disabled in output")
      if (isCanvasEntry) checkCanvasText(key, allowlist)
      else checkText(key, allowlist)
      checkFields(child, allowlist, isCanvasEntry)
    }
  }
}

export function checkOutput(root = "public", options = {}) {
  const allowlist = loadCanvasAllowlist(options)
  const files = [...walk(root, allowlist, { allowCanvasHtml: true })]
  const indexFile = join("static", "contentIndex.json")
  if (!files.includes(indexFile)) fail("missing content index")
  const index = JSON.parse(readFileSync(join(root, indexFile), "utf8"))
  const entries = checkIndex(index, { allowlist: allowlist.rawPaths })
  if (!index.index || !files.includes("index.html")) fail("missing garden homepage")
  const emitted = new Set(files.map((path) => path.replaceAll("\\", "/").normalize("NFC")))
  if (Object.keys(index).some((slug) => !emitted.has(slug.normalize("NFC") + ".html")))
    fail("indexed page missing from output")
  let canvasPages = 0
  for (const file of files) {
    if (file === indexFile || !/\.(?:html?|json|xml|txt|svg|md|base)$/i.test(file)) continue
    const text = readFileSync(join(root, file), "utf8")
    if (/\.canvas\.html?$/i.test(file)) {
      canvasPages++
      checkCanvasText(text, allowlist, file)
    } else {
      checkText(text, allowlist, file)
    }
  }
  if (findDeadContentIndexLinks(index, emitted).length > 0)
    fail("dead internal link in content index")
  if (findBrokenInternalLinks(root, emitted).length > 0) fail("broken internal link")
  return { files: files.length, entries, canvasPages }
}

if (import.meta.main) {
  try {
    const mode = process.argv[2]
    if (mode === "output") console.log("Publication output OK", checkOutput())
    else if (mode === "source" || !mode) {
      console.log("Publication source OK", checkSource())
      if (!mode && existsSync("public")) console.log("Publication output OK", checkOutput())
    } else fail("unknown check")
  } catch (error) {
    console.error(
      error.message.startsWith("Publication blocked:")
        ? error.message
        : "Publication blocked: unreadable or malformed input",
    )
    process.exitCode = 1
  }
}
