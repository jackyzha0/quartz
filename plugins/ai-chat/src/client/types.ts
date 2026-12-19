export const MAX_ANNOTATIONS = 10
export const MAX_QUOTE_CHARS = 2000
export const MAX_COMMENT_CHARS = 1000

export type AnnotationStatus = "draft" | "sent" | "addressed" | "orphaned"

export type Annotation = {
  id: string
  /** stable number within a conversation (#1…#n) */
  n: number
  quote: string
  prefix: string
  suffix: string
  headingId?: string
  blockIndex?: number
  comment: string
  status: AnnotationStatus
  messageId?: string
}

export type ChatMessage = {
  id: string
  role: "user" | "assistant"
  text: string
  annotationIds?: string[]
  ts: number
}

export type Conversation = {
  messages: ChatMessage[]
  annotations: Annotation[]
  draft: string
  nextN: number
}

export type ChatState = {
  v: 1
  open: boolean
  conversations: Record<string, Conversation>
}

export type AnnotationInput = {
  quote: string
  prefix: string
  suffix: string
  headingId?: string
  blockIndex?: number
  comment: string
}
