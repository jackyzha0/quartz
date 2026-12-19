import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { MAX_VERSIONS, SESSION_TTL_MS, SID_PATTERN, VersionStore, sha256 } from "./versions"

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "aichat-versions-"))
const SID = "session-one"

test("v0 is the content at first use; the same content adds nothing", async () => {
  const s = new VersionStore({ dir: null })
  const v = await s.sync(SID, "a.md", "one")
  assert.equal(v.length, 1)
  assert.deepEqual([v[0].n, v[0].kind, v[0].parent, v[0].content], [0, "original", -1, "one"])
  assert.equal((await s.sync(SID, "a.md", "one")).length, 1)
})

test("a change that did not go through the chat is recorded as external", async () => {
  const s = new VersionStore({ dir: null })
  await s.sync(SID, "a.md", "one")
  const v = await s.sync(SID, "a.md", "one edited in my editor")
  assert.equal(v.length, 2)
  assert.deepEqual([v[1].n, v[1].kind, v[1].parent], [1, "external", 0])
})

test("history is append-only: apply, then restore as a new version", async () => {
  const s = new VersionStore({ dir: null, now: () => 1000 })
  await s.sync(SID, "a.md", "aaa")
  const v1 = await s.append(SID, "a.md", {
    content: "aaaa",
    label: "Longer",
    kind: "ai-edit",
    proposalId: "p1",
    request: "make longer",
  })
  const v2 = await s.append(SID, "a.md", {
    content: "aaa",
    label: "Restore of v0",
    kind: "restore",
  })
  assert.deepEqual([v1.n, v1.parent, v1.hash], [1, 0, sha256("aaaa")])
  assert.deepEqual([v2.n, v2.parent], [2, 1])
  const meta = await s.list(SID, "a.md")
  assert.deepEqual(
    meta.map((m) => [m.n, m.kind, m.delta]),
    [
      [0, "original", 0],
      [1, "ai-edit", 1],
      [2, "restore", -1],
    ],
  )
  assert.equal(meta[1].request, "make longer")
  assert.equal("content" in meta[1], false)
  assert.equal((await s.get(SID, "a.md", 0))?.content, "aaa")
  // the restored content equals v0 but is a version of its own, and a restore can be rolled back
  assert.equal(v2.hash, meta[0].hash)
  assert.equal((await s.head(SID, "a.md"))?.n, 2)
})

test("a file edited after a restore is still tracked from the restored head", async () => {
  const s = new VersionStore({ dir: null })
  await s.sync(SID, "a.md", "x")
  await s.append(SID, "a.md", { content: "y", label: "y", kind: "ai-edit" })
  assert.equal((await s.sync(SID, "a.md", "y")).length, 2)
})

test("the cap drops the oldest versions after v0", async () => {
  const s = new VersionStore({ dir: null })
  await s.sync(SID, "a.md", "0")
  for (let i = 1; i <= MAX_VERSIONS + 5; i++)
    await s.append(SID, "a.md", { content: String(i), label: `v${i}`, kind: "ai-edit" })
  const meta = await s.list(SID, "a.md")
  assert.equal(meta.length, MAX_VERSIONS)
  assert.equal(meta[0].n, 0)
  assert.equal(meta[meta.length - 1].n, MAX_VERSIONS + 5)
  assert.equal((await s.head(SID, "a.md"))?.content, String(MAX_VERSIONS + 5))
})

test("sessions are isolated, file names with separators work", async () => {
  const s = new VersionStore({ dir: null })
  await s.sync("session-aaaa", "dir/my note.md", "a")
  await s.sync("session-bbbb", "dir/my note.md", "b")
  assert.equal((await s.original("session-aaaa", "dir/my note.md"))?.content, "a")
  assert.equal((await s.original("session-bbbb", "dir/my note.md"))?.content, "b")
  assert.deepEqual(await s.files("session-aaaa"), ["dir/my note.md"])
})

test("history survives a server restart (mirrored to the cache dir)", async () => {
  const dir = await tmp()
  const a = new VersionStore({ dir })
  await a.sync(SID, "dir/my note.md", "one")
  await a.append(SID, "dir/my note.md", { content: "two", label: "Two", kind: "ai-edit" })
  const b = new VersionStore({ dir }) // a new process
  const meta = await b.list(SID, "dir/my note.md")
  assert.deepEqual(
    meta.map((m) => m.label),
    ["Original", "Two"],
  )
  assert.equal((await b.head(SID, "dir/my note.md"))?.content, "two")
  assert.equal((await b.sync(SID, "dir/my note.md", "two")).length, 2)
  await fs.rm(dir, { recursive: true, force: true })
})

test("a corrupt cache file is ignored", async () => {
  const dir = await tmp()
  await fs.mkdir(path.join(dir, SID), { recursive: true })
  await fs.writeFile(path.join(dir, SID, "a.md.json"), "{not json")
  const s = new VersionStore({ dir })
  assert.equal((await s.sync(SID, "a.md", "fresh")).length, 1)
  await fs.rm(dir, { recursive: true, force: true })
})

test("sessions idle for a day are removed from the cache", async () => {
  const dir = await tmp()
  const old = new VersionStore({ dir })
  await old.sync("session-old1", "a.md", "x")
  const long = new Date(Date.now() - SESSION_TTL_MS - 60_000)
  await fs.utimes(path.join(dir, "session-old1"), long, long)
  const fresh = new VersionStore({ dir })
  await fresh.sync("session-new1", "a.md", "y")
  assert.deepEqual((await fs.readdir(dir)).sort(), ["session-new1"])
  await fs.rm(dir, { recursive: true, force: true })
})

test("session ids are restricted to safe characters", () => {
  assert.ok(SID_PATTERN.test("a1b2c3d4-e5_f6"))
  for (const bad of ["short", "../../etc/passwd", "has space 12345", "x".repeat(65), ""])
    assert.equal(SID_PATTERN.test(bad), false)
})
