import type { AIChatStrings } from "../../i18n"
import { ChatStore, isPending } from "../../client/store"
import { findQuote, makeQuote } from "../../client/quote"
import { chat, reset } from "../../client/api"
import { MAX_COMMENT_CHARS } from "../../client/types"
import type { Annotation, AnnotationInput } from "../../client/types"

type Config = { slug: string; title: string; baseUrl: string; strings: AIChatStrings }

const CONTENT_SELECTOR = ".center > article"
const HL_DRAFT = "aichat-annotation"
const HL_SENT = "aichat-annotation-sent"

// ---------------------------------------------------------------------------------------------
// module state: survives SPA navigation (the DOM does not)
// ---------------------------------------------------------------------------------------------

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

const store = new ChatStore(safeSessionStorage())

type Streaming = { slug: string; text: string; abort: AbortController }
let streaming: Streaming | null = null
let activeRender: (() => void) | null = null
let activeStreamUpdate: (() => void) | null = null

// ---------------------------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------------------------

type Props = Record<string, string | boolean | undefined>

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue
    if (k === "text") el.textContent = String(v)
    else el.setAttribute(k, v === true ? "" : v)
  }
  for (const c of children) {
    if (c === null || c === undefined) continue
    el.append(c)
  }
  return el
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s)

// ---------------------------------------------------------------------------------------------
// rendered-text <-> offsets (annotations are stored as text quotes, never as DOM positions)
// ---------------------------------------------------------------------------------------------

type FlatText = {
  text: string
  nodes: { node: Text; start: number }[]
  byNode: Map<Node, number>
}

function flatten(content: Element): FlatText {
  const nodes: FlatText["nodes"] = []
  const byNode = new Map<Node, number>()
  let text = ""
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const parent = n.parentElement
      if (!parent || parent.closest("script, style, .katex-mathml")) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text
    nodes.push({ node: t, start: text.length })
    byNode.set(t, text.length)
    text += t.data
  }
  return { text, nodes, byNode }
}

function pointToOffset(flat: FlatText, node: Node, offset: number): number | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const start = flat.byNode.get(node)
    return start === undefined ? null : start + offset
  }
  const point = document.createRange()
  point.setStart(node, offset)
  point.collapse(true)
  for (const entry of flat.nodes) {
    if (point.comparePoint(entry.node, 0) >= 0) return entry.start
  }
  return flat.text.length
}

function offsetToPoint(flat: FlatText, offset: number, isEnd: boolean): [Text, number] | null {
  for (let i = flat.nodes.length - 1; i >= 0; i--) {
    const { node, start } = flat.nodes[i]
    const inside = isEnd ? offset > start : offset >= start
    if (inside) {
      const local = offset - start
      if (local <= node.data.length) return [node, local]
    }
  }
  return null
}

function rangeFromSpan(flat: FlatText, start: number, end: number): Range | null {
  const s = offsetToPoint(flat, start, false)
  const e = offsetToPoint(flat, end, true)
  if (!s || !e) return null
  const r = document.createRange()
  r.setStart(s[0], s[1])
  r.setEnd(e[0], e[1])
  return r
}

type SelectionInfo = { input: Omit<AnnotationInput, "comment">; rect: DOMRect }

function readSelection(root: HTMLElement): SelectionInfo | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return null
  const range = sel.getRangeAt(0)
  const content = document.querySelector(CONTENT_SELECTOR)
  if (!content || !content.contains(range.commonAncestorContainer)) return null
  if (root.contains(range.commonAncestorContainer)) return null

  const flat = flatten(content)
  let start = pointToOffset(flat, range.startContainer, range.startOffset)
  let end = pointToOffset(flat, range.endContainer, range.endOffset)
  if (start === null || end === null || end <= start) return null
  while (start < end && /\s/.test(flat.text[start])) start++
  while (end > start && /\s/.test(flat.text[end - 1])) end--
  if (end <= start) return null

  const { quote, prefix, suffix } = makeQuote(flat.text, start, end)

  const anchorNode = flat.nodes.find((n) => n.start <= start && start < n.start + n.node.length)
  const anchorEl = anchorNode?.node.parentElement ?? null
  let headingId: string | undefined
  let blockIndex: number | undefined
  if (anchorEl) {
    const headings = Array.from(content.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"))
    for (const hd of headings) {
      if (
        hd === anchorEl ||
        hd.compareDocumentPosition(anchorEl) & Node.DOCUMENT_POSITION_FOLLOWING
      ) {
        if (hd.id) headingId = hd.id
      }
    }
    const blocks = Array.from(
      content.querySelectorAll("p,li,pre,blockquote,td,th,h1,h2,h3,h4,h5,h6"),
    )
    const block = anchorEl.closest("p,li,pre,blockquote,td,th,h1,h2,h3,h4,h5,h6")
    const idx = block ? blocks.indexOf(block) : -1
    if (idx >= 0) blockIndex = idx
  }

  const rects = range.getClientRects()
  const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect()
  return { input: { quote, prefix, suffix, headingId, blockIndex }, rect }
}

// ---------------------------------------------------------------------------------------------
// mounting: runs on every SPA navigation
// ---------------------------------------------------------------------------------------------

type HighlightRegistry = Map<string, unknown>
const highlightApi = (): {
  registry: HighlightRegistry
  Highlight: new (...r: Range[]) => unknown
} | null => {
  const reg = (CSS as unknown as { highlights?: HighlightRegistry }).highlights
  const Hl = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  return reg && Hl ? { registry: reg, Highlight: Hl } : null
}

function mount(root: HTMLElement, cfg: Config) {
  const t = cfg.strings
  const slug = cfg.slug
  const balloon = root.querySelector<HTMLButtonElement>(".aichat-balloon")!
  const badge = root.querySelector<HTMLElement>(".aichat-badge")!

  // ---- dialog ----
  const newBtn = h("button", {
    type: "button",
    class: "aichat-icon-btn aichat-new",
    title: t.newConversation,
    "aria-label": t.newConversation,
    text: "＋",
  })
  const closeBtn = h("button", {
    type: "button",
    class: "aichat-icon-btn aichat-close",
    title: t.close,
    "aria-label": t.close,
    text: "×",
  })
  const messages = h("div", { class: "aichat-messages", "aria-live": "polite" })
  const confirmText = h("span", { text: t.confirmNew })
  const confirmYes = h("button", {
    type: "button",
    class: "aichat-btn primary",
    text: t.confirmYes,
  })
  const confirmNo = h("button", { type: "button", class: "aichat-btn", text: t.confirmNo })
  const confirmBar = h(
    "div",
    { class: "aichat-confirm", role: "alertdialog", hidden: true },
    confirmText,
    h("div", { class: "aichat-confirm-actions" }, confirmYes, confirmNo),
  )
  const chips = h("div", { class: "aichat-chips", "aria-label": t.annotationsLabel })
  const input = h("textarea", {
    class: "aichat-input",
    rows: "2",
    placeholder: t.inputPlaceholder,
    "aria-label": t.inputPlaceholder,
  })
  const sendBtn = h("button", {
    type: "submit",
    class: "aichat-btn primary aichat-send",
    text: t.send,
  })
  const form = h("form", { class: "aichat-form" }, input, sendBtn)
  const dialog = h(
    "section",
    { class: "aichat-dialog", role: "dialog", "aria-label": t.title, hidden: true },
    h(
      "header",
      { class: "aichat-header" },
      h(
        "div",
        { class: "aichat-heading" },
        h("strong", { text: t.title }),
        h("span", { class: "aichat-page", text: cfg.title }),
      ),
      h("div", { class: "aichat-header-actions" }, newBtn, closeBtn),
    ),
    messages,
    confirmBar,
    chips,
    form,
  )

  // ---- selection button, comment popover, annotation tooltip ----
  const selBtn = h("button", {
    type: "button",
    class: "aichat-selection-btn",
    hidden: true,
    text: `💬 ${t.commentButton}`,
  })
  const popText = h("textarea", {
    class: "aichat-pop-input",
    rows: "3",
    maxlength: String(MAX_COMMENT_CHARS),
    placeholder: t.commentPlaceholder,
    "aria-label": t.commentPlaceholder,
  })
  const popError = h("div", { class: "aichat-pop-error", role: "alert", hidden: true })
  const popAdd = h("button", { type: "button", class: "aichat-btn primary", text: t.commentAdd })
  const popCancel = h("button", { type: "button", class: "aichat-btn", text: t.commentCancel })
  const pop = h(
    "div",
    { class: "aichat-popover", role: "dialog", "aria-label": t.commentButton, hidden: true },
    popText,
    popError,
    h("div", { class: "aichat-pop-actions" }, popAdd, popCancel),
  )
  const tip = h("div", { class: "aichat-tooltip", hidden: true })

  root.append(dialog, selBtn, pop, tip)

  // ---- local UI state (per mount) ----
  let current: SelectionInfo | null = null
  let captured: SelectionInfo | null = null
  let popState: { info: SelectionInfo | null; editId?: string } | null = null
  let confirming = false
  let inSync = false
  let ranges = new Map<string, Range>()
  let lastMessageCount = -1

  const conv = () => store.peek(slug)

  // ---- highlights ----
  function syncHighlights() {
    const api = highlightApi()
    const content = document.querySelector(CONTENT_SELECTOR)
    ranges = new Map()
    if (!content) return
    const flat = flatten(content)
    const draft: Range[] = []
    const sent: Range[] = []
    const orphanChanges: [string, boolean][] = []
    for (const a of conv().annotations) {
      if (a.status === "addressed") continue
      const span = findQuote(flat.text, a)
      const r = span ? rangeFromSpan(flat, span.start, span.end) : null
      if (!r) {
        if (a.status !== "orphaned") orphanChanges.push([a.id, true])
        continue
      }
      if (a.status === "orphaned") orphanChanges.push([a.id, false])
      ranges.set(a.id, r)
      ;(a.messageId ? sent : draft).push(r)
    }
    if (api) {
      api.registry.set(HL_DRAFT, new api.Highlight(...draft))
      api.registry.set(HL_SENT, new api.Highlight(...sent))
    }
    if (orphanChanges.length > 0) {
      inSync = true
      for (const [id, orphaned] of orphanChanges) store.setOrphaned(slug, id, orphaned)
      inSync = false
      render()
    }
  }

  // ---- rendering ----
  function annotationLine(a: Annotation): HTMLElement {
    return h(
      "div",
      {
        class: "aichat-ann" + (a.status === "orphaned" ? " orphaned" : ""),
        title: a.status === "orphaned" ? t.orphaned : undefined,
      },
      h("span", { class: "aichat-ann-n", text: `#${a.n}` }),
      h("span", { class: "aichat-ann-quote", text: `“${clip(a.quote, 80)}”` }),
      h("span", { class: "aichat-ann-comment", text: a.comment || t.noComment }),
    )
  }

  function bubble(
    role: "user" | "assistant",
    text: string,
    anns: Annotation[] = [],
    extraClass = "",
  ): HTMLElement {
    const el = h(
      "div",
      { class: `aichat-msg ${role} ${extraClass}`.trim() },
      h("div", { class: "aichat-role", text: role === "user" ? t.you : t.assistant }),
    )
    if (anns.length > 0) {
      el.append(h("div", { class: "aichat-msg-anns" }, ...anns.map(annotationLine)))
    }
    if (text) el.append(h("div", { class: "aichat-text", text }))
    else if (extraClass.includes("aichat-streaming")) el.append(h("div", { class: "aichat-text" }))
    return el
  }

  function renderMessages() {
    const c = conv()
    const stickToBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80
    messages.replaceChildren()
    const live = streaming && streaming.slug === slug ? streaming : null
    if (c.messages.length === 0 && !live) {
      messages.append(
        h(
          "div",
          { class: "aichat-empty" },
          h("p", { text: t.emptyTitle }),
          h(
            "div",
            { class: "aichat-suggestions" },
            ...t.suggestions.map((s) => {
              const b = h("button", { type: "button", class: "aichat-suggestion", text: s })
              b.addEventListener("click", () => {
                input.value = s
                store.setDraft(slug, s)
                input.focus()
              })
              return b
            }),
          ),
        ),
      )
    }
    for (const m of c.messages) {
      const anns = (m.annotationIds ?? [])
        .map((id) => c.annotations.find((a) => a.id === id))
        .filter((a): a is Annotation => !!a)
      messages.append(bubble(m.role, m.text, anns))
    }
    if (live) messages.append(bubble("assistant", live.text, [], "aichat-streaming"))
    if (stickToBottom || c.messages.length !== lastMessageCount)
      messages.scrollTop = messages.scrollHeight
    lastMessageCount = c.messages.length
  }

  function renderChips() {
    chips.replaceChildren()
    for (const a of store.draftAnnotations(slug)) {
      const body = h(
        "button",
        { type: "button", class: "aichat-chip-body" },
        h("span", { class: "aichat-ann-n", text: `#${a.n}` }),
        h("span", { class: "aichat-ann-quote", text: `“${clip(a.quote, 60)}”` }),
        h("span", { class: "aichat-ann-comment", text: a.comment || t.noComment }),
      )
      body.addEventListener("click", () =>
        ranges
          .get(a.id)
          ?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" }),
      )
      const rm = h("button", {
        type: "button",
        class: "aichat-chip-remove",
        "aria-label": `${t.remove} #${a.n}`,
        title: t.remove,
        text: "✕",
      })
      rm.addEventListener("click", () => store.removeAnnotation(slug, a.id))
      chips.append(
        h(
          "div",
          {
            class: "aichat-chip" + (a.status === "orphaned" ? " orphaned" : ""),
            title: a.status === "orphaned" ? t.orphaned : undefined,
          },
          body,
          rm,
        ),
      )
    }
  }

  function render() {
    if (inSync) return
    const open = store.isOpen()
    dialog.hidden = !open
    balloon.setAttribute("aria-expanded", String(open))
    const pending = store.draftAnnotations(slug).length
    badge.hidden = pending === 0
    badge.textContent = String(pending)
    newBtn.disabled = store.isEmpty(slug) && !(streaming && streaming.slug === slug)
    confirmBar.hidden = !confirming
    sendBtn.disabled = !!streaming
    if (input.value !== conv().draft) input.value = conv().draft
    renderMessages()
    renderChips()
    syncHighlights()
  }

  // ---- new conversation ----
  function startNew() {
    if (streaming && streaming.slug === slug) {
      const s = streaming
      streaming = null
      s.abort.abort()
    }
    void reset(cfg.baseUrl, slug)
    confirming = false
    store.newConversation(slug) // clears messages, annotations, draft of this page only
    input.value = ""
    render()
    if (store.isOpen()) input.focus()
  }

  function requestNew() {
    if (newBtn.disabled) return
    if (streaming && streaming.slug === slug) {
      confirming = true
      render()
      confirmYes.focus()
    } else {
      startNew()
    }
  }

  // ---- sending ----
  async function send() {
    if (streaming) return
    const sent = store.sendUser(slug, input.value)
    if (!sent) return
    input.value = ""
    const s: Streaming = { slug, text: "", abort: new AbortController() }
    streaming = s
    render()
    try {
      for await (const ev of chat({
        baseUrl: cfg.baseUrl,
        slug: s.slug,
        messages: conv().messages,
        annotations: conv().annotations,
        signal: s.abort.signal,
      })) {
        if (ev.type !== "token") continue
        s.text += ev.text
        activeStreamUpdate?.()
      }
      store.addAssistant(s.slug, s.text)
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        store.addAssistant(s.slug, e instanceof Error ? e.message : String(e))
    } finally {
      if (streaming === s) streaming = null
      activeRender?.()
    }
  }

  activeStreamUpdate = () => {
    const el = messages.querySelector(".aichat-streaming .aichat-text")
    if (!el || !streaming) return
    el.textContent = streaming.text
    messages.scrollTop = messages.scrollHeight
  }

  // ---- popover (add / edit comment) ----
  function placeNear(el: HTMLElement, rect: DOMRect, below: boolean) {
    const margin = 8
    el.style.left = "0px"
    el.style.top = "0px"
    const w = el.offsetWidth
    const hgt = el.offsetHeight
    let left = Math.min(Math.max(margin, rect.left), window.innerWidth - w - margin)
    let top = below ? rect.bottom + margin : rect.top - hgt - margin
    if (top < margin) top = rect.bottom + margin
    if (top + hgt > window.innerHeight - margin)
      top = Math.max(margin, window.innerHeight - hgt - margin)
    left = Math.max(margin, left)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }

  function openPopover(info: SelectionInfo | null, rect: DOMRect, edit?: Annotation) {
    popState = { info, editId: edit?.id }
    popText.value = edit?.comment ?? ""
    popError.hidden = true
    popAdd.textContent = edit ? t.commentSave : t.commentAdd
    selBtn.hidden = true
    tip.hidden = true
    pop.hidden = false
    placeNear(pop, rect, true)
    popText.focus()
  }

  function closePopover() {
    pop.hidden = true
    popState = null
  }

  function submitPopover() {
    if (!popState) return
    const comment = popText.value.trim()
    if (popState.editId) {
      store.updateAnnotationComment(slug, popState.editId, comment)
      closePopover()
      return
    }
    if (!popState.info) return
    const res = store.addAnnotation(slug, { ...popState.info.input, comment })
    if (!res.ok) {
      popError.textContent = res.reason === "limit" ? t.limitReached : t.quoteTooLong
      popError.hidden = false
      return
    }
    closePopover()
    window.getSelection()?.removeAllRanges()
    current = null
    captured = null
    store.setOpen(true)
    input.focus()
  }

  popAdd.addEventListener("click", submitPopover)
  popCancel.addEventListener("click", closePopover)
  popText.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      submitPopover()
    }
  })

  // ---- selection tracking ----
  let selTimer: number | undefined
  function updateSelectionButton() {
    window.clearTimeout(selTimer)
    selTimer = window.setTimeout(() => {
      if (popState) return
      const info = readSelection(root)
      current = info
      if (!info) {
        selBtn.hidden = true
        return
      }
      selBtn.hidden = false
      placeNear(selBtn, info.rect, false)
    }, 120)
  }

  selBtn.addEventListener("pointerdown", () => {
    captured = current
  })
  selBtn.addEventListener("mousedown", (e) => e.preventDefault()) // keep the text selected
  selBtn.addEventListener("click", () => {
    const info = captured ?? current
    if (info) openPopover(info, info.rect)
  })

  // ---- tooltip on annotated passages ----
  function pointToRangeHit(x: number, y: number): string | null {
    let node: Node | null = null
    let offset = 0
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    }
    if (doc.caretPositionFromPoint) {
      const p = doc.caretPositionFromPoint(x, y)
      if (p) ({ offsetNode: node, offset } = p)
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y)
      if (r) ({ startContainer: node, startOffset: offset } = r)
    }
    if (!node) return null
    for (const [id, r] of ranges) {
      try {
        if (r.isPointInRange(node, offset)) return id
      } catch {}
    }
    return null
  }

  function showTooltip(a: Annotation, x: number, y: number) {
    tip.replaceChildren(annotationLine(a))
    if (isPending(a)) {
      const edit = h("button", { type: "button", class: "aichat-btn", text: t.edit })
      const rm = h("button", { type: "button", class: "aichat-btn", text: t.remove })
      edit.addEventListener("click", () => {
        tip.hidden = true
        openPopover(null, new DOMRect(x, y, 0, 0), a)
      })
      rm.addEventListener("click", () => {
        tip.hidden = true
        store.removeAnnotation(slug, a.id)
      })
      tip.append(h("div", { class: "aichat-tip-actions" }, edit, rm))
    }
    tip.hidden = false
    placeNear(tip, new DOMRect(x, y, 0, 0), true)
  }

  const content = document.querySelector(CONTENT_SELECTOR)
  const onContentClick = (e: MouseEvent) => {
    if (!window.getSelection()?.isCollapsed) return
    const id = pointToRangeHit(e.clientX, e.clientY)
    const a = id ? conv().annotations.find((x) => x.id === id) : undefined
    if (a) showTooltip(a, e.clientX, e.clientY)
    else tip.hidden = true
  }
  content?.addEventListener("click", onContentClick as EventListener)

  // ---- wiring ----
  balloon.addEventListener("click", () => {
    store.setOpen(!store.isOpen())
    if (store.isOpen()) input.focus()
  })
  closeBtn.addEventListener("click", () => {
    store.setOpen(false)
    balloon.focus()
  })
  newBtn.addEventListener("click", requestNew)
  confirmYes.addEventListener("click", startNew)
  confirmNo.addEventListener("click", () => {
    confirming = false
    render()
  })
  input.addEventListener("input", () => store.setDraft(slug, input.value))
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault()
      void send()
    }
  })
  form.addEventListener("submit", (e) => {
    e.preventDefault()
    void send()
  })

  const onKeydown = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.altKey && e.key.toLowerCase() === "m") {
      const info = current ?? readSelection(root)
      if (info) {
        e.preventDefault()
        openPopover(info, info.rect)
      }
      return
    }
    if (e.key === "Escape") {
      if (!pop.hidden) {
        closePopover()
        e.preventDefault()
      } else if (!tip.hidden) {
        tip.hidden = true
      } else if (store.isOpen() && dialog.contains(document.activeElement)) {
        store.setOpen(false)
        balloon.focus()
        e.preventDefault()
      }
      return
    }
    if (
      mod &&
      e.shiftKey &&
      e.key.toLowerCase() === "o" &&
      dialog.contains(document.activeElement)
    ) {
      e.preventDefault()
      requestNew()
      return
    }
    if (e.key === "Tab" && store.isOpen() && dialog.contains(document.activeElement)) {
      const f = Array.from(
        dialog.querySelectorAll<HTMLElement>("button:not([disabled]), textarea"),
      ).filter((el) => el.offsetParent !== null)
      if (f.length === 0) return
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  const onDocPointerDown = (e: Event) => {
    const target = e.target as Node
    if (!tip.hidden && !tip.contains(target)) tip.hidden = true
  }
  const onScroll = () => {
    selBtn.hidden = true
    tip.hidden = true
  }

  document.addEventListener("selectionchange", updateSelectionButton)
  document.addEventListener("keydown", onKeydown)
  document.addEventListener("pointerdown", onDocPointerDown)
  window.addEventListener("scroll", onScroll, { passive: true })

  const unsubscribe = store.subscribe(render)
  activeRender = render

  window.addCleanup(() => {
    unsubscribe()
    window.clearTimeout(selTimer)
    document.removeEventListener("selectionchange", updateSelectionButton)
    document.removeEventListener("keydown", onKeydown)
    document.removeEventListener("pointerdown", onDocPointerDown)
    window.removeEventListener("scroll", onScroll)
    content?.removeEventListener("click", onContentClick as EventListener)
    const api = highlightApi()
    api?.registry.delete(HL_DRAFT)
    api?.registry.delete(HL_SENT)
    if (activeRender === render) activeRender = null
    activeStreamUpdate = null
  })

  render()
  if (store.isOpen()) input.focus({ preventScroll: true })
}

document.addEventListener("nav", () => {
  const root = document.getElementById("aichat-root")
  if (!root) return // not rendered (production build)
  try {
    mount(root, JSON.parse(root.dataset.aichat ?? "null") as Config)
  } catch (err) {
    console.error("[aichat] failed to start", err)
  }
})
