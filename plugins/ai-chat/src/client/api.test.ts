import { test } from "node:test"
import assert from "node:assert/strict"
import { ApiError, chat, readEvents } from "./api"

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
      for await (const _ of chat({ baseUrl: "", slug: "s", messages: [], annotations: [] }, f))
        void _
    },
    (e: unknown) => e instanceof ApiError && e.code === "no-key",
  )
})
