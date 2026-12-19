import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { createRoutes } from "./routes"
import { parseSse } from "./provider"
import type { Provider, ProviderEvent, ProviderMessage, ProviderRequest, RouteCtx } from "./types"

let dir: string
let server: http.Server
let base: string
let seen: { system: string; messages: ProviderMessage[]; tools?: unknown[] } | null = null
const script: {
  fn: ((req: ProviderRequest, round: number) => ProviderEvent[]) | null
  rounds: number
} = { fn: null, rounds: 0 }
let aborted = false

const provider: Provider = {
  async *stream(req, signal) {
    seen = { system: req.system, messages: req.messages, tools: req.tools }
    if (script.fn) {
      yield* script.fn(req, script.rounds++)
      return
    }
    yield { type: "text", text: "Hello " }
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 20)
      signal.addEventListener("abort", () => {
        aborted = true
        clearTimeout(t)
        resolve()
      })
    })
    if (!signal.aborted) yield { type: "text", text: "world" }
  },
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "aichat-"))
  await fs.writeFile(path.join(dir, "page.md"), "# Page\n\nsecond line\n")
  await fs.writeFile(path.join(dir, "secret.txt"), "nope")
  const ctx: RouteCtx = {
    argv: { directory: dir },
    contentIndex: new Map([
      ["page", { filePath: "page.md", title: "Page" }],
      ["evil", { filePath: "../outside.md", title: "Evil" }],
      ["tags/x", { filePath: "tags/x.md", title: "Tag" }],
    ]),
  }
  const routes = createRoutes({}, { provider: () => provider })
  server = http.createServer(async (req, res) => {
    const p = (req.url ?? "").split("?")[0]
    const route = routes.find((r) => r.path === p && r.method === req.method)
    if (!route) return void res.writeHead(404).end()
    await route.handler(req, res, ctx)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(async () => {
  server.close()
  await fs.rm(dir, { recursive: true, force: true })
})

const same = () => ({ origin: base, "content-type": "application/json" })
const chatBody = (extra: object = {}) =>
  JSON.stringify({
    slug: "page",
    messages: [{ id: "m1", role: "user", text: "shorten" }],
    annotations: [
      {
        id: "a",
        n: 1,
        quote: "second line",
        prefix: "",
        suffix: "",
        comment: "c",
        messageId: "m1",
      },
    ],
    ...extra,
  })

async function events(res: Response) {
  const out: { event: string; data: any }[] = []
  const text = await res.text()
  for (const block of text.split("\n\n").filter(Boolean)) {
    const ev = /^event: (.+)$/m.exec(block)?.[1] ?? ""
    const data = /^data: (.+)$/m.exec(block)?.[1]
    out.push({ event: ev, data: data ? JSON.parse(data) : null })
  }
  return out
}

test("source returns the markdown and a hash", async () => {
  const r = await fetch(`${base}/__ai/source?slug=page`, { headers: { origin: base } })
  const j = (await r.json()) as any
  assert.equal(r.status, 200)
  assert.equal(j.content, "# Page\n\nsecond line\n")
  assert.match(j.hash, /^[0-9a-f]{64}$/)
})

test("unknown slugs and path traversal are refused", async () => {
  assert.equal(
    (await fetch(`${base}/__ai/source?slug=nope`, { headers: { origin: base } })).status,
    404,
  )
  assert.equal(
    (await fetch(`${base}/__ai/source?slug=evil`, { headers: { origin: base } })).status,
    404,
  )
  assert.equal(
    (await fetch(`${base}/__ai/source?slug=../secret.txt`, { headers: { origin: base } })).status,
    404,
  )
})

test("cross-origin requests are refused", async () => {
  const r = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: { origin: "http://evil.example", "content-type": "application/json" },
    body: chatBody(),
  })
  assert.equal(r.status, 403)
  const noOrigin = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: chatBody(),
  })
  assert.equal(noOrigin.status, 403)
})

test("chat streams tokens and sends the located document to the provider", async () => {
  const r = await fetch(`${base}/__ai/chat`, { method: "POST", headers: same(), body: chatBody() })
  assert.equal(r.status, 200)
  const ev = await events(r)
  assert.deepEqual(
    ev.map((e) => e.event),
    ["located", "token", "token", "done"],
  )
  assert.equal(ev[0].data.annotations[0].range.startLine, 3)
  assert.equal(
    ev
      .filter((e) => e.event === "token")
      .map((e) => e.data.text)
      .join(""),
    "Hello world",
  )
  assert.match(seen!.system, /second line/)
  assert.match(String(seen!.messages[0].content), /lines="3-3"/)
})

test("bad requests: validation errors, size limit", async () => {
  const bad = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: same(),
    body: chatBody({ messages: [] }),
  })
  assert.equal(bad.status, 400)
  const big = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: same(),
    body: JSON.stringify({ pad: "x".repeat(300_000) }),
  })
  assert.equal(big.status, 413)
})

test("generated pages can be discussed (no source file)", async () => {
  const r = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: same(),
    body: chatBody({ slug: "tags/x", annotations: [] }),
  })
  assert.equal(r.status, 200)
  await r.text()
  assert.match(seen!.system, /no markdown source/)
})

test("reset aborts an in-flight answer", async () => {
  aborted = false
  const chat = fetch(`${base}/__ai/chat`, { method: "POST", headers: same(), body: chatBody() })
  const res = await chat
  const reader = res.body!.getReader()
  await reader.read()
  const reset = await fetch(`${base}/__ai/reset`, {
    method: "POST",
    headers: same(),
    body: JSON.stringify({ slug: "page" }),
  })
  assert.equal(((await reset.json()) as any).aborted, 1)
  while (!(await reader.read()).done);
  assert.equal(aborted, true)
})

test("no API key gives a setup hint", async () => {
  const routes = createRoutes({}, { env: {} })
  const chat = routes.find((r) => r.path === "/__ai/chat")!
  const s = http.createServer(
    (req, res) =>
      void chat.handler(req, res, {
        argv: { directory: dir },
        contentIndex: new Map([["page", { filePath: "page.md", title: "P" }]]),
      }),
  )
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r))
  const b = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  const r = await fetch(`${b}/x`, {
    method: "POST",
    headers: { origin: b, "content-type": "application/json" },
    body: chatBody(),
  })
  assert.equal(r.status, 503)
  assert.equal(((await r.json()) as any).code, "no-key")
  s.close()
})

async function* textOnly(it: AsyncGenerator<ProviderEvent>) {
  for await (const e of it) if (e.type === "text") yield e.text
}

test("parseSse yields text deltas and surfaces errors", async () => {
  const enc = new TextEncoder()
  const stream = (chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        chunks.forEach((x) => c.enqueue(enc.encode(x)))
        c.close()
      },
    })
  const delta = (t: string) =>
    `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: t } })}\n\n`
  const got: string[] = []
  // a delta split across chunks, plus an unrelated event
  const d = delta("héllo")
  for await (const t of textOnly(
    parseSse(
      stream([`event: ping\ndata: {"type":"ping"}\n\n`, d.slice(0, 30), d.slice(30), delta("!")]),
    ),
  ))
    got.push(t)
  assert.deepEqual(got, ["héllo", "!"])
  await assert.rejects(async () => {
    for await (const _ of parseSse(
      stream([`data: {"type":"error","error":{"message":"overloaded"}}\n\n`]),
    ))
      void _
  }, /overloaded/)
})

// ---- M3: proposals -------------------------------------------------------------------------

const ORIGINAL = "# Page\n\nsecond line\n"
const pagePath = () => path.join(dir, "page.md")
const edit = (find: string, replace: string): ProviderEvent => ({
  type: "tool",
  id: "tu_1",
  name: "propose_edits",
  input: { summary: "Rename", edits: [{ find, replace }] },
})
async function propose(events: (round: number) => ProviderEvent[]) {
  await fs.writeFile(pagePath(), ORIGINAL)
  script.fn = (_req, round) => events(round)
  script.rounds = 0
  const res = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: same(),
    body: chatBody({ annotations: [] }),
  })
  const ev = await events_(res)
  script.fn = null
  return ev
}
const events_ = events
const post = (route: string, body: unknown) =>
  fetch(`${base}/__ai/${route}`, { method: "POST", headers: same(), body: JSON.stringify(body) })
const proposalOf = (ev: { event: string; data: any }[]) =>
  ev.find((e) => e.event === "proposal")?.data

test("a propose_edits call becomes a diff proposal, nothing is written yet", async () => {
  const ev = await propose(() => [
    { type: "text", text: "Done. " },
    edit("second line", "2nd line"),
  ])
  assert.deepEqual(
    ev.map((e) => e.event),
    ["located", "token", "proposal", "done"],
  )
  const p = proposalOf(ev)
  assert.match(p.diff, /^@@ -1,3 \+1,3 @@/)
  assert.match(p.diff, /-second line\n\+2nd line/)
  assert.equal(p.frontmatter, false)
  assert.equal(await fs.readFile(pagePath(), "utf8"), ORIGINAL)
  assert.equal((seen!.tools as any[]).length, 1)
})

test("apply writes exactly the proposed content atomically; a second apply is refused", async () => {
  const p = proposalOf(await propose(() => [edit("second line", "2nd line")]))
  const r = await post("apply", { slug: "page", proposalId: p.id, baseHash: p.baseHash })
  assert.equal(r.status, 200)
  assert.equal(await fs.readFile(pagePath(), "utf8"), "# Page\n\n2nd line\n")
  assert.deepEqual(
    (await fs.readdir(dir)).filter((f) => f.endsWith(".tmp")),
    [],
  )
  assert.equal(
    (await post("apply", { slug: "page", proposalId: p.id, baseHash: p.baseHash })).status,
    409,
  )
})

test("a failed edit is retried once with the error fed back", async () => {
  const ev = await propose((round) => [edit(round === 0 ? "no such text" : "second line", "x")])
  assert.deepEqual(
    ev.map((e) => e.event),
    ["located", "retry", "proposal", "done"],
  )
  const last = seen!.messages[seen!.messages.length - 1].content as any[]
  assert.equal(last[0].type, "tool_result")
  assert.equal(last[0].is_error, true)
  assert.match(last[0].content, /not found/)
})

test("after the retry fails the user gets an error, not a proposal", async () => {
  const ev = await propose(() => [edit("no such text", "x")])
  assert.deepEqual(
    ev.map((e) => e.event),
    ["located", "retry", "error", "done"],
  )
  assert.match(ev[2].data.message, /couldn't locate/)
})

test("a proposal made on an older version of the page is stale", async () => {
  const p = proposalOf(await propose(() => [edit("second line", "2nd line")]))
  await fs.writeFile(pagePath(), "# Page\n\nedited elsewhere\n")
  const r = await post("apply", { slug: "page", proposalId: p.id, baseHash: p.baseHash })
  assert.equal(r.status, 409)
  assert.equal(((await r.json()) as any).code, "stale")
  assert.equal(await fs.readFile(pagePath(), "utf8"), "# Page\n\nedited elsewhere\n")
})

test("a rejected proposal cannot be applied", async () => {
  const p = proposalOf(await propose(() => [edit("second line", "2nd line")]))
  assert.equal((await post("reject", { proposalId: p.id })).status, 200)
  assert.equal(
    (await post("apply", { slug: "page", proposalId: p.id, baseHash: p.baseHash })).status,
    409,
  )
  assert.equal(await fs.readFile(pagePath(), "utf8"), ORIGINAL)
  assert.equal((await post("reject", { proposalId: "nope" })).status, 404)
})

test("new conversation drops pending proposals (apply → 404)", async () => {
  const p = proposalOf(await propose(() => [edit("second line", "2nd line")]))
  const reset = (await (await post("reset", { slug: "page" })).json()) as any
  assert.ok(reset.discarded.includes(p.id))
  assert.equal(
    (await post("apply", { slug: "page", proposalId: p.id, baseHash: p.baseHash })).status,
    404,
  )
  assert.equal(await fs.readFile(pagePath(), "utf8"), ORIGINAL)
})

test("apply checks slug and hash", async () => {
  const p = proposalOf(await propose(() => [edit("second line", "2nd line")]))
  assert.equal(
    (await post("apply", { slug: "tags/x", proposalId: p.id, baseHash: p.baseHash })).status,
    404,
  )
  assert.equal(
    (await post("apply", { slug: "page", proposalId: p.id, baseHash: "0".repeat(64) })).status,
    400,
  )
  assert.equal((await post("apply", { slug: "page" })).status, 400)
  assert.equal(await fs.readFile(pagePath(), "utf8"), ORIGINAL)
})

test("generated pages get no edit tool", async () => {
  script.fn = () => [{ type: "text", text: "ok" }]
  const r = await fetch(`${base}/__ai/chat`, {
    method: "POST",
    headers: same(),
    body: chatBody({ slug: "tags/x", annotations: [] }),
  })
  await r.text()
  script.fn = null
  assert.equal(seen!.tools, undefined)
})

test("parseSse assembles a tool call from partial JSON", async () => {
  const enc = new TextEncoder()
  const e = (o: object) => `data: ${JSON.stringify(o)}\n\n`
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const x of [
        e({
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", id: "tu", name: "propose_edits" },
        }),
        e({
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '{"summary":"s","ed' },
        }),
        e({
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: 'its":[]}' },
        }),
        e({ type: "content_block_stop", index: 1 }),
      ])
        c.enqueue(enc.encode(x))
      c.close()
    },
  })
  const got: ProviderEvent[] = []
  for await (const ev of parseSse(body)) got.push(ev)
  assert.deepEqual(got, [
    { type: "tool", id: "tu", name: "propose_edits", input: { summary: "s", edits: [] } },
  ])
})
