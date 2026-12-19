import type { IncomingMessage, ServerResponse } from "node:http"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { unifiedDiff } from "./diff"
import { lookupSetting } from "./dotenv"
import { applyEdits, parseProposal } from "./edits"
import { buildPrompt, parseChatRequest, PROPOSE_EDITS_TOOL, RequestError } from "./prompt"
import { ProposalStore } from "./proposals"
import { AnthropicProvider, ProviderError } from "./provider"
import type { Provider, ProviderMessage, RouteCtx, ServerRoute } from "./types"

export type AIChatServerOptions = {
  provider?: "anthropic"
  model?: string
  /** name of the environment variable that holds the API key (read on the server only) */
  apiKeyEnv?: string
  maxContextTokens?: number
  maxTokens?: number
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
    fn: () => Promise<void>,
  ): Promise<void> => {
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
      handler: (req, res) =>
        guard(req, res, async () => {
          json(res, 200, { ready: !!makeProvider(), apiKeyEnv: keyName, model })
        }),
    },
    {
      method: "GET",
      path: "/__ai/source",
      handler: (req, res, ctx) =>
        guard(req, res, async () => {
          const slug = query(req).get("slug") ?? ""
          const src = await readSource(ctx, slug)
          if (!src) return json(res, 404, { error: "unknown page" })
          json(res, 200, { content: src.content, hash: src.hash, path: src.path })
        }),
    },
    {
      method: "POST",
      path: "/__ai/reset",
      handler: (req, res) =>
        guard(req, res, async () => {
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
        guard(req, res, async () => {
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
          const prompt = buildPrompt({
            title: src.title,
            source:
              src.content ||
              "(this page has no markdown source: it is generated, so it can be discussed but not changed)",
            messages: chat.messages,
            annotations: chat.annotations,
            maxContextTokens: opts.maxContextTokens ?? DEFAULTS.maxContextTokens,
            canEdit,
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
        guard(req, res, async () => {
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
          if (sha256(current) !== p.baseHash) {
            p.status = "stale"
            return json(res, 409, {
              error: "The page changed since this proposal was made.",
              code: "stale",
            })
          }
          await writeAtomic(file.full, p.proposedContent)
          p.status = "applied"
          json(res, 200, { ok: true, hash: sha256(p.proposedContent), path: p.path })
        }),
    },
    {
      method: "POST",
      path: "/__ai/reject",
      handler: (req, res) =>
        guard(req, res, async () => {
          const b = (await readBody(req)) as { proposalId?: unknown }
          if (typeof b?.proposalId !== "string") throw new RequestError("proposalId required")
          const p = proposals.get(b.proposalId)
          if (!p) throw new RequestError("unknown proposal", 404)
          if (p.status === "pending") p.status = "rejected"
          json(res, 200, { ok: true })
        }),
    },
  ]
}
