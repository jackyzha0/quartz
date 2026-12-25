import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs"
import { basename, join } from "node:path"
import { parse } from "yaml"

// No canvas has a recorded publication approval. Keep the Quartz glob and
// canvas-page plugin disabled until there is a reviewed, revision-bound list.
const restricted =
  /(?:^|[^\p{L}\p{N}_-])(?:private|4-archive|daily(?:[ _-]+notes)?)(?=\/)|secrets重要|拓扑灵犀|ai[ _-]*agent[ _-]*公司|账号密码\/|calendar\/daily(?:[ _-]+notes)?\b/iu
const protectedFile =
  /(?:^|\/)(?:private|4-archive|daily(?:[ _-]+notes)?|账号密码)(?:\.[^/]+)?$|\.canvas(?:\.html?)?$|\.excalidraw\.md$/i
const protectedLink =
  /(?:\[\[|(?:href|src)=["']|\]\()(?:(?![\]\n"']).)*?\.canvas(?:[#|?\]"')]|$)|\[\[2023-01-06(?:\.md)?(?:[#|\]])/i
const falsePublish = /(?:^|[{\n,])\s*["']?publish["']?\s*:\s*["']?false\b/im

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

function checkPath(value) {
  const path = normalize(value)
  if (
    restricted.test(path) ||
    protectedFile.test(path) ||
    protectedFile.test(path.split(/[?#]/, 1)[0])
  )
    fail("restricted path or unreviewed file")
}

function checkText(value) {
  const text = normalize(value)
  if (restricted.test(text) || protectedLink.test(text)) fail("restricted reference")
  if (falsePublish.test(text)) fail("publish disabled")
}

function* walk(root, relative = "") {
  const entry = join(root, relative)
  const stat = lstatSync(entry)
  if (stat.isSymbolicLink()) fail("symlink")
  if (relative) checkPath(relative)
  if (stat.isFile()) yield relative
  else if (stat.isDirectory()) {
    for (const name of readdirSync(entry)) yield* walk(root, join(relative, name))
  } else fail("unsupported filesystem entry")
}

function checkNote(source) {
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
    if (typeof alias === "string") checkPath(alias)
  }
}

export function checkSource(root = "content") {
  const files = [...walk(root)]
  const paths = new Set(files.map((p) => normalize(p).toLowerCase()))
  const names = new Set([...paths].map((p) => basename(p)))
  let notes = 0
  for (const file of files) {
    if (!/\.(?:md|markdown|base|html?|txt|json|ya?ml|svg|xml)$/i.test(file)) continue
    const text = readFileSync(join(root, file), "utf8").replace(/^\uFEFF/, "")
    checkText(text)
    if (!/\.(?:md|markdown)$/i.test(file)) continue
    checkNote(text)
    notes++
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
  if (!notes) fail("no published notes")
  return { files: files.length, notes }
}

export function checkIndex(index) {
  if (!index || typeof index !== "object" || Array.isArray(index) || !Object.keys(index).length)
    fail("empty or malformed content index")
  for (const [slug, page] of Object.entries(index)) {
    checkPath(slug)
    if (!page || typeof page !== "object" || Array.isArray(page)) fail("invalid index entry")
    for (const reference of [page.filePath, page.slug, ...(page.links ?? [])]) {
      if (typeof reference === "string") checkPath(reference)
    }
    checkFields(page)
  }
  return Object.keys(index).length
}

function checkFields(value) {
  if (typeof value === "string") checkText(value)
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key.toLowerCase() === "publish" && String(child).toLowerCase() === "false")
        fail("publish disabled in output")
      checkText(key)
      checkFields(child)
    }
  }
}

export function checkOutput(root = "public") {
  const files = [...walk(root)]
  const indexFile = join("static", "contentIndex.json")
  if (!files.includes(indexFile)) fail("missing content index")
  const index = JSON.parse(readFileSync(join(root, indexFile), "utf8"))
  const entries = checkIndex(index)
  if (!index.index || !files.includes("index.html")) fail("missing garden homepage")
  const emitted = new Set(files.map((path) => path.replaceAll("\\", "/")))
  if (Object.keys(index).some((slug) => !emitted.has(slug + ".html")))
    fail("indexed page missing from output")
  for (const file of files) {
    if (file === indexFile || !/\.(?:html?|json|xml|txt|svg|md|base)$/i.test(file)) continue
    checkText(readFileSync(join(root, file), "utf8"))
  }
  return { files: files.length, entries }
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
