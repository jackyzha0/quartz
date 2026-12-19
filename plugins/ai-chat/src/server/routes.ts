import type { IncomingMessage, ServerResponse } from "node:http"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff"
import { unifiedDiff } from "./diff"
import { linkedPages } from "./linked"
import { lookupSetting } from "./dotenv"
import { applyEdits, parseProposal } from "./edits"
import { buildPrompt, parseChatRequest, parseSid, PROPOSE_EDITS_TOOL, RequestError } from "./prompt"
import { ProposalStore } from "./proposals"
import { VersionStore } from "./versions"
import { AnthropicProvider, ProviderError } from "./provider"
import type { Provider, ProviderMessage, RouteCtx, ServerRoute } from "./types"

export type AIChatServerOptions = {
  provider?: "anthropic"
  model?: string
  /** name of the environment variable that holds the API key (read on the server only) */
  apiKeyEnv?: string
  maxContextTokens?: number
  maxTokens?: number
  /** `page+linked` also gives the model titles and summaries of linked pages */
  scope?: "page" | "page+linked"
}

export const DEFAULTS = {
  model: "claude-sonnet-5-5",
  apiKeyEnv: "ANTHROPIC_API_KEY",
  maxContextTokens: 60000,
  maxTokens: 4096,
}

const MAX_BODY_BYTES = 256 * 1024
const RATE_LIMIT = { windowMs: 60_000, max: 30 }

type Deps = {
  /** where version histories are mirrored; `null` keeps them in memory only (default: `.quartz-cache/aichat`) */
  cacheDir?: string | null
  /** the git root that patch paths are relative to (default: the working directory) */
  repoRoot?: string
  /** replaced in tests */
  provider?: () => Provider | null
  env?: NodeJS.ProcessEnv
  now?: () => number
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
  res.end(JSON.stringify(body))
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

/**
 * The dev server may only be reached by the name the author opened it with: localhost, or the
 * `--remoteDevHost` they configured. A page that resolves its own name to 127.0.0.1 (DNS
 * rebinding) sends its own `Host` and is refused here, and so is a request by IP from the LAN.
 */
export function allowedHost(req: IncomingMessage, remoteDevHost?: string): boolean {
  const raw = req.headers.host
  if (!raw) return false
  const host = raw.replace(/:\d+$/, "").toLowerCase()
  if (LOCAL_HOSTS.has(host) || host.endsWith(".localhost")) return true
  return !!remoteDevHost && host === remoteDevHost.replace(/:\d+$/, "").toLowerCase()
}

/** Same-origin only: a page on another origin must not be able to drive the author's AI session. */
export function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"]
  if (site && site !== "same-origin" && site !== "none") return false
  const origin = req.headers.origin
  if (origin) {
    try {
      return new URL(origin).host === req.headers.host
    } catch {
      return false
    }
  }
  // no Origin: only a same-origin GET (or a non-browser client on a GET) passes; POST needs proof
  return req.method === "GET" || site === "same-origin"
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY_BYTES) throw new RequestError("request too large", 413)
    chunks.push(c as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new RequestError("invalid JSON")
  }
}

/** slug → markdown file, looked up in the server's own index; client paths are never used */
export function resolveFile(
  ctx: RouteCtx,
  slug: string,
): { title: string; full: string; rel: string } | null {
  const entry = ctx.contentIndex?.get(slug)
  if (!entry) return null
  if (!entry.filePath.toLowerCase().endsWith(".md")) {
    return { title: entry.title, full: "", rel: "" }
  }
  const root = path.resolve(ctx.argv.directory)
  const full = path.resolve(root, entry.filePath)
  if (full !== root && !full.startsWith(root + path.sep)) return null
  return { title: entry.title, full, rel: entry.filePath }
}

export async function readSource(
  ctx: RouteCtx,
  slug: string,
): Promise<{ title: string; content: string; hash: string; path: string } | null> {
  const f = resolveFile(ctx, slug)
  if (!f) return null
  if (!f.full) return { title: f.title, content: "", hash: "", path: "" }
  try {
    const content = await fs.readFile(f.full, "utf8")
    return { title: f.title, content, hash: sha256(content), path: f.rel }
  } catch {
    return { title: f.title, content: "", hash: "", path: "" }
  }
}

/** write to a temp file next to the target, then rename over it, so a reader never sees half a file */
export async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.aichat-${process.pid}-${Date.now().toString(36)}.tmp`,
  )
  try {
    await fs.writeFile(tmp, content, "utf8")
    await fs.rename(tmp, file)
  } catch (e) {
    await fs.rm(tmp, { force: true })
    throw e
  }
}

export function createRoutes(opts: AIChatServerOptions = {}, deps: Deps = {}): ServerRoute[] {
  const env = deps.env ?? process.env
  const now = deps.now ?? Date.now
  const model = opts.model ?? DEFAULTS.model
  const keyName = opts.apiKeyEnv ?? DEFAULTS.apiKeyEnv
  const makeProvider =
    deps.provider ??
    (() => {
      const key = lookupSetting(keyName, env)
      // ANTHROPIC_BASE_URL: a proxy or gateway (also used to test against a fake API)
      return key ? new AnthropicProvider(key, lookupSetting("ANTHROPIC_BASE_URL", env)) : null
    })

  const proposals = new ProposalStore()
  const versions = new VersionStore({
    dir:
      deps.cacheDir === undefined
        ? path.join(process.cwd(), ".quartz-cache", "aichat")
        : deps.cacheDir,
    now,
  })
  const repoRoot = deps.repoRoot ?? process.cwd()

  /** current content of the page's file, with the history brought up to date (v0, external edits) */
  const currentFile = async (ctx: RouteCtx, slug: string, sid: string) => {
    const file = resolveFile(ctx, slug)
    if (!file) throw new RequestError("unknown page", 404)
    if (!file.full) throw new RequestError("this page has no markdown source", 404)
    let content: string
    try {
      content = await fs.readFile(file.full, "utf8")
    } catch {
      throw new RequestError("page not found", 404)
    }
    await versions.sync(sid, file.rel, content)
    return { file, content }
  }
  const inflight = new Map<string, Set<AbortController>>()
  const hits = new Map<string, number[]>()
  const limited = (req: IncomingMessage) => {
    const who = req.socket.remoteAddress ?? "?"
    const t = now()
    const recent = (hits.get(who) ?? []).filter((x) => t - x < RATE_LIMIT.windowMs)
    recent.push(t)
    hits.set(who, recent)
    return recent.length > RATE_LIMIT.max
  }

  const guard = async (
    req: IncomingMessage,
    res: ServerResponse,
    ctx: RouteCtx,
    fn: () => Promise<void>,
  ): Promise<void> => {
    if (!allowedHost(req, ctx.argv.remoteDevHost)) {
      return json(res, 403, { error: "host not allowed" })
    }
    if (!sameOrigin(req)) return json(res, 403, { error: "cross-origin request refused" })
    try {
      await fn()
    } catch (e) {
      if (e instanceof RequestError) return json(res, e.status, { error: e.message })
      throw e
    }
  }

  const query = (req: IncomingMessage) => new URL(req.url ?? "/", "http://localhost").searchParams

  return [
    {
      method: "GET",
      path: "/__ai/status",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          json(res, 200, { ready: !!makeProvider(), apiKeyEnv: keyName, model })
        }),
    },
    {
      method: "GET",
      path: "/__ai/source",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const slug = query(req).get("slug") ?? ""
          const src = await readSource(ctx, slug)
          if (!src) return json(res, 404, { error: "unknown page" })
          json(res, 200, { content: src.content, hash: src.hash, path: src.path })
        }),
    },
    {
      method: "POST",
      path: "/__ai/reset",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const body = (await readBody(req)) as { slug?: unknown }
          if (typeof body?.slug !== "string") throw new RequestError("slug required")
          const set = inflight.get(body.slug)
          const aborted = set?.size ?? 0
          set?.forEach((c) => c.abort())
          json(res, 200, { aborted, discarded: proposals.dropPending(body.slug) })
        }),
    },
    {
      method: "POST",
      path: "/__ai/chat",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          if (limited(req)) return json(res, 429, { error: "too many requests" })
          const chat = parseChatRequest(await readBody(req))
          const src = await readSource(ctx, chat.slug)
          if (!src) throw new RequestError("unknown page", 404)
          const provider = makeProvider()
          if (!provider) {
            return json(res, 503, {
              error: `No API key: set ${keyName} in the environment or in a .env file in the project root.`,
              code: "no-key",
            })
          }

          const canEdit = !!src.path
          // the first time a session uses a page, its original is saved as v0
          if (canEdit) await versions.sync(chat.sid, src.path, src.content)
          const prompt = buildPrompt({
            title: src.title,
            source:
              src.content ||
              "(this page has no markdown source: it is generated, so it can be discussed but not changed)",
            messages: chat.messages,
            annotations: chat.annotations,
            maxContextTokens: opts.maxContextTokens ?? DEFAULTS.maxContextTokens,
            canEdit,
            linked: opts.scope === "page+linked" ? linkedPages(ctx, chat.slug) : [],
          })

          const abort = new AbortController()
          const set = inflight.get(chat.slug) ?? new Set()
          set.add(abort)
          inflight.set(chat.slug, set)
          res.on("close", () => {
            if (!res.writableFinished) abort.abort()
          })

          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          })
          const send = (event: string, data: unknown) => {
            if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          }
          send("located", {
            annotations: prompt.located.map((a) => ({ id: a.id, range: a.range })),
          })
          try {
            let messages: ProviderMessage[] = prompt.messages
            // one automatic retry when the model's edits cannot be applied (spec §5.5)
            for (let round = 0; round < 2; round++) {
              let text = ""
              let tool: { id: string; name: string; input: unknown } | null = null
              for await (const ev of provider.stream(
                {
                  system: prompt.system,
                  messages,
                  model,
                  maxTokens: opts.maxTokens ?? DEFAULTS.maxTokens,
                  tools: canEdit ? [PROPOSE_EDITS_TOOL] : undefined,
                },
                abort.signal,
              )) {
                if (ev.type === "text") {
                  text += ev.text
                  send("token", { text: ev.text })
                } else if (ev.name === PROPOSE_EDITS_TOOL.name && !tool) {
                  tool = ev
                }
              }
              if (!tool || abort.signal.aborted) break

              const parsed = parseProposal(tool.input)
              // the file may have changed while the model was thinking: always edit the latest
              const latest = parsed.ok ? await readSource(ctx, chat.slug) : null
              const result =
                parsed.ok && latest && latest.path
                  ? applyEdits(latest.content, parsed.edits)
                  : {
                      ok: false as const,
                      error: parsed.ok ? "The page is no longer available" : parsed.error,
                    }
              if (result.ok && parsed.ok && latest) {
                const p = proposals.create({
                  slug: chat.slug,
                  sid: chat.sid,
                  request:
                    [...chat.messages]
                      .reverse()
                      .find((m) => m.role === "user")
                      ?.text.slice(0, 300) ?? "",
                  path: latest.path,
                  baseHash: latest.hash,
                  proposedContent: result.content,
                  summary: parsed.summary,
                  diff: unifiedDiff(latest.content, result.content),
                  frontmatter: result.frontmatterChanged,
                })
                send("proposal", {
                  id: p.id,
                  baseHash: p.baseHash,
                  summary: p.summary,
                  diff: p.diff,
                  frontmatter: p.frontmatter,
                })
                break
              }
              const error = result.ok ? "invalid proposal" : result.error
              if (round === 1) {
                send("error", { message: `I couldn't locate the change in the page. ${error}` })
                break
              }
              send("retry", {})
              messages = [
                ...messages,
                {
                  role: "assistant",
                  content: [
                    ...(text.trim() ? [{ type: "text" as const, text: text.trim() }] : []),
                    { type: "tool_use" as const, id: tool.id, name: tool.name, input: tool.input },
                  ],
                },
                {
                  role: "user",
                  content: [
                    {
                      type: "tool_result" as const,
                      tool_use_id: tool.id,
                      content: `${error} Call propose_edits again with corrected edits.`,
                      is_error: true,
                    },
                  ],
                },
              ]
            }
            send("done", {})
          } catch (e) {
            if (!abort.signal.aborted) {
              send("error", {
                message:
                  e instanceof ProviderError || e instanceof Error ? e.message : "request failed",
              })
            }
          } finally {
            set.delete(abort)
            if (set.size === 0) inflight.delete(chat.slug)
            res.end()
          }
        }),
    },
    {
      method: "POST",
      path: "/__ai/apply",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const b = (await readBody(req)) as Record<string, unknown>
          if (
            typeof b?.slug !== "string" ||
            typeof b.proposalId !== "string" ||
            typeof b.baseHash !== "string"
          )
            throw new RequestError("slug, proposalId and baseHash required")
          const p = proposals.get(b.proposalId)
          // unknown, discarded (new conversation) or for another page
          if (!p || p.slug !== b.slug) throw new RequestError("unknown proposal", 404)
          if (p.status !== "pending") throw new RequestError(`proposal is ${p.status}`, 409)
          if (p.baseHash !== b.baseHash)
            throw new RequestError("baseHash does not match the proposal")
          const file = resolveFile(ctx, p.slug)
          if (!file?.full) throw new RequestError("page not found", 404)
          let current: string
          try {
            current = await fs.readFile(file.full, "utf8")
          } catch {
            throw new RequestError("page not found", 404)
          }
          // records v0, and an edit made outside the chat, before anything is overwritten
          await versions.sync(p.sid, file.rel, current)
          if (sha256(current) !== p.baseHash) {
            p.status = "stale"
            return json(res, 409, {
              error: "The page changed since this proposal was made.",
              code: "stale",
            })
          }
          await writeAtomic(file.full, p.proposedContent)
          p.status = "applied"
          const version = await versions.append(p.sid, file.rel, {
            content: p.proposedContent,
            label: p.summary,
            kind: "ai-edit",
            proposalId: p.id,
            request: p.request,
          })
          json(res, 200, { ok: true, hash: version.hash, path: p.path, version: version.n })
        }),
    },
    {
      method: "POST",
      path: "/__ai/reject",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const b = (await readBody(req)) as { proposalId?: unknown }
          if (typeof b?.proposalId !== "string") throw new RequestError("proposalId required")
          const p = proposals.get(b.proposalId)
          if (!p) throw new RequestError("unknown proposal", 404)
          if (p.status === "pending") p.status = "rejected"
          json(res, 200, { ok: true })
        }),
    },
    {
      method: "GET",
      path: "/__ai/versions",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const q = query(req)
          const sid = parseSid(q.get("sid"))
          const { file } = await currentFile(ctx, q.get("slug") ?? "", sid)
          const list = await versions.list(sid, file.rel)
          json(res, 200, { path: file.rel, head: list[list.length - 1]?.n ?? 0, versions: list })
        }),
    },
    {
      method: "GET",
      path: "/__ai/version",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const q = query(req)
          const sid = parseSid(q.get("sid"))
          const n = Number(q.get("n"))
          if (!Number.isInteger(n) || n < 0) throw new RequestError("invalid version number")
          const { file, content } = await currentFile(ctx, q.get("slug") ?? "", sid)
          const v = await versions.get(sid, file.rel, n)
          if (!v) throw new RequestError("unknown version", 404)
          const identical = v.hash === sha256(content)
          // what restoring this version would change in the file as it is now
          json(res, 200, {
            n: v.n,
            label: v.label,
            kind: v.kind,
            identical,
            diff: identical ? "" : unifiedDiff(content, v.content),
          })
        }),
    },
    {
      method: "POST",
      path: "/__ai/restore",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const b = (await readBody(req)) as Record<string, unknown>
          const sid = parseSid(b?.sid)
          if (typeof b.slug !== "string" || !Number.isInteger(b.n) || (b.n as number) < 0)
            throw new RequestError("slug and n required")
          const { file, content } = await currentFile(ctx, b.slug, sid)
          const v = await versions.get(sid, file.rel, b.n as number)
          if (!v) throw new RequestError("unknown version", 404)
          if (v.hash === sha256(content)) {
            return json(res, 409, {
              error: "This is already the current version.",
              code: "current",
            })
          }
          // a restore is a new version, so it can be rolled back as well
          await writeAtomic(file.full, v.content)
          const created = await versions.append(sid, file.rel, {
            content: v.content,
            label: `Restore of v${v.n}`,
            kind: "restore",
            restoredFrom: v.n,
          })
          const list = await versions.list(sid, file.rel)
          json(res, 200, { ok: true, version: created.n, versions: list })
        }),
    },
    {
      method: "GET",
      path: "/__ai/patch",
      handler: (req, res, ctx) =>
        guard(req, res, ctx, async () => {
          const sid = parseSid(query(req).get("sid"))
          const root = path.resolve(ctx.argv.directory)
          let out = ""
          for (const rel of await versions.files(sid)) {
            const full = path.resolve(root, rel)
            if (!full.startsWith(root + path.sep)) continue
            try {
              await versions.sync(sid, rel, await fs.readFile(full, "utf8"))
            } catch {
              // the file is gone: the patch uses the last known version
            }
            const first = await versions.original(sid, rel)
            const last = await versions.head(sid, rel)
            if (!first || !last || first.hash === last.hash) continue
            const git = path.relative(repoRoot, full).split(path.sep).join("/")
            out += createTwoFilesPatch(
              `a/${git}`,
              `b/${git}`,
              first.content,
              last.content,
              "",
              "",
              {
                context: 3,
                headerOptions: FILE_HEADERS_ONLY,
              },
            )
          }
          if (!out)
            return json(res, 404, { error: "No changes in this session yet.", code: "empty" })
          res.writeHead(200, {
            "Content-Type": "text/x-patch; charset=utf-8",
            "Content-Disposition": 'attachment; filename="aichat-session.patch"',
            "Cache-Control": "no-store",
          })
          res.end(out)
        }),
    },
  ]
}
