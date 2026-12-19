import type { IncomingMessage, ServerResponse } from "node:http"

export type AnchorConfidence = "exact" | "normalised" | "fuzzy"

/** an annotation as the browser sends it (`AnnotationInput` + ids) */
export type WireAnnotation = {
  id: string
  n: number
  quote: string
  prefix: string
  suffix: string
  headingId?: string
  blockIndex?: number
  comment: string
  /** the user message this annotation was sent with */
  messageId?: string
}

export type WireMessage = {
  id: string
  role: "user" | "assistant"
  text: string
}

export type ChatRequest = {
  slug: string
  messages: WireMessage[]
  annotations: WireAnnotation[]
}

export type SourceRange = {
  startLine: number
  endLine: number
  confidence: AnchorConfidence
}

export type LocatedAnnotation = WireAnnotation & { range: SourceRange | null }

/** structurally the same as `ServerRoute` in quartz/plugins/types.ts (plugins can't import core) */
export type ServerRoute = {
  method: "GET" | "POST"
  path: `/__${string}`
  handler: (req: IncomingMessage, res: ServerResponse, ctx: RouteCtx) => Promise<void>
}

/** the part of `BuildCtx` the server uses */
export type RouteCtx = {
  argv: { directory: string }
  contentIndex?: ReadonlyMap<string, { filePath: string; title: string }>
}

export type ProviderMessage = { role: "user" | "assistant"; content: string }

export type ProviderRequest = {
  system: string
  messages: ProviderMessage[]
  model: string
  maxTokens: number
}

/** Provider adapter: yields the answer text as it is generated. Aborting the signal cancels the call. */
export interface Provider {
  stream(req: ProviderRequest, signal: AbortSignal): AsyncGenerator<string>
}
