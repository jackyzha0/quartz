import test, { describe } from "node:test"
import assert from "node:assert"
import { ChatStore, STORAGE_KEY } from "./store"
import type { StorageLike } from "./store"
import { MAX_ANNOTATIONS, MAX_COMMENT_CHARS, MAX_QUOTE_CHARS } from "./types"

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  }
}

let n = 0
const mk = (storage: StorageLike | null = memoryStorage()) =>
  new ChatStore(
    storage,
    () => `id${n++}`,
    () => 1,
  )
const input = (quote = "hello", comment = "fix") => ({ quote, prefix: "", suffix: "", comment })

describe("ChatStore", () => {
  test("adds numbered draft annotations", () => {
    const s = mk()
    const a = s.addAnnotation("a", input())
    const b = s.addAnnotation("a", input("world"))
    assert.ok(a.ok && b.ok)
    if (a.ok && b.ok) assert.deepStrictEqual([a.annotation.n, b.annotation.n], [1, 2])
    assert.strictEqual(s.draftAnnotations("a").length, 2)
  })

  test("enforces limits", () => {
    const s = mk()
    assert.deepStrictEqual(s.addAnnotation("a", input("  ")), { ok: false, reason: "quote-empty" })
    assert.deepStrictEqual(s.addAnnotation("a", input("x".repeat(MAX_QUOTE_CHARS + 1))), {
      ok: false,
      reason: "quote-too-long",
    })
    for (let i = 0; i < MAX_ANNOTATIONS; i++) assert.ok(s.addAnnotation("a", input(`q${i}`)).ok)
    assert.deepStrictEqual(s.addAnnotation("a", input("over")), { ok: false, reason: "limit" })
    const long = mk().addAnnotation("a", input("q", "c".repeat(MAX_COMMENT_CHARS + 5)))
    assert.ok(long.ok && long.annotation.comment.length === MAX_COMMENT_CHARS)
  })

  test("send attaches draft annotations to the message and clears the draft", () => {
    const s = mk()
    s.addAnnotation("a", input())
    s.setDraft("a", "typed")
    const sent = s.sendUser("a", " please ")!
    assert.strictEqual(sent.message.text, "please")
    assert.strictEqual(sent.annotations.length, 1)
    assert.strictEqual(s.draftAnnotations("a").length, 0)
    assert.strictEqual(s.peek("a").annotations[0].status, "sent")
    assert.strictEqual(s.peek("a").annotations[0].messageId, sent.message.id)
    assert.strictEqual(s.peek("a").draft, "")
  })

  test("send with only annotations is allowed, empty send is not", () => {
    const s = mk()
    assert.strictEqual(s.sendUser("a", "  "), null)
    s.addAnnotation("a", input())
    assert.ok(s.sendUser("a", ""))
  })

  test("new conversation clears one page only", () => {
    const s = mk()
    s.addAnnotation("a", input())
    s.sendUser("a", "hi")
    s.addAssistant("a", "yo")
    s.addAnnotation("b", input())
    s.setDraft("a", "draft")
    s.newConversation("a")
    assert.ok(s.isEmpty("a"))
    assert.strictEqual(s.peek("a").nextN, 1)
    assert.strictEqual(s.peek("b").annotations.length, 1)
  })

  test("persists and restores through storage", () => {
    const storage = memoryStorage()
    const s1 = mk(storage)
    s1.addAnnotation("a", input())
    s1.setOpen(true)
    const s2 = mk(storage)
    assert.strictEqual(s2.isOpen(), true)
    assert.strictEqual(s2.peek("a").annotations.length, 1)
  })

  test("survives corrupted storage and orphan toggling", () => {
    const storage = memoryStorage()
    storage.setItem(STORAGE_KEY, "{not json")
    const s = mk(storage)
    const r = s.addAnnotation("a", input())
    assert.ok(r.ok)
    if (!r.ok) return
    s.setOrphaned("a", r.annotation.id, true)
    assert.strictEqual(s.peek("a").annotations[0].status, "orphaned")
    s.setOrphaned("a", r.annotation.id, false)
    assert.strictEqual(s.peek("a").annotations[0].status, "draft")
  })

  test("orphaned pending annotations are still sent", () => {
    const s = mk()
    const r = s.addAnnotation("a", input())
    assert.ok(r.ok)
    if (!r.ok) return
    s.setOrphaned("a", r.annotation.id, true)
    assert.strictEqual(s.draftAnnotations("a").length, 1)
    const sent = s.sendUser("a", "")!
    assert.strictEqual(sent.annotations.length, 1)
    assert.strictEqual(s.draftAnnotations("a").length, 0)
  })

  test("notifies subscribers", () => {
    const s = mk()
    let calls = 0
    const off = s.subscribe(() => calls++)
    s.setOpen(true)
    off()
    s.setOpen(false)
    assert.strictEqual(calls, 1)
  })
})
