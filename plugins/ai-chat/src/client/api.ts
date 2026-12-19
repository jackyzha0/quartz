import type { Annotation, ChatMessage } from "./types"

export type ChatEvent =
  | {
      type: "located"
      annotations: { id: string; range: { startLine: number; endLine: number } | null }[]
    }
  | { type: "token"; text: string }
  | { type: "done" }

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

/** Parses a server-sent-events body into `[event, data]` pairs. */
export async function* readEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<[string, unknown]> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let at: number
      while ((at = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, at)
        buf = buf.slice(at).replace(/^\r?\n\r?\n/, "")
        let event = "message"
        const data: string[] = []
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith("event:")) event = line.slice(6).trim()
          else if (line.startsWith("data:")) data.push(line.slice(5).trimStart())
        }
        if (data.length === 0) continue
        try {
          yield [event, JSON.parse(data.join("\n"))]
        } catch {
          /* ignore malformed block */
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

export type ChatArgs = {
  baseUrl: string
  slug: string
  messages: ChatMessage[]
  annotations: Annotation[]
  signal?: AbortSignal
}

/** POST /__ai/chat and stream the answer. Throws ApiError (code "no-key" when the server has no API key). */
export async function* chat(
  args: ChatArgs,
  fetchImpl: typeof fetch = fetch,
): AsyncGenerator<ChatEvent> {
  const res = await fetchImpl(`${args.baseUrl}/__ai/chat`, {
    method: "POST",
    signal: args.signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      slug: args.slug,
      messages: args.messages.map(({ id, role, text }) => ({ id, role, text })),
      annotations: args.annotations
        .filter((a) => a.messageId)
        .map(({ id, n, quote, prefix, suffix, headingId, blockIndex, comment, messageId }) => ({
          id,
          n,
          quote,
          prefix,
          suffix,
          headingId,
          blockIndex,
          comment,
          messageId,
        })),
    }),
  })
  if (!res.ok || !res.body) {
    let msg = `The server answered ${res.status}`
    let code: string | undefined
    try {
      const j = (await res.json()) as { error?: string; code?: string }
      msg = j.error ?? msg
      code = j.code
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, code)
  }
  for await (const [event, data] of readEvents(res.body)) {
    if (event === "token") yield { type: "token", text: (data as { text: string }).text }
    else if (event === "located") yield { type: "located", annotations: (data as any).annotations }
    else if (event === "error")
      throw new ApiError((data as { message?: string }).message ?? "request failed")
    else if (event === "done") yield { type: "done" }
  }
}

/** Tells the server to cancel the page's in-flight answer (new conversation). Failures are ignored. */
export async function reset(
  baseUrl: string,
  slug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    await fetchImpl(`${baseUrl}/__ai/reset`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug }),
    })
  } catch {
    /* server restarting: the local reset still happens */
  }
}
