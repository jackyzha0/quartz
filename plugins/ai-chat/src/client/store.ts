import { MAX_ANNOTATIONS, MAX_COMMENT_CHARS, MAX_QUOTE_CHARS } from "./types"
import type {
  Annotation,
  AnnotationInput,
  ChatMessage,
  ChatState,
  Conversation,
  Proposal,
  ProposalStatus,
} from "./types"

export type StorageLike = Pick<Storage, "getItem" | "setItem">

export const STORAGE_KEY = "quartz-aichat:v1"

export type AddResult =
  | { ok: true; annotation: Annotation }
  | { ok: false; reason: "limit" | "quote-empty" | "quote-too-long" }

/** an annotation that has not been sent with a message yet (it may be orphaned on the page) */
export const isPending = (a: Annotation) =>
  !a.messageId && (a.status === "draft" || a.status === "orphaned")

const emptyConversation = (): Conversation => ({
  messages: [],
  annotations: [],
  proposals: [],
  draft: "",
  nextN: 1,
})

let counter = 0
const defaultId = () =>
  `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/**
 * Session store for the AI chat: one conversation per page slug, persisted to sessionStorage.
 * Holds no DOM references so it survives SPA navigation and can be unit tested.
 */
export class ChatStore {
  private state: ChatState
  private listeners = new Set<() => void>()

  constructor(
    private storage: StorageLike | null,
    private genId: () => string = defaultId,
    private now: () => number = Date.now,
  ) {
    this.state = this.load()
  }

  private load(): ChatState {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as ChatState
        if (parsed?.v === 1 && parsed.conversations) {
          // sessions stored before proposals existed
          for (const c of Object.values(parsed.conversations)) c.proposals ??= []
          return parsed
        }
      }
    } catch {
      // corrupted or unavailable storage: start fresh
    }
    return { v: 1, open: false, conversations: {} }
  }

  private commit() {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.state))
    } catch {
      // storage full or blocked: keep working in memory
    }
    this.listeners.forEach((fn) => fn())
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** stable for the life of the tab (sessionStorage), so the server keeps one history per session */
  sessionId(): string {
    if (!this.state.sid) {
      this.state.sid = `${this.genId()}-${this.genId()}`.replace(/[^A-Za-z0-9_-]/g, "")
      try {
        this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.state))
      } catch {}
    }
    return this.state.sid
  }

  isOpen(): boolean {
    return this.state.open
  }

  setOpen(open: boolean) {
    if (this.state.open === open) return
    this.state.open = open
    this.commit()
  }

  /** read-only view; creates nothing */
  peek(slug: string): Conversation {
    return this.state.conversations[slug] ?? emptyConversation()
  }

  private conv(slug: string): Conversation {
    return (this.state.conversations[slug] ??= emptyConversation())
  }

  isEmpty(slug: string): boolean {
    const c = this.peek(slug)
    return c.messages.length === 0 && c.annotations.length === 0 && c.draft.trim() === ""
  }

  setDraft(slug: string, text: string) {
    this.conv(slug).draft = text
    // drafts are saved but do not need to re-render subscribers on every keystroke
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.state))
    } catch {}
  }

  addAnnotation(slug: string, input: AnnotationInput): AddResult {
    const c = this.conv(slug)
    if (!input.quote.trim()) return { ok: false, reason: "quote-empty" }
    if (input.quote.length > MAX_QUOTE_CHARS) return { ok: false, reason: "quote-too-long" }
    const pending = c.annotations.filter(isPending).length
    if (pending >= MAX_ANNOTATIONS) return { ok: false, reason: "limit" }
    const annotation: Annotation = {
      ...input,
      comment: input.comment.slice(0, MAX_COMMENT_CHARS),
      id: this.genId(),
      n: c.nextN++,
      status: "draft",
    }
    c.annotations.push(annotation)
    this.commit()
    return { ok: true, annotation }
  }

  updateAnnotationComment(slug: string, id: string, comment: string) {
    const a = this.conv(slug).annotations.find((x) => x.id === id)
    if (!a) return
    a.comment = comment.slice(0, MAX_COMMENT_CHARS)
    this.commit()
  }

  removeAnnotation(slug: string, id: string) {
    const c = this.conv(slug)
    const before = c.annotations.length
    c.annotations = c.annotations.filter((a) => a.id !== id)
    if (c.annotations.length !== before) this.commit()
  }

  setOrphaned(slug: string, id: string, orphaned: boolean) {
    const a = this.conv(slug).annotations.find((x) => x.id === id)
    if (!a) return
    const next = orphaned ? "orphaned" : a.messageId ? "sent" : "draft"
    if (a.status === next || a.status === "addressed") return
    a.status = next
    this.commit()
  }

  draftAnnotations(slug: string): Annotation[] {
    return this.peek(slug).annotations.filter(isPending)
  }

  /**
   * Adds the user's message and attaches all draft annotations to it.
   * Returns null if there is neither text nor annotation to send.
   */
  sendUser(slug: string, text: string): { message: ChatMessage; annotations: Annotation[] } | null {
    const c = this.conv(slug)
    const attached = c.annotations.filter(isPending)
    const trimmed = text.trim()
    if (!trimmed && attached.length === 0) return null
    const message: ChatMessage = {
      id: this.genId(),
      role: "user",
      text: trimmed,
      annotationIds: attached.map((a) => a.id),
      ts: this.now(),
    }
    for (const a of attached) {
      a.status = "sent"
      a.messageId = message.id
    }
    c.messages.push(message)
    c.draft = ""
    this.commit()
    return { message, annotations: attached.map((a) => ({ ...a })) }
  }

  addAssistant(slug: string, text: string, proposal?: Omit<Proposal, "status">): ChatMessage {
    const message: ChatMessage = {
      id: this.genId(),
      role: "assistant",
      text,
      ts: this.now(),
    }
    const c = this.conv(slug)
    if (proposal) {
      message.proposalId = proposal.id
      c.proposals.push({ ...proposal, status: "pending" })
    }
    c.messages.push(message)
    this.commit()
    return message
  }

  /** an error from the server or the network: kept in the chat so it can be retried */
  addError(slug: string, text: string): ChatMessage {
    const message: ChatMessage = {
      id: this.genId(),
      role: "assistant",
      text,
      error: true,
      ts: this.now(),
    }
    this.conv(slug).messages.push(message)
    this.commit()
    return message
  }

  removeMessage(slug: string, id: string) {
    const c = this.conv(slug)
    const before = c.messages.length
    c.messages = c.messages.filter((m) => m.id !== id)
    if (c.messages.length !== before) this.commit()
  }

  pendingProposals(slug: string): Proposal[] {
    return this.peek(slug).proposals.filter((p) => p.status === "pending")
  }

  setProposalStatus(slug: string, id: string, status: ProposalStatus) {
    const p = this.conv(slug).proposals.find((x) => x.id === id)
    if (!p || p.status === status) return
    p.status = status
    this.commit()
  }

  /** the proposal was applied: the comments it answered are done and lose their page highlight */
  markAddressed(slug: string, userMessageId: string) {
    let changed = false
    for (const a of this.conv(slug).annotations) {
      if (a.messageId === userMessageId && a.status !== "addressed") {
        a.status = "addressed"
        changed = true
      }
    }
    if (changed) this.commit()
  }

  /** "Retry with same comments": the annotations of a message go back to the input as drafts */
  reopenAnnotations(slug: string, userMessageId: string): number {
    let n = 0
    for (const a of this.conv(slug).annotations) {
      if (a.messageId === userMessageId && a.status !== "addressed") {
        a.status = "draft"
        a.messageId = undefined
        n++
      }
    }
    if (n > 0) this.commit()
    return n
  }

  /**
   * Starts a new conversation for one page: clears messages, annotations and the draft.
   * Other pages are untouched. (File version history lives elsewhere and is never reset here.)
   */
  newConversation(slug: string) {
    this.state.conversations[slug] = emptyConversation()
    this.commit()
  }
}
