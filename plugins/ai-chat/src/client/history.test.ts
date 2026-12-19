import { test } from "node:test"
import assert from "node:assert/strict"
import { formatDelta, versionTitle } from "./history"
import type { VersionMeta } from "./types"
import { ChatStore } from "./store"

const t = {
  versionOriginal: "original",
  versionExternal: "external edit",
  versionRestoreOf: "restore of v{n}",
}
const v = (o: Partial<VersionMeta>): VersionMeta => ({
  n: 1,
  hash: "h",
  parent: 0,
  ts: 1,
  label: "L",
  kind: "ai-edit",
  size: 1,
  delta: 0,
  ...o,
})

test("version titles", () => {
  assert.equal(versionTitle(v({ n: 0, kind: "original" }), t), "v0 (original)")
  assert.equal(versionTitle(v({ n: 1, label: "Shorten the intro" }), t), "v1 – “Shorten the intro”")
  assert.equal(versionTitle(v({ n: 4, kind: "external" }), t), "v4 – external edit")
  assert.equal(versionTitle(v({ n: 5, kind: "restore", restoredFrom: 2 }), t), "v5 – restore of v2")
  assert.equal(
    versionTitle(v({ n: 5, kind: "restore", label: "Restore of v2" }), t),
    "v5 – Restore of v2",
  )
})

test("size deltas", () => {
  assert.equal(formatDelta(0), "±0 B")
  assert.equal(formatDelta(12), "+12 B")
  assert.equal(formatDelta(-34), "−34 B")
  assert.equal(formatDelta(1536), "+1.5 kB")
})

test("the session id is stable, safe for the server and kept in the tab's storage", () => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, x: string) => void data.set(k, x),
  }
  const a = new ChatStore(storage)
  const sid = a.sessionId()
  assert.match(sid, /^[A-Za-z0-9_-]{8,64}$/)
  assert.equal(a.sessionId(), sid)
  assert.equal(new ChatStore(storage).sessionId(), sid) // reload of the same tab
  assert.notEqual(new ChatStore({ getItem: () => null, setItem: () => {} }).sessionId(), sid) // another tab
})
