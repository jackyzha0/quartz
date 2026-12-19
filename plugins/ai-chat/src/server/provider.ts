import type { Provider, ProviderRequest } from "./types"

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

type FetchLike = typeof fetch

/** Anthropic Messages API, streamed. The key is passed in by the server and never leaves it. */
export class AnthropicProvider implements Provider {
  constructor(
    private apiKey: string,
    private baseUrl = "https://api.anthropic.com",
    private fetchImpl: FetchLike = fetch,
  ) {}

  async *stream(req: ProviderRequest, signal: AbortSignal): AsyncGenerator<string> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxTokens,
        stream: true,
        system: req.system,
        messages: req.messages,
      }),
    })
    if (!res.ok || !res.body) {
      let detail = ""
      try {
        const j = (await res.json()) as { error?: { message?: string } }
        detail = j.error?.message ?? ""
      } catch {
        /* not JSON */
      }
      throw new ProviderError(detail || `The AI provider answered ${res.status}`, res.status)
    }
    yield* parseSse(res.body)
  }
}

/** Reads an Anthropic event stream and yields the text deltas. */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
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
        const raw = buf.slice(0, at)
        buf = buf.slice(at).replace(/^\r?\n\r?\n/, "")
        const data = raw
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n")
        if (!data) continue
        let ev: {
          type?: string
          delta?: { type?: string; text?: string }
          error?: { message?: string }
        }
        try {
          ev = JSON.parse(data)
        } catch {
          continue
        }
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
          yield ev.delta.text
        } else if (ev.type === "error") {
          throw new ProviderError(ev.error?.message ?? "The AI provider reported an error")
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}
