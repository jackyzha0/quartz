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
  /** slug of the page the selected text is transcluded from */
  origin?: string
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
  argv: { directory: string; remoteDevHost?: string }
  contentIndex?: ReadonlyMap<string, IndexEntry>
}

/** the part of a content-index entry the server uses */
export type IndexEntry = {
  filePath: string
  title: string
  links?: string[]
  description?: string
  content?: string
}

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean }

export type ProviderMessage = { role: "user" | "assistant"; content: string | ContentBlock[] }

export type ToolDef = { name: string; description: string; input_schema: Record<string, unknown> }

export type ProviderRequest = {
  system: string
  messages: ProviderMessage[]
  model: string
  maxTokens: number
  tools?: ToolDef[]
}

export type ProviderEvent =
  { type: "text"; text: string } | { type: "tool"; id: string; name: string; input: unknown }

/** Provider adapter: yields the answer as it is generated. Aborting the signal cancels the call. */
export interface Provider {
  stream(req: ProviderRequest, signal: AbortSignal): AsyncGenerator<ProviderEvent>
}
