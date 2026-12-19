import type { IncomingMessage, ServerResponse } from "node:http"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { lookupSetting } from "./dotenv"
import { buildPrompt, parseChatRequest, RequestError } from "./prompt"
import { AnthropicProvider, ProviderError } from "./provider"
import type { Provider, RouteCtx, ServerRoute } from "./types"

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
export async function readSource(
  ctx: RouteCtx,
  slug: string,
): Promise<{ title: string; content: string; hash: string; path: string } | null> {
  const entry = ctx.contentIndex?.get(slug)
  if (!entry) return null
  if (!entry.filePath.toLowerCase().endsWith(".md"))
    return { title: entry.title, content: "", hash: "", path: "" }
  const root = path.resolve(ctx.argv.directory)
  const full = path.resolve(root, entry.filePath)
  if (full !== root && !full.startsWith(root + path.sep)) return null
  try {
    const content = await fs.readFile(full, "utf8")
    return { title: entry.title, content, hash: sha256(content), path: entry.filePath }
  } catch {
    return { title: entry.title, content: "", hash: "", path: "" }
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
      return key ? new AnthropicProvider(key) : null
    })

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
          json(res, 200, { aborted, discarded: [] })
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

          const prompt = buildPrompt({
            title: src.title,
            source:
              src.content ||
              "(this page has no markdown source: it is generated, so it can be discussed but not changed)",
            messages: chat.messages,
            annotations: chat.annotations,
            maxContextTokens: opts.maxContextTokens ?? DEFAULTS.maxContextTokens,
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
            for await (const text of provider.stream(
              {
                system: prompt.system,
                messages: prompt.messages,
                model,
                maxTokens: opts.maxTokens ?? DEFAULTS.maxTokens,
              },
              abort.signal,
            )) {
              send("token", { text })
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
  ]
}
