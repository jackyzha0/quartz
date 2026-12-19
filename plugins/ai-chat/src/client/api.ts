import type { Annotation, ChatMessage, Proposal, VersionMeta } from "./types"

export type ChatEvent =
  | {
      type: "located"
      annotations: { id: string; range: { startLine: number; endLine: number } | null }[]
    }
  | { type: "token"; text: string }
  /** the first attempt failed: discard the text streamed so far */
  | { type: "retry" }
  | { type: "proposal"; proposal: Omit<Proposal, "userMessageId" | "status"> }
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
  /** browser session id (see ChatStore.sessionId) */
  sid: string
  messages: ChatMessage[]
  annotations: Annotation[]
  /** the proposals of the conversation: the model is told what became of each */
  proposals?: Proposal[]
  signal?: AbortSignal
}

/** assistant turn as the server gets it: text plus a note on what happened to its proposal */
export function wireText(m: ChatMessage, proposals: Proposal[] = []): string {
  const p = m.proposalId ? proposals.find((x) => x.id === m.proposalId) : undefined
  if (!p) return m.text
  const note = `[proposed change "${p.summary.replace(/"/g, "'")}": ${p.status}]`
  return m.text ? `${m.text}\n\n${note}` : note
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
      sid: args.sid,
      messages: args.messages
        .filter((m) => !m.error)
        .map((m) => ({
          id: m.id,
          role: m.role,
          text: wireText(m, args.proposals),
        })),
      annotations: args.annotations
        .filter((a) => a.messageId)
        .map(
          ({
            id,
            n,
            quote,
            prefix,
            suffix,
            headingId,
            blockIndex,
            origin,
            comment,
            messageId,
          }) => ({
            id,
            n,
            quote,
            prefix,
            suffix,
            headingId,
            blockIndex,
            origin,
            comment,
            messageId,
          }),
        ),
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
    else if (event === "retry") yield { type: "retry" }
    else if (event === "proposal") yield { type: "proposal", proposal: data as any }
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

/** POST /__ai/apply. Throws ApiError with code "stale" when the page changed, "gone" when the proposal is unknown. */
export async function apply(
  baseUrl: string,
  slug: string,
  proposal: Pick<Proposal, "id" | "baseHash">,
  fetchImpl: typeof fetch = fetch,
): Promise<{ hash: string }> {
  const res = await fetchImpl(`${baseUrl}/__ai/apply`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug, proposalId: proposal.id, baseHash: proposal.baseHash }),
  })
  if (res.ok) return (await res.json()) as { hash: string }
  let msg = `The server answered ${res.status}`
  let code: string | undefined = res.status === 404 ? "gone" : undefined
  try {
    const j = (await res.json()) as { error?: string; code?: string }
    msg = j.error ?? msg
    code = j.code ?? code
  } catch {
    /* not JSON */
  }
  throw new ApiError(msg, code)
}

/** POST /__ai/reject (bookkeeping on the server; failures are ignored) */
export async function reject(
  baseUrl: string,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    await fetchImpl(`${baseUrl}/__ai/reject`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ proposalId: id }),
    })
  } catch {
    /* ignore */
  }
}

async function failure(res: Response): Promise<ApiError> {
  let msg = `The server answered ${res.status}`
  let code: string | undefined
  try {
    const j = (await res.json()) as { error?: string; code?: string }
    msg = j.error ?? msg
    code = j.code
  } catch {
    /* not JSON */
  }
  return new ApiError(msg, code)
}

const q = (params: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()

export type VersionList = { path: string; head: number; versions: VersionMeta[] }

/** GET /__ai/versions: the page's history in this session (v0 is saved on first use) */
export async function listVersions(
  baseUrl: string,
  sid: string,
  slug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VersionList> {
  const res = await fetchImpl(`${baseUrl}/__ai/versions?${q({ sid, slug })}`)
  if (!res.ok) throw await failure(res)
  return (await res.json()) as VersionList
}

export type VersionDetail = {
  n: number
  label: string
  kind: VersionMeta["kind"]
  /** the version is the file as it is now */
  identical: boolean
  /** what restoring this version would change (unified diff, current → version) */
  diff: string
}

/** GET /__ai/version */
export async function getVersion(
  baseUrl: string,
  sid: string,
  slug: string,
  n: number,
  fetchImpl: typeof fetch = fetch,
): Promise<VersionDetail> {
  const res = await fetchImpl(`${baseUrl}/__ai/version?${q({ sid, slug, n })}`)
  if (!res.ok) throw await failure(res)
  return (await res.json()) as VersionDetail
}

/** POST /__ai/restore: writes version n back as a new version. ApiError code "current" when it already is. */
export async function restore(
  baseUrl: string,
  sid: string,
  slug: string,
  n: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ version: number; versions: VersionMeta[] }> {
  const res = await fetchImpl(`${baseUrl}/__ai/restore`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sid, slug, n }),
  })
  if (!res.ok) throw await failure(res)
  return (await res.json()) as { version: number; versions: VersionMeta[] }
}

/** GET /__ai/patch: all session changes as one unified diff for `git apply`. ApiError code "empty" when there are none. */
export async function fetchPatch(
  baseUrl: string,
  sid: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchImpl(`${baseUrl}/__ai/patch?${q({ sid })}`)
  if (!res.ok) throw await failure(res)
  return res.text()
}
