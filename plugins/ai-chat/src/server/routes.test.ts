import { test, before, after } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { createRoutes } from "./routes"
import { parseSse } from "./provider"
import type { Provider, RouteCtx } from "./types"

let dir: string
let server: http.Server
let base: string
let seen: { system: string; messages: { role: string; content: string }[] } | null = null
let aborted = false

const provider: Provider = {
  async *stream(req, signal) {
    seen = { system: req.system, messages: req.messages }
    yield "Hello "
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 20)
      signal.addEventListener("abort", () => {
        aborted = true
        clearTimeout(t)
        resolve()
      })
    })
    if (!signal.aborted) yield "world"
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
  assert.match(seen!.messages[0].content, /lines="3-3"/)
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
  for await (const t of parseSse(
    stream([`event: ping\ndata: {"type":"ping"}\n\n`, d.slice(0, 30), d.slice(30), delta("!")]),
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
