import type { AIChatStrings } from "../../i18n"
import { ChatStore, isPending } from "../../client/store"
import { findQuote, makeQuote } from "../../client/quote"
import {
  ApiError,
  apply,
  chat,
  fetchPatch,
  getVersion,
  listVersions,
  reject,
  reset,
  restore,
} from "../../client/api"
import type { VersionDetail } from "../../client/api"
import { formatDelta, versionTitle } from "../../client/history"
import { parseDiff } from "../../client/diffview"
import { giveConsent, hasConsent } from "../../client/consent"
import { parseMarkdown } from "../../client/markdown"
import type { Block, Inline } from "../../client/markdown"
import { MAX_COMMENT_CHARS } from "../../client/types"
import type { Annotation, AnnotationInput, Proposal, VersionMeta } from "../../client/types"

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

function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const store = new ChatStore(safeSessionStorage())
/** the user has read the notice that page text goes to the AI provider (remembered in localStorage) */
let consented = hasConsent(safeLocalStorage())

type Streaming = {
  slug: string
  text: string
  abort: AbortController
  userMessageId: string
  proposal?: Omit<Proposal, "userMessageId" | "status">
}
/** proposals being applied right now, and why the last attempt failed (module scope: survives navigation) */
const applying = new Set<string>()
const applyErrors = new Map<string, string>()
/** the proposal open in the full-screen review (module scope, like the chat itself) */
let reviewId: string | null = null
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
// markdown answers: built from parsed data with textContent only, never innerHTML
// ---------------------------------------------------------------------------------------------

function inlineNodes(list: Inline[]): Node[] {
  return list.map((n): Node => {
    switch (n.t) {
      case "text":
        return document.createTextNode(n.v)
      case "code":
        return h("code", { text: n.v })
      case "br":
        return document.createElement("br")
      case "strong":
        return h("strong", {}, ...inlineNodes(n.c))
      case "em":
        return h("em", {}, ...inlineNodes(n.c))
      case "link":
        return h(
          "a",
          { href: n.href, target: "_blank", rel: "noopener noreferrer" },
          ...inlineNodes(n.c),
        )
    }
  })
}

function blockNode(b: Block): Node {
  switch (b.t) {
    case "p":
      return h("p", {}, ...inlineNodes(b.c))
    case "h":
      return h(
        "div",
        { class: `aichat-md-h aichat-md-h${Math.min(b.level, 4)}` },
        ...inlineNodes(b.c),
      )
    case "ul":
    case "ol":
      return h(b.t, {}, ...b.items.map((item) => h("li", {}, ...inlineNodes(item))))
    case "quote":
      return h("blockquote", {}, ...inlineNodes(b.c))
    case "pre":
      return h("pre", {}, h("code", { text: b.v }))
  }
}

function renderMarkdown(into: HTMLElement, text: string) {
  into.replaceChildren(...parseMarkdown(text).map(blockNode))
}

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

/** Quartz keeps the slug of the open page on <body> */
const currentSlug = () => document.body.dataset.slug ?? ""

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
  // text shown here but transcluded from another page cannot be changed from this page
  const originSlug = anchorEl
    ?.closest(".transclude")
    ?.querySelector(".transclude-inner")
    ?.getAttribute("data-slug")
  const origin = originSlug && originSlug !== currentSlug() ? originSlug : undefined

  return { input: { quote, prefix, suffix, headingId, blockIndex, origin }, rect }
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
  const historyBtn = h("button", {
    type: "button",
    class: "aichat-icon-btn aichat-history-btn",
    title: t.history,
    "aria-label": t.history,
    text: "⟲",
  })
  const historyClose = h("button", {
    type: "button",
    class: "aichat-icon-btn",
    title: t.close,
    "aria-label": t.close,
    text: "×",
  })
  const patchBtn = h("button", { type: "button", class: "aichat-btn", text: t.downloadPatch })
  const historyBody = h("div", { class: "aichat-history-body", "aria-live": "polite" })
  const historyPanel = h(
    "section",
    { class: "aichat-history", "aria-label": t.historyTitle, hidden: true },
    h(
      "header",
      { class: "aichat-header" },
      h(
        "div",
        { class: "aichat-heading" },
        h("strong", { text: t.historyTitle }),
        h("span", { class: "aichat-page", text: cfg.title }),
      ),
      h("div", { class: "aichat-header-actions" }, patchBtn, historyClose),
    ),
    historyBody,
  )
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
  const consentOk = h("button", { type: "button", class: "aichat-btn primary", text: t.consentOk })
  const consentBar = h(
    "div",
    { class: "aichat-consent", role: "region", "aria-label": t.consentTitle, hidden: true },
    h("strong", { text: t.consentTitle }),
    h("p", { text: t.consentText }),
    consentOk,
  )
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
      h("div", { class: "aichat-header-actions" }, historyBtn, newBtn, closeBtn),
    ),
    messages,
    confirmBar,
    chips,
    consentBar,
    form,
    historyPanel,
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

  // ---- full-screen review of one proposal ----
  const reviewClose = h("button", {
    type: "button",
    class: "aichat-icon-btn aichat-review-close",
    title: t.close,
    "aria-label": t.close,
    text: "×",
  })
  const reviewBody = h("div", { class: "aichat-review-body" })
  const review = h(
    "section",
    {
      class: "aichat-review",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": t.reviewTitle,
      hidden: true,
    },
    h(
      "header",
      { class: "aichat-header aichat-review-head" },
      h(
        "div",
        { class: "aichat-heading" },
        h("strong", { text: t.reviewTitle }),
        h("span", { class: "aichat-page", text: cfg.title }),
      ),
      reviewClose,
    ),
    reviewBody,
  )

  root.append(dialog, review, selBtn, pop, tip)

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
    if (role === "assistant" && !extraClass.includes("error")) {
      const body = h("div", { class: "aichat-text aichat-md" })
      if (text) renderMarkdown(body, text)
      if (text || extraClass.includes("aichat-streaming")) el.append(body)
    } else if (text) {
      el.append(h("div", { class: "aichat-text", text }))
    }
    return el
  }

  function diffView(diff: string, full = false): HTMLElement {
    const view = h("div", {
      class: "aichat-diff" + (full ? " full" : ""),
      role: "region",
      "aria-label": t.proposalTitle,
    })
    const hunks = parseDiff(diff)
    if (hunks.length === 0) view.append(h("div", { class: "aichat-hunk-head", text: t.diffEmpty }))
    for (const hunk of hunks) {
      view.append(h("div", { class: "aichat-hunk-head", text: hunk.header }))
      for (const line of hunk.lines) {
        const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "
        const body = h("span", { class: "aichat-dtext" })
        for (const seg of line.segments) {
          body.append(
            seg.changed ? h("mark", { text: seg.text }) : document.createTextNode(seg.text),
          )
        }
        view.append(
          h(
            "div",
            { class: `aichat-dl ${line.kind}` },
            h("span", { class: "aichat-sign", text: sign }),
            body,
          ),
        )
      }
    }
    return view
  }

  function proposalCard(p: Proposal, full = false): HTMLElement {
    const busy = applying.has(p.id)
    const label = {
      pending: t.statusPending,
      applied: t.statusApplied,
      rejected: t.statusRejected,
      stale: t.statusStale,
    }[p.status]
    const card = h(
      "div",
      { class: `aichat-proposal ${p.status}` },
      h(
        "div",
        { class: "aichat-proposal-head" },
        h("strong", { text: t.proposalTitle }),
        h("span", { class: `aichat-status ${p.status}`, text: label }),
      ),
      h("div", { class: "aichat-proposal-summary", text: p.summary }),
    )
    if (!full) {
      const expand = h("button", {
        type: "button",
        class: "aichat-icon-btn aichat-expand",
        title: t.expand,
        "aria-label": t.expand,
        text: "⤢",
      })
      expand.addEventListener("click", () => openReview(p))
      card.querySelector(".aichat-proposal-head")?.append(expand)
    }
    if (p.frontmatter)
      card.append(h("div", { class: "aichat-warn", text: `⚠ ${t.frontmatterWarning}` }))
    card.append(diffView(p.diff, full))
    const error = applyErrors.get(p.id)
    if (error) card.append(h("div", { class: "aichat-proposal-error", role: "alert", text: error }))
    const actions = h("div", { class: "aichat-proposal-actions" })
    if (p.status === "pending") {
      const applyBtn = h("button", {
        type: "button",
        class: "aichat-btn primary",
        text: busy ? t.applying : t.apply,
        disabled: busy,
      })
      const rejectBtn = h("button", {
        type: "button",
        class: "aichat-btn",
        text: t.reject,
        disabled: busy,
      })
      applyBtn.addEventListener("click", () => void applyProposal(p))
      rejectBtn.addEventListener("click", () => rejectProposal(p))
      actions.append(applyBtn, rejectBtn)
    } else if (p.status === "applied") {
      card.append(h("div", { class: "aichat-proposal-note", text: t.appliedHint }))
    } else if (p.status === "stale") {
      card.append(h("div", { class: "aichat-proposal-note", text: t.staleHint }))
      const again = h("button", {
        type: "button",
        class: "aichat-btn primary",
        text: t.regenerate,
        disabled: !!streaming,
      })
      again.addEventListener("click", () => {
        input.value = t.regeneratePrompt
        void send()
      })
      actions.append(again)
    } else if (
      p.status === "rejected" &&
      conv().annotations.some((a) => a.messageId === p.userMessageId && a.status !== "addressed")
    ) {
      const retry = h("button", { type: "button", class: "aichat-btn", text: t.retryComments })
      retry.addEventListener("click", () => {
        store.reopenAnnotations(slug, p.userMessageId)
        input.focus()
      })
      actions.append(retry)
    }
    if (actions.childNodes.length > 0) card.append(actions)
    return card
  }

  // ---- history (versions of this page in this session) ----
  let historyOpen = false
  let hist: { versions: VersionMeta[]; head: number } | null = null
  let selected: number | null = null
  let detail: VersionDetail | null = null
  let histError = ""
  let histNote = ""
  let histBusy = false
  const sid = () => store.sessionId()
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

  async function loadHistory() {
    histError = ""
    try {
      const list = await listVersions(cfg.baseUrl, sid(), slug)
      hist = { versions: list.versions, head: list.head }
    } catch (e) {
      histError = `${t.historyFailed} ${errText(e)}`
    }
    renderHistory()
  }

  function openHistory() {
    historyOpen = true
    selected = null
    detail = null
    histNote = ""
    hist = null
    render()
    renderHistory()
    void loadHistory()
    historyClose.focus()
  }

  function closeHistory() {
    historyOpen = false
    render()
    historyBtn.focus()
  }

  async function selectVersion(n: number) {
    selected = selected === n ? null : n
    detail = null
    renderHistory()
    if (selected === null) return
    try {
      const d = await getVersion(cfg.baseUrl, sid(), slug, n)
      if (selected === n) detail = d
    } catch (e) {
      histError = `${t.historyFailed} ${errText(e)}`
    }
    renderHistory()
  }

  async function restoreVersion(n: number) {
    if (histBusy) return
    histBusy = true
    histError = ""
    histNote = ""
    renderHistory()
    try {
      const res = await restore(cfg.baseUrl, sid(), slug, n)
      const head = res.versions[res.versions.length - 1]?.n ?? res.version
      hist = { versions: res.versions, head }
      selected = null
      detail = null
      histNote = t.restoredHint
    } catch (e) {
      histError = errText(e)
    } finally {
      histBusy = false
      renderHistory()
    }
  }

  async function downloadPatch() {
    histError = ""
    histNote = ""
    try {
      const text = await fetchPatch(cfg.baseUrl, sid())
      const url = URL.createObjectURL(new Blob([text], { type: "text/x-patch" }))
      const a = h("a", { href: url, download: "aichat-session.patch" })
      document.body.append(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      if (e instanceof ApiError && e.code === "empty") histNote = t.noPatch
      else histError = errText(e)
    }
    renderHistory()
  }

  function renderHistory() {
    if (!historyOpen) return
    const keep = historyBody.scrollTop
    historyBody.replaceChildren()
    if (histError)
      historyBody.append(
        h("div", { class: "aichat-history-error", role: "alert", text: histError }),
      )
    if (histNote) historyBody.append(h("div", { class: "aichat-history-note", text: histNote }))
    if (!hist) {
      if (!histError)
        historyBody.append(h("div", { class: "aichat-history-note", text: t.historyLoading }))
      return
    }
    const list = h("ul", { class: "aichat-versions" })
    for (const v of [...hist.versions].reverse()) {
      const open = selected === v.n
      const isHead = v.n === hist.head
      const row = h(
        "button",
        { type: "button", class: "aichat-version-row", "aria-expanded": String(open) },
        h("span", { class: "aichat-version-title", text: versionTitle(v, t) }),
        h(
          "span",
          { class: "aichat-version-meta" },
          isHead ? h("span", { class: "aichat-status pending", text: t.currentVersion }) : null,
          h("span", {
            text: new Date(v.ts).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            }),
          }),
          h("span", { text: formatDelta(v.delta) }),
        ),
      )
      row.addEventListener("click", () => void selectVersion(v.n))
      const item = h("li", { class: "aichat-version" + (open ? " open" : "") }, row)
      if (v.request) {
        item.append(
          h("div", { class: "aichat-version-request", text: `“${clip(v.request, 120)}”` }),
        )
      }
      if (open) {
        const box = h("div", { class: "aichat-version-detail" })
        if (!detail) box.append(h("div", { class: "aichat-history-note", text: t.historyLoading }))
        else if (detail.identical)
          box.append(h("div", { class: "aichat-history-note", text: t.identicalHint }))
        else {
          box.append(
            h("div", { class: "aichat-history-note", text: t.historyChanges }),
            diffView(detail.diff),
          )
          const btn = h("button", {
            type: "button",
            class: "aichat-btn primary",
            text: histBusy ? t.restoring : t.restore,
            disabled: histBusy,
          })
          btn.addEventListener("click", () => void restoreVersion(v.n))
          box.append(h("div", { class: "aichat-proposal-actions" }, btn))
        }
        item.append(box)
      }
      list.append(item)
    }
    historyBody.append(list)
    historyBody.scrollTop = keep
  }

  historyBtn.addEventListener("click", openHistory)
  historyClose.addEventListener("click", closeHistory)
  patchBtn.addEventListener("click", () => void downloadPatch())

  function openReview(p: Proposal) {
    reviewId = p.id
    render()
    reviewClose.focus()
  }

  function closeReview() {
    reviewId = null
    render()
    if (store.isOpen()) input.focus({ preventScroll: true })
  }

  function renderReview() {
    const p = reviewId ? conv().proposals.find((x) => x.id === reviewId) : undefined
    if (!p) {
      reviewId = null
      review.hidden = true
      return
    }
    const keep = reviewBody.scrollTop
    reviewBody.replaceChildren(proposalCard(p, true))
    review.hidden = false
    reviewBody.scrollTop = keep
  }

  reviewClose.addEventListener("click", closeReview)

  async function applyProposal(p: Proposal) {
    if (applying.has(p.id)) return
    applying.add(p.id)
    applyErrors.delete(p.id)
    render()
    try {
      await apply(cfg.baseUrl, slug, p)
      store.setProposalStatus(slug, p.id, "applied")
      store.markAddressed(slug, p.userMessageId)
    } catch (e) {
      if (e instanceof ApiError && e.code === "stale") {
        store.setProposalStatus(slug, p.id, "stale")
      } else if (e instanceof ApiError && e.code === "gone") {
        store.setProposalStatus(slug, p.id, "stale")
        applyErrors.set(p.id, t.proposalGone)
      } else {
        applyErrors.set(p.id, `${t.applyFailed} ${e instanceof Error ? e.message : String(e)}`)
      }
    } finally {
      applying.delete(p.id)
      activeRender?.()
    }
  }

  function rejectProposal(p: Proposal) {
    store.setProposalStatus(slug, p.id, "rejected")
    void reject(cfg.baseUrl, p.id)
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
      if (m.text || !m.proposalId) {
        const b = bubble(m.role, m.text, anns, m.error ? "error" : "")
        if (m.error && m === c.messages[c.messages.length - 1]) {
          const again = h("button", {
            type: "button",
            class: "aichat-btn",
            text: t.retry,
            disabled: !!streaming,
          })
          again.addEventListener("click", () => void retry())
          b.append(h("div", { class: "aichat-error-actions" }, again))
        }
        messages.append(b)
      }
      const proposal = m.proposalId ? c.proposals.find((p) => p.id === m.proposalId) : undefined
      if (proposal) messages.append(proposalCard(proposal))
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
    const pending = store.draftAnnotations(slug).length + store.pendingProposals(slug).length
    badge.hidden = pending === 0
    badge.textContent = String(pending)
    newBtn.disabled = store.isEmpty(slug) && !(streaming && streaming.slug === slug)
    confirmBar.hidden = !confirming
    sendBtn.disabled = !!streaming || !consented
    input.disabled = !consented
    consentBar.hidden = consented
    if (input.value !== conv().draft) input.value = conv().draft
    renderMessages()
    renderReview()
    historyPanel.hidden = !historyOpen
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
    const pendingChanges = store.pendingProposals(slug).length
    if ((streaming && streaming.slug === slug) || pendingChanges > 0) {
      confirmText.textContent =
        pendingChanges > 0
          ? t.confirmNewPending.replace("{n}", String(pendingChanges))
          : t.confirmNew
      confirming = true
      render()
      confirmYes.focus()
    } else {
      startNew()
    }
  }

  // ---- sending ----
  async function send() {
    if (streaming || !consented) return
    const sent = store.sendUser(slug, input.value)
    if (!sent) return
    input.value = ""
    await answer(sent.message.id)
  }

  /** the last answer failed: drop the error and ask again with the same conversation */
  async function retry() {
    if (streaming || !consented) return
    const last = conv().messages[conv().messages.length - 1]
    if (!last?.error) return
    store.removeMessage(slug, last.id)
    const user = [...conv().messages].reverse().find((m) => m.role === "user")
    if (user) await answer(user.id)
  }

  async function answer(userMessageId: string) {
    const s: Streaming = {
      slug,
      text: "",
      abort: new AbortController(),
      userMessageId,
    }
    streaming = s
    render()
    try {
      for await (const ev of chat({
        baseUrl: cfg.baseUrl,
        slug: s.slug,
        sid: store.sessionId(),
        messages: conv().messages,
        annotations: conv().annotations,
        proposals: conv().proposals,
        signal: s.abort.signal,
      })) {
        if (ev.type === "token") s.text += ev.text
        else if (ev.type === "retry") s.text = ""
        else if (ev.type === "proposal") s.proposal = ev.proposal
        else continue
        activeStreamUpdate?.()
      }
      store.addAssistant(
        s.slug,
        s.text,
        s.proposal && { ...s.proposal, userMessageId: s.userMessageId },
      )
    } catch (e) {
      // a partial answer is dropped: after an error the conversation must end with the user's turn
      if (!(e instanceof DOMException && e.name === "AbortError"))
        store.addError(s.slug, e instanceof Error ? e.message : String(e))
    } finally {
      if (streaming === s) streaming = null
      activeRender?.()
    }
  }

  activeStreamUpdate = () => {
    const el = messages.querySelector(".aichat-streaming .aichat-md")
    if (!el || !streaming) return
    renderMarkdown(el as HTMLElement, streaming.text)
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
  consentOk.addEventListener("click", () => {
    giveConsent(safeLocalStorage())
    consented = true
    render()
    input.focus()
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
      if (!review.hidden) {
        closeReview()
        e.preventDefault()
      } else if (historyOpen) {
        closeHistory()
        e.preventDefault()
      } else if (!pop.hidden) {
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
    const trap = !review.hidden ? review : store.isOpen() ? dialog : null
    if (e.key === "Tab" && trap && trap.contains(document.activeElement)) {
      const f = Array.from(
        trap.querySelectorAll<HTMLElement>("button:not([disabled]), textarea"),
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
