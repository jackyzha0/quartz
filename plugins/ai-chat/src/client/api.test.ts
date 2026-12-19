import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ApiError,
  apply,
  chat,
  fetchPatch,
  getVersion,
  listVersions,
  readEvents,
  restore,
  wireText,
} from "./api"

const enc = new TextEncoder()
const body = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      chunks.forEach((x) => c.enqueue(enc.encode(x)))
      c.close()
    },
  })

test("readEvents handles chunk boundaries", async () => {
  const text = `event: token\ndata: {"text":"a"}\n\nevent: done\ndata: {}\n\n`
  const out: unknown[] = []
  for await (const e of readEvents(body([text.slice(0, 17), text.slice(17)]))) out.push(e)
  assert.deepEqual(out, [
    ["token", { text: "a" }],
    ["done", {}],
  ])
})

test("chat sends only sent annotations and yields tokens", async () => {
  let sent: any
  const f = (async (_u: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body))
    return new Response(body([`event: token\ndata: {"text":"hi"}\n\nevent: done\ndata: {}\n\n`]), {
      status: 200,
    })
  }) as unknown as typeof fetch
  const ann = (id: string, messageId?: string) => ({
    id,
    n: 1,
    quote: "q",
    prefix: "",
    suffix: "",
    comment: "",
    status: "sent" as const,
    messageId,
  })
  const got: string[] = []
  for await (const ev of chat(
    {
      baseUrl: "/b",
      slug: "s",
      sid: "session-1",
      messages: [{ id: "m", role: "user", text: "x", ts: 1 }],
      annotations: [ann("a", "m"), ann("b")],
    },
    f,
  ))
    got.push(ev.type)
  assert.deepEqual(got, ["token", "done"])
  assert.deepEqual(
    sent.annotations.map((a: any) => a.id),
    ["a"],
  )
})

test("errors carry the server code", async () => {
  const f = (async () =>
    new Response(JSON.stringify({ error: "no key", code: "no-key" }), {
      status: 503,
    })) as unknown as typeof fetch
  await assert.rejects(
    async () => {
      for await (const _ of chat(
        { baseUrl: "", slug: "s", sid: "session-1", messages: [], annotations: [] },
        f,
      ))
        void _
    },
    (e: unknown) => e instanceof ApiError && e.code === "no-key",
  )
})

const prop = (status: "pending" | "applied" | "rejected" | "stale") => ({
  id: "p1",
  userMessageId: "u",
  summary: 'Shorten "intro"',
  diff: "",
  baseHash: "h",
  frontmatter: false,
  status,
})

test("the model is told what became of a proposal", () => {
  const m = { id: "a", role: "assistant" as const, text: "Done.", proposalId: "p1", ts: 1 }
  assert.equal(
    wireText(m, [prop("applied")]),
    "Done.\n\n[proposed change \"Shorten 'intro'\": applied]",
  )
  assert.equal(
    wireText({ ...m, text: "" }, [prop("rejected")]),
    "[proposed change \"Shorten 'intro'\": rejected]",
  )
  assert.equal(wireText({ ...m, proposalId: undefined }, []), "Done.")
})

test("chat yields proposal and retry events", async () => {
  const f = (async () =>
    new Response(
      body([
        `event: retry\ndata: {}\n\n`,
        `event: proposal\ndata: ${JSON.stringify({ id: "p", baseHash: "h", summary: "s", diff: "d", frontmatter: false })}\n\n`,
        `event: done\ndata: {}\n\n`,
      ]),
      { status: 200 },
    )) as unknown as typeof fetch
  const got: string[] = []
  for await (const ev of chat(
    { baseUrl: "", slug: "s", sid: "session-1", messages: [], annotations: [] },
    f,
  ))
    got.push(ev.type)
  assert.deepEqual(got, ["retry", "proposal", "done"])
})

test("apply maps 409 to stale and 404 to gone", async () => {
  const mk = (status: number, b: object) =>
    (async () => new Response(JSON.stringify(b), { status })) as unknown as typeof fetch
  assert.deepEqual(
    await apply("", "s", { id: "p", baseHash: "h" }, mk(200, { ok: true, hash: "x" })),
    { ok: true, hash: "x" },
  )
  await assert.rejects(
    apply("", "s", { id: "p", baseHash: "h" }, mk(409, { error: "changed", code: "stale" })),
    (e: unknown) => e instanceof ApiError && e.code === "stale",
  )
  await assert.rejects(
    apply("", "s", { id: "p", baseHash: "h" }, mk(404, { error: "unknown proposal" })),
    (e: unknown) => e instanceof ApiError && e.code === "gone",
  )
})

test("history calls send the session id and map errors", async () => {
  const urls: string[] = []
  const f = (status: number, body: unknown, text?: string) =>
    (async (url: string, init?: RequestInit) => {
      urls.push(`${init?.method ?? "GET"} ${url}${init?.body ? " " + init.body : ""}`)
      return new Response(text ?? JSON.stringify(body), { status })
    }) as unknown as typeof fetch
  const list = { path: "a.md", head: 1, versions: [] }
  assert.deepEqual(await listVersions("/b", "sess-1", "a page", f(200, list)), list)
  assert.equal(urls[0], "GET /b/__ai/versions?sid=sess-1&slug=a+page")
  const d = { n: 0, label: "Original", kind: "original", identical: false, diff: "@@" }
  assert.deepEqual(await getVersion("", "sess-1", "p", 0, f(200, d)), d)
  assert.equal(urls[1], "GET /__ai/version?sid=sess-1&slug=p&n=0")
  assert.deepEqual(await restore("", "sess-1", "p", 2, f(200, { version: 3, versions: [] })), {
    version: 3,
    versions: [],
  })
  assert.equal(urls[2], 'POST /__ai/restore {"sid":"sess-1","slug":"p","n":2}')
  await assert.rejects(
    restore("", "sess-1", "p", 2, f(409, { error: "already", code: "current" })),
    (e: unknown) => e instanceof ApiError && e.code === "current",
  )
  assert.equal(await fetchPatch("", "sess-1", f(200, null, "--- a/x\n")), "--- a/x\n")
  await assert.rejects(
    fetchPatch("", "sess-1", f(404, { error: "none", code: "empty" })),
    (e: unknown) => e instanceof ApiError && e.code === "empty",
  )
})

test("error messages stay in the chat and are never sent to the model", async () => {
  let sent: any
  const f = (async (_u: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body))
    return new Response(body([`event: done\ndata: {}\n\n`]), { status: 200 })
  }) as unknown as typeof fetch
  const messages = [
    { id: "u", role: "user" as const, text: "hi", ts: 1 },
    { id: "e", role: "assistant" as const, text: "Rate limited", error: true, ts: 2 },
  ]
  for await (const _ of chat(
    { baseUrl: "", slug: "s", sid: "session-1", messages, annotations: [] },
    f,
  ))
    void _
  assert.deepEqual(
    sent.messages.map((m: any) => m.id),
    ["u"],
  )
})

test("the transclusion origin of an annotation is sent", async () => {
  let sent: any
  const f = (async (_u: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body))
    return new Response(body([`event: done\ndata: {}\n\n`]), { status: 200 })
  }) as unknown as typeof fetch
  const a = {
    id: "a",
    n: 1,
    quote: "q",
    prefix: "",
    suffix: "",
    comment: "",
    status: "sent" as const,
    messageId: "u",
    origin: "other/page",
  }
  for await (const _ of chat(
    {
      baseUrl: "",
      slug: "s",
      sid: "session-1",
      messages: [{ id: "u", role: "user", text: "x", ts: 1 }],
      annotations: [a],
    },
    f,
  ))
    void _
  assert.equal(sent.annotations[0].origin, "other/page")
})
